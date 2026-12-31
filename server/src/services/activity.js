import { query, withTx } from '../db.js';
import { creditWallet, formatTx, getPlatformSettings, parseDailyBonusLadder } from './economy.js';
import { ApiError } from '../utils.js';
import { getDailyTaskStatus } from './daily-tasks.js';
import { summarizeLevel, syncUserLevel } from './levels.js';

export const REFERRAL_BONUS_REFERRER = 1500;
export const REFERRAL_BONUS_NEW_USER = 1000;
export const DAILY_BONUS_LADDER = [100, 150, 200, 250, 300, 400, 500];

export function bonusForStreak(day, ladder = DAILY_BONUS_LADDER) {
  const list = Array.isArray(ladder) && ladder.length ? ladder : DAILY_BONUS_LADDER;
  const index = Math.min(Math.max(1, Number(day) || 1), list.length) - 1;
  return Number(list[index]);
}

export async function completeReferral(client, { referredUserId, referredUsername }) {
  const { rows } = await client.query(
    `SELECT * FROM referrals WHERE referred_id = $1 AND status = 'pending' FOR UPDATE`,
    [referredUserId],
  );
  const referral = rows[0];
  if (!referral) return null;

  const { rows: walletRows } = await client.query(
    'SELECT user_id FROM wallets WHERE user_id = $1 FOR UPDATE',
    [referral.referrer_id],
  );
  if (!walletRows[0]) return null;

  const { rows: bonusRows } = await client.query(
    `SELECT COALESCE(l.referral_bonus, $2) AS bonus
     FROM users u LEFT JOIN user_levels l ON l.id = u.level_id
     WHERE u.id = $1`,
    [referral.referrer_id, REFERRAL_BONUS_REFERRER],
  );
  const referrerBonus = Number(bonusRows[0]?.bonus ?? REFERRAL_BONUS_REFERRER);
  const settings = await getPlatformSettings(client);
  const newUserBonus = Number(settings.referral_new_user_bonus_efy ?? REFERRAL_BONUS_NEW_USER);

  if (referrerBonus > 0) {
    await creditWallet(client, {
      userId: referral.referrer_id,
      amount: referrerBonus,
      type: 'referral_bonus',
      counterpartyId: referredUserId,
      counterpartyLabel: `@${referredUsername}`,
      referenceType: 'referral',
      referenceId: referral.id,
      note: `Referral reward — @${referredUsername} joined Earnify`,
      meta: { role: 'referrer', levelBonus: referrerBonus },
    });
  }
  if (newUserBonus > 0) {
    await creditWallet(client, {
      userId: referredUserId,
      amount: newUserBonus,
      type: 'referral_bonus',
      counterpartyId: referral.referrer_id,
      referenceType: 'referral',
      referenceId: referral.id,
      note: 'Welcome referral bonus',
      meta: { role: 'referred' },
    });
  }
  await client.query(
    `UPDATE referrals
     SET status = 'completed', bonus_efy = $2, completed_at = now()
     WHERE id = $1`,
    [referral.id, referrerBonus],
  );
  const referrerLevel = await syncUserLevel(client, referral.referrer_id);
  return {
    referrerAmount: referrerBonus,
    newUserAmount: newUserBonus,
    referrerLevelUp: referrerLevel.leveledUp ? referrerLevel.level?.name || null : null,
  };
}

