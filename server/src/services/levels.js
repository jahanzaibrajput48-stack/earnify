import { query, withTx } from '../db.js';
import { ApiError, uuid } from '../utils.js';

const DEFAULT_REQUIREMENTS = { reqUploads: 0, reqReferrals: 0, reqDays: 0, reqStreak: 0 };
const LEVEL_UNLOCK_AD_WINDOW_MINUTES = 10;

export const REQUIREMENT_META = [
  { key: 'uploads', label: 'Uploads', column: 'req_uploads', stat: 'uploads' },
  { key: 'referrals', label: 'Referrals', column: 'req_referrals', stat: 'referrals' },
  { key: 'days', label: 'Account age (days)', column: 'req_days', stat: 'days' },
  { key: 'streak', label: 'Longest active streak (days)', column: 'req_streak', stat: 'streak' },
];

function dbClient(client) {
  return client || { query };
}

export function normalizeLevel(row) {
  return {
    id: Number(row.id),
    levelNumber: Number(row.level_number ?? row.id),
    name: row.name,
    minXp: Number(row.min_xp || 0),
    rewardBoost: Number(row.reward_boost || 1),
    badgeColor: row.badge_color || '#B08D57',
    dailyAdLimit: row.daily_ad_limit === null || row.daily_ad_limit === undefined ? null : Number(row.daily_ad_limit),
    referralBonus: Number(row.referral_bonus ?? 10),
    reqUploads: Number(row.req_uploads ?? DEFAULT_REQUIREMENTS.reqUploads),
    reqReferrals: Number(row.req_referrals ?? DEFAULT_REQUIREMENTS.reqReferrals),
    reqDays: Number(row.req_days ?? DEFAULT_REQUIREMENTS.reqDays),
    reqStreak: Number(row.req_streak ?? DEFAULT_REQUIREMENTS.reqStreak),
  };
}

export async function loadLevels(client = null) {
  const { rows } = await dbClient(client).query(
    `SELECT id, name, min_xp, reward_boost, badge_color, daily_ad_limit, referral_bonus,
            level_number, req_uploads, req_referrals, req_days, req_streak
     FROM user_levels
     ORDER BY COALESCE(level_number, id) ASC, id ASC`,
  );
  return rows.map(normalizeLevel);
}

function streakFromClaims(datesDesc, todayStr) {
  if (!datesDesc.length) return 0;
  const DAY = 86400000;
  const today = Date.parse(todayStr);
  const last = Date.parse(datesDesc[0]);
  if (!Number.isFinite(today) || !Number.isFinite(last)) return 0;
  if (Math.round((today - last) / DAY) > 1) return 0;
  let run = 1;
  let prev = last;
  for (let i = 1; i < datesDesc.length; i += 1) {
    const cur = Date.parse(datesDesc[i]);
    if (Math.round((prev - cur) / DAY) === 1) {
      run += 1;
      prev = cur;
    } else break;
  }
  return run;
}