export async function getActivity(userId) {
  const settings = await getPlatformSettings();
  const ladder = parseDailyBonusLadder(settings.daily_bonus_ladder);
  const newUserBonus = Number(settings.referral_new_user_bonus_efy ?? REFERRAL_BONUS_NEW_USER);
  const [
    { rows: userRows },
    { rows: referralRows },
    { rows: referralStatsRows },
    { rows: earningRows },
    { rows: recentRows },
    { rows: lastClaimRows },
    { rows: repairRows },
    { rows: dateRows },
  ] = await Promise.all([
    query(
      `SELECT u.streak_days, u.username, u.xp, w.balance,
              COALESCE(l.referral_bonus, $2) AS referral_bonus
       FROM users u
       LEFT JOIN wallets w ON w.user_id = u.id
       LEFT JOIN user_levels l ON l.id = u.level_id
       WHERE u.id = $1`,
      [userId, REFERRAL_BONUS_REFERRER],
    ),
    query(
      `SELECT r.status, r.bonus_efy, r.created_at, r.completed_at,
              u.username, u.display_name, u.avatar_url, u.avatar_color
       FROM referrals r JOIN users u ON u.id = r.referred_id
       WHERE r.referrer_id = $1
       ORDER BY r.created_at DESC LIMIT 20`,
      [userId],
    ),
    query(
      `SELECT COUNT(*)::int AS total,
              COUNT(*) FILTER (WHERE status = 'completed')::int AS completed,
              COUNT(*) FILTER (WHERE status = 'pending')::int AS pending,
              COALESCE(SUM(bonus_efy) FILTER (WHERE status = 'completed'), 0) AS earned
       FROM referrals WHERE referrer_id = $1`,
      [userId],
    ),
    query(
      `SELECT COALESCE(SUM(amount) FILTER (WHERE type = 'referral_bonus'), 0) AS referral_earned,
              COALESCE(SUM(amount) FILTER (WHERE type = 'daily_bonus'), 0) AS daily_earned
       FROM transactions WHERE user_id = $1`,
      [userId],
    ),
    query(
      `SELECT * FROM transactions
       WHERE user_id = $1 AND type IN ('daily_bonus', 'referral_bonus', 'welcome_bonus', 'ad_reward')
       ORDER BY created_at DESC LIMIT 8`,
      [userId],
    ),
    query(
      `SELECT to_char(claim_date, 'YYYY-MM-DD') AS claim_date, streak_day, amount, claimed_at,
              (CURRENT_DATE - claim_date)::int AS gap_days
       FROM daily_bonus_claims WHERE user_id = $1
       ORDER BY claim_date DESC LIMIT 1`,
      [userId],
    ),
    query(
      `SELECT previous_streak_day, restored_streak_day, repaired_at
       FROM streak_repairs WHERE user_id = $1 AND repair_date = CURRENT_DATE`,
      [userId],
    ),
    query(`SELECT to_char(CURRENT_DATE, 'YYYY-MM-DD') AS today`),
  ]);

  const user = userRows[0];
  if (!user) throw new ApiError(404, 'USER_NOT_FOUND', 'User not found.');
  const { today } = dateRows[0];
  const lastClaim = lastClaimRows[0] || null;
  const gapDays = lastClaim ? Number(lastClaim.gap_days) : null;
  const claimedToday = Boolean(lastClaim && gapDays === 0);
  const storedStreak = Number(user.streak_days) || 0;

  const broken = Boolean(lastClaim && gapDays >= 2);
  const missedDays = broken ? gapDays - 1 : 0;
  const repairable = Boolean(broken && gapDays === 2 && Number(lastClaim.streak_day) > 0);
  const repairedToday = Boolean(repairable && repairRows[0] && !claimedToday);
  const repairRestoreDay = repairable ? Number(lastClaim.streak_day) + 1 : null;

  let nextStreak;
  if (!lastClaim) nextStreak = Math.max(1, storedStreak + 1);
  else if (claimedToday) nextStreak = Number(lastClaim.streak_day);
  else if (gapDays === 1) nextStreak = Number(lastClaim.streak_day) + 1;
  else if (repairedToday) nextStreak = repairRestoreDay;
  else nextStreak = 1;

  const streakDays = claimedToday
    ? Number(lastClaim.streak_day)
    : broken
      ? (repairedToday ? Number(lastClaim.streak_day) : 0)
      : storedStreak;
  const nextAmount = bonusForStreak(claimedToday ? nextStreak + 1 : nextStreak, ladder);

  const stats = referralStatsRows[0];
  const earnings = earningRows[0];
  const [dailyTasks, synced] = await Promise.all([
    getDailyTaskStatus(userId),
    syncUserLevel(null, userId),
  ]);
  const level = summarizeLevel(synced.levels, { ...synced.stats, xp: Number(user.xp || 0) });

  return {
    wallet: { balance: user.balance || '0' },
    dailyTasks,
    level,
    streak: {
      days: streakDays,
      claimedToday,
      todayDate: today,
      nextStreak,
      nextAmount: String(nextAmount),
      lastClaimedAt: lastClaim?.claimed_at || null,
      lastClaimDate: lastClaim?.claim_date || null,
      broken,
      missedDays,
      repairable,
      repairedToday,
      canRepair: Boolean(repairable && !repairedToday && !claimedToday),
      repairRestoreDay,
      ladder: ladder.map((amount, index) => ({
        day: index + 1,
        amount: String(amount),
        reached: index + 1 <= Math.min(claimedToday ? nextStreak : nextStreak - 1, ladder.length),
        today: !claimedToday && index + 1 === Math.min(nextStreak, ladder.length),
        claimed: claimedToday && index + 1 === Math.min(nextStreak, ladder.length),
      })),
    },
    referral: {
      code: user.username,
      bonusReferrer: String(user.referral_bonus ?? REFERRAL_BONUS_REFERRER),
      bonusNewUser: String(newUserBonus),
      stats: {
        total: Number(stats.total),
        completed: Number(stats.completed),
        pending: Number(stats.pending),
        earned: String(stats.earned),
      },
      items: referralRows.map((row) => ({
        status: row.status,
        bonusEfy: row.status === 'completed' ? String(row.bonus_efy) : '0',
        createdAt: row.created_at,
        completedAt: row.completed_at,
        user: {
          username: row.username,
          displayName: row.display_name,
          avatarUrl: row.avatar_url,
          avatarColor: row.avatar_color,
        },
      })),
    },
    earnings: {
      referral: String(earnings.referral_earned),
      daily: String(earnings.daily_earned),
      total: String(Number(earnings.referral_earned) + Number(earnings.daily_earned)),
    },
    recent: recentRows.map(formatTx),
  };
}