// Uploads, days and streak count from the last level-unlock baseline (or account
// creation before the first unlock). Referrals are always lifetime.
export async function getUserLevelStats(client, userId) {
  const q = dbClient(client);
  const [{ rows }, { rows: claimRows }] = await Promise.all([
    q.query(
      `SELECT u.level_id,
              (SELECT COUNT(*)::int FROM posts p
                WHERE p.user_id = u.id AND p.status = 'published'
                  AND p.created_at >= COALESCE(u.level_baseline_at, u.created_at)) AS uploads,
              (SELECT COUNT(*)::int FROM referrals r WHERE r.referrer_id = u.id AND r.status = 'completed') AS referrals,
              GREATEST(0, FLOOR(EXTRACT(EPOCH FROM (now() - COALESCE(u.level_baseline_at, u.created_at))) / 86400))::int AS days,
              COALESCE(u.streak_days, 0)::int AS stored_streak,
              to_char(CURRENT_DATE, 'YYYY-MM-DD') AS today
       FROM users u WHERE u.id = $1`,
      [userId],
    ),
    q.query(
      `SELECT to_char(c.claim_date, 'YYYY-MM-DD') AS d
       FROM daily_bonus_claims c
       JOIN users u ON u.id = c.user_id
       WHERE c.user_id = $1
         AND (u.level_baseline_at IS NULL OR c.claim_date > u.level_baseline_at::date)
       ORDER BY c.claim_date DESC LIMIT 400`,
      [userId],
    ),
  ]);
  const row = rows[0];
  if (!row) return { uploads: 0, referrals: 0, days: 0, streak: 0, storedStreak: 0, levelId: null };
  return {
    uploads: Number(row.uploads) || 0,
    referrals: Number(row.referrals) || 0,
    days: Number(row.days) || 0,
    streak: streakFromClaims(claimRows.map((r) => r.d), row.today),
    storedStreak: Number(row.stored_streak) || 0,
    levelId: row.level_id === null || row.level_id === undefined ? null : Number(row.level_id),
  };
}

export function meetsRequirements(level, stats) {
  return (
    stats.uploads >= Number(level.reqUploads || 0) &&
    stats.referrals >= Number(level.reqReferrals || 0) &&
    stats.days >= Number(level.reqDays || 0) &&
    stats.streak >= Number(level.reqStreak || 0)
  );
}

// Current level is the stored level_id; the next rung of the ladder is the unlock target.
export function resolveLevel(levels, stats) {
  if (!levels.length) return { current: null, next: null, index: -1 };
  let index = 0;
  if (stats?.levelId !== null && stats?.levelId !== undefined) {
    const found = levels.findIndex((lvl) => lvl.id === Number(stats.levelId));
    if (found >= 0) index = found;
  }
  return { current: levels[index], next: levels[index + 1] || null, index };
}

export function requirementProgress(level, stats) {
  return REQUIREMENT_META.map((meta) => {
    const required = Number(level[`req${meta.key[0].toUpperCase()}${meta.key.slice(1)}`] || 0);
    const current = Number(stats[meta.stat] || 0);
    const met = current >= required;
    const pct = required <= 0 ? 100 : Math.min(100, Math.round((current / required) * 100));
    return { key: meta.key, label: meta.label, current, required, met, pct };
  });
}

export function summarizeLevel(levels, stats) {
  const { current, next } = resolveLevel(levels, stats);
  if (!current) return null;
  const nextRequirements = next ? requirementProgress(next, stats) : [];
  const canLevelUp = Boolean(next && meetsRequirements(next, stats));
  const progress = next
    ? Math.round(nextRequirements.reduce((sum, item) => sum + item.pct, 0) / Math.max(1, nextRequirements.length))
    : 100;
  return {
    id: current.id,
    name: current.name,
    badgeColor: current.badgeColor,
    levelNumber: current.levelNumber,
    xp: stats.xp ?? 0,
    progress,
    canLevelUp,
    nextName: next?.name || null,
    nextLevelNumber: next?.levelNumber || null,
    nextXp: next ? next.minXp : null,
    nextBadgeColor: next?.badgeColor || null,
    maxed: !next,
    totalLevels: levels.length,
    requirements: requirementProgress(current, stats),
    nextRequirements,
    ladder: levels.map((lvl) => ({
      levelNumber: lvl.levelNumber,
      name: lvl.name,
      badgeColor: lvl.badgeColor,
      reached: lvl.levelNumber <= current.levelNumber,
      current: lvl.id === current.id,
    })),
  };
}