export async function claimDailyBonus(userId) {
  return withTx(async (client) => {
    const { rows: dateRows } = await client.query(
      `SELECT to_char(CURRENT_DATE, 'YYYY-MM-DD') AS today,
              to_char(CURRENT_DATE - INTERVAL '1 day', 'YYYY-MM-DD') AS yesterday`,
    );
    const { today } = dateRows[0];

    const { rows: userRows } = await client.query(
      'SELECT * FROM users WHERE id = $1 FOR UPDATE',
      [userId],
    );
    const user = userRows[0];
    if (!user) throw new ApiError(404, 'USER_NOT_FOUND', 'User not found.');

    const { rows: lastRows } = await client.query(
      `SELECT to_char(claim_date, 'YYYY-MM-DD') AS claim_date, streak_day,
              (CURRENT_DATE - claim_date)::int AS gap_days
       FROM daily_bonus_claims WHERE user_id = $1
       ORDER BY claim_date DESC LIMIT 1`,
      [userId],
    );
    const last = lastRows[0];
    if (last?.claim_date === today) {
      throw new ApiError(409, 'BONUS_CLAIMED', 'You already claimed today. Come back tomorrow.');
    }

    const taskStatus = await getDailyTaskStatus(userId, client);
    if (!taskStatus.allDone) {
      const pending = taskStatus.tasks.filter((item) => !item.done).map((item) => item.label);
      throw new ApiError(
        403,
        'STREAK_TASKS_INCOMPLETE',
        `Complete today's tasks first: ${pending.join(', ')}.`,
      );
    }
    if (taskStatus.adRequired) {
      const { rows: adRows } = await client.query(
        `SELECT 1 FROM ad_engagements
         WHERE user_id = $1 AND status = 'completed' AND completed_at >= CURRENT_DATE
         LIMIT 1`,
        [userId],
      );
      if (!adRows[0]) {
        throw new ApiError(
          409,
          'STREAK_AD_REQUIRED',
          'Watch 1 rewarded ad first to claim today’s streak bonus.',
        );
      }
    }

    let streakDay;
    if (!last) streakDay = Math.max(1, Number(user.streak_days) + 1);
    else if (Number(last.gap_days) === 1) streakDay = Number(last.streak_day) + 1;
    else if (Number(last.gap_days) === 2) {
      const { rows: repairRows } = await client.query(
        `SELECT restored_streak_day FROM streak_repairs
         WHERE user_id = $1 AND repair_date = CURRENT_DATE`,
        [userId],
      );
      streakDay = repairRows[0]
        ? Math.max(Number(last.streak_day) + 1, Number(repairRows[0].restored_streak_day))
        : 1;
    } else streakDay = 1;

    const settings = await getPlatformSettings(client);
    const ladder = parseDailyBonusLadder(settings.daily_bonus_ladder);
    const amount = bonusForStreak(streakDay, ladder);
    const claimXp = taskStatus.claimXp;
    await client.query(
      `UPDATE users SET streak_days = $2, xp = xp + $3 WHERE id = $1`,
      [userId, streakDay, claimXp],
    );
    await client.query(
      `INSERT INTO daily_bonus_claims (user_id, claim_date, streak_day, amount)
       VALUES ($1, CURRENT_DATE, $2, $3)`,
      [userId, streakDay, amount.toFixed(8)],
    );
    const credit = await creditWallet(client, {
      userId,
      amount,
      type: 'daily_bonus',
      referenceType: 'streak',
      referenceId: today,
      note: `Day ${streakDay} streak bonus`,
      meta: { streakDay },
    });
    const synced = await syncUserLevel(client, userId);
    const level = summarizeLevel(synced.levels, {
      ...synced.stats,
      xp: Number(user.xp || 0) + claimXp,
    });

    return {
      amount: amount.toFixed(8),
      streakDay,
      xp: claimXp,
      claimedAt: new Date().toISOString(),
      balance: credit.balance,
      levelUp: null,
      level,
    };
  });
}