// Loads the stored level plus fresh stats. Levels are not granted automatically:
// the member unlocks the next level from their profile after watching a rewarded ad.
export async function syncUserLevel(client, userId) {
  const q = dbClient(client);
  const [levels, stats, userRows] = await Promise.all([
    loadLevels(q),
    getUserLevelStats(q, userId),
    q.query('SELECT u.level_id, u.xp FROM users u WHERE u.id = $1', [userId]),
  ]);
  const row = userRows.rows[0];
  if (!row || !levels.length) {
    return { changed: false, leveledUp: false, level: null, previous: null, next: null, stats, levels, canLevelUp: false };
  }
  let levelId = row.level_id === null || row.level_id === undefined ? null : Number(row.level_id);
  if (!levels.some((lvl) => lvl.id === levelId)) {
    levelId = levels[0].id;
    await q.query('UPDATE users SET level_id = $2 WHERE id = $1', [userId, levelId]);
  }
  const fullStats = { ...stats, levelId };
  const { current, next } = resolveLevel(levels, fullStats);
  return {
    changed: false,
    leveledUp: false,
    level: current,
    previous: current,
    next,
    stats: fullStats,
    levels,
    canLevelUp: Boolean(next && meetsRequirements(next, fullStats)),
  };
}

export async function unlockLevel(userId) {
  return withTx(async (client) => {
    const { rows: userRows } = await client.query(
      'SELECT id, level_id, xp FROM users WHERE id = $1 FOR UPDATE',
      [userId],
    );
    const user = userRows[0];
    if (!user) throw new ApiError(404, 'USER_NOT_FOUND', 'User not found.');
    const levels = await loadLevels(client);
    if (!levels.length) throw new ApiError(500, 'LEVELS_MISSING', 'Levels are not configured.');

    let levelId = user.level_id === null || user.level_id === undefined ? null : Number(user.level_id);
    if (!levels.some((lvl) => lvl.id === levelId)) {
      levelId = levels[0].id;
      await client.query('UPDATE users SET level_id = $2 WHERE id = $1', [userId, levelId]);
    }
    const stats = { ...(await getUserLevelStats(client, userId)), levelId };
    const { current, next } = resolveLevel(levels, stats);
    if (!next) throw new ApiError(409, 'MAX_LEVEL', 'Aap pehle se highest level par hain.');
    if (!meetsRequirements(next, stats)) {
      const pending = requirementProgress(next, stats)
        .filter((item) => !item.met)
        .map((item) => `${item.label} (${item.current}/${item.required})`);
      throw new ApiError(
        409,
        'LEVEL_ELIGIBILITY_REQUIRED',
        `Level unlock ke liye requirements poori karein: ${pending.join(', ')}.`,
      );
    }
    const { rows: engRows } = await client.query(
      `SELECT e.id FROM ad_engagements e
       WHERE e.user_id = $1 AND e.status = 'completed'
         AND e.completed_at > now() - ($2 * interval '1 minute')
         AND NOT EXISTS (SELECT 1 FROM level_unlocks lu WHERE lu.engagement_id = e.id)
       ORDER BY e.completed_at DESC LIMIT 1`,
      [userId, LEVEL_UNLOCK_AD_WINDOW_MINUTES],
    );
    const engagement = engRows[0];
    if (!engagement) {
      throw new ApiError(409, 'LEVEL_UNLOCK_AD_REQUIRED', 'Level unlock ke liye pehle ek rewarded ad dekhein.');
    }
    await client.query(
      `INSERT INTO level_unlocks (id, user_id, engagement_id, from_level_id, to_level_id)
       VALUES ($1, $2, $3, $4, $5)`,
      [uuid(), userId, engagement.id, current.id, next.id],
    );
    await client.query(
      'UPDATE users SET level_id = $2, level_baseline_at = now() WHERE id = $1',
      [userId, next.id],
    );
    const freshStats = await getUserLevelStats(client, userId);
    const summary = summarizeLevel(levels, { ...freshStats, levelId: next.id, xp: Number(user.xp || 0) });
    return {
      leveledUp: true,
      level: { id: next.id, name: next.name, levelNumber: next.levelNumber, badgeColor: next.badgeColor },
      summary,
    };
  });
}