// Called after a rewarded ad is fully watched. If the user missed exactly one UTC day
// and has not claimed today, one ad repairs the streak so today's claim continues.
export async function maybeRepairStreak(client, userId, engagementId = null) {
  await client.query('SELECT id FROM users WHERE id = $1 FOR UPDATE', [userId]);
  const { rows: lastRows } = await client.query(
    `SELECT to_char(claim_date, 'YYYY-MM-DD') AS claim_date, streak_day,
            (CURRENT_DATE - claim_date)::int AS gap_days
     FROM daily_bonus_claims WHERE user_id = $1
     ORDER BY claim_date DESC LIMIT 1`,
    [userId],
  );
  const last = lastRows[0];
  if (!last || Number(last.gap_days) !== 2 || Number(last.streak_day) < 1) return null;

  const previousDay = Number(last.streak_day);
  const restoredDay = previousDay + 1;
  const { rows: inserted } = await client.query(
    `INSERT INTO streak_repairs
       (user_id, repair_date, previous_streak_day, restored_streak_day, ad_engagement_id)
     VALUES ($1, CURRENT_DATE, $2, $3, $4)
     ON CONFLICT (user_id, repair_date) DO NOTHING
     RETURNING restored_streak_day`,
    [userId, previousDay, restoredDay, engagementId],
  );
  if (inserted[0]) {
    return { repaired: true, alreadyRepaired: false, previousDay, restoredDay: Number(inserted[0].restored_streak_day) };
  }
  const { rows: existing } = await client.query(
    `SELECT previous_streak_day, restored_streak_day FROM streak_repairs
     WHERE user_id = $1 AND repair_date = CURRENT_DATE`,
    [userId],
  );
  if (!existing[0]) return null;
  return {
    repaired: false,
    alreadyRepaired: true,
    previousDay: Number(existing[0].previous_streak_day),
    restoredDay: Number(existing[0].restored_streak_day),
  };
}
