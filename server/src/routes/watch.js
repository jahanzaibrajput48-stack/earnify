import { Router } from 'express';
import { z } from 'zod';
import { query, withTx } from '../db.js';
import { requireAuth, requireVerified } from '../middleware/auth.js';
import { listPosts, viewerAdultVisibility } from '../services/posts.js';
import { maybeRepairStreak } from '../services/activity.js';
import { mapAd } from '../services/serializers.js';
import {
  creditWallet,
  getOrCreateQuota,
  getPlatformSettings,
  getQuota,
  platformPublic,
} from '../services/economy.js';
import { ApiError, clampInt, dec, h, isUuid, money, roundMoney, uuid } from '../utils.js';

const router = Router();

function resolveLimit(settings, userLimit, levelLimit = null) {
  if (userLimit !== null && userLimit !== undefined && userLimit !== '') {
    return Number(userLimit);
  }
  if (levelLimit !== null && levelLimit !== undefined) {
    return Number(levelLimit);
  }
  return Number(settings.daily_phase2_quota);
}

async function quotaView(userId, userLimit = null, levelLimit = null) {
  const settings = await getPlatformSettings();
  const quota = await getQuota(userId);
  const used = Number(quota.completed_count);
  const limit = resolveLimit(settings, userLimit, levelLimit);
  const unlimited = limit === -1;
  return {
    used,
    limit,
    unlimited,
    remaining: unlimited ? null : Math.max(0, limit - used),
    earnedToday: quota.earned_total || '0',
    percent: unlimited ? 0 : limit > 0 ? Math.min(100, Math.round((used / limit) * 100)) : 100,
  };
}

router.get(
  '/watch/state',
  requireVerified,
  h(async (req, res) => {
    const settings = await getPlatformSettings();
    const [quota, adsCount] = await Promise.all([
      quotaView(req.user.id, req.user.daily_ad_limit, req.user.level_daily_ad_limit),
      query(
        `SELECT COUNT(*)::int AS c FROM ads
         WHERE status = 'active' AND slot_watch = TRUE AND network IS NULL
           AND spend + reward_efy <= budget_cap`,
      ),
    ]);
    res.json({
      settings: platformPublic(settings),
      quota,
      prefs: { adPacing: clampInt(settings.ad_interval, 1, 50, 1) },
      hasAds: Number(adsCount.rows[0].c) > 0 && settings.timer_ads_enabled !== false,
      viewer: {
        streakDays: req.user.streak_days,
        balance: req.user.wallet_balance || '0',
      },
    });
  }),
);

router.get(
  '/watch/next',
  requireVerified,
  h(async (req, res) => {
    const settings = await getPlatformSettings();
    const afterReels = clampInt(req.query.afterReels, 0, 500, 0);
    const requestedMode = req.query.mode === 'continuous' ? 'continuous' : 'cadence';
    const quota = await quotaView(req.user.id, req.user.daily_ad_limit, req.user.level_daily_ad_limit);
    const allowAdult = await viewerAdultVisibility(req.user);
    const interval = clampInt(settings.ad_interval, 1, 50, 1);
    const surface = req.query.surface === 'reels' ? 'reels' : req.query.surface === 'circle' ? 'circle' : 'watch';
    const slotColumn = surface === 'watch' ? 'slot_watch' : 'slot_reels';
    const adsEnabled = settings.phase1_enabled && settings.phase2_enabled;
    const continuous = requestedMode === 'continuous' && settings.continuous_ads_enabled;
    const canEarn = quota.unlimited || quota.remaining > 0;
    const reelsBlocked = surface === 'reels' && (!settings.reels_ads_enabled || settings.ad_gap_enabled === false);
    const circleBlocked = surface === 'circle' && settings.circle_ad_enabled === false;
    const timerBlocked = surface === 'watch' && settings.timer_ads_enabled === false;

    let reason = null;
    if (!settings.phase1_enabled) reason = 'phase1_off';
    else if (!settings.phase2_enabled) reason = 'phase2_off';
    else if (reelsBlocked) reason = settings.reels_ads_enabled ? 'ad_gap_off' : 'reels_ads_off';
    else if (circleBlocked) reason = 'circle_ad_off';
    else if (timerBlocked) reason = 'timer_ads_off';
    else if (!canEarn) reason = 'quota_reached';

    const adDue = adsEnabled && !reelsBlocked && !circleBlocked && !timerBlocked && canEarn
      && (surface === 'circle' || continuous || afterReels >= interval);

    if (adDue) {
      const feeDefault = Number(settings.platform_fee_percent);
      const wantAdmob = req.query.network === 'admob'
        && settings.admob_rewarded_enabled !== false
        && Boolean(String(settings.admob_rewarded_unit_id || '').trim());
      const pickAd = async (network) => {
        const filter = network ? 'a.network = $2' : 'a.network IS NULL';
        const params = network ? [req.user.id, network] : [req.user.id];
        const { rows } = await query(
          `SELECT a.* FROM ads a
           WHERE a.status = 'active' AND a.${slotColumn} = TRUE AND ${filter}
             AND a.spend + a.reward_efy <= a.budget_cap
             AND (SELECT COUNT(*) FROM ad_engagements e
                  WHERE e.ad_id = a.id AND e.user_id = $1::uuid AND e.view_date = CURRENT_DATE
                    AND e.status = 'completed') < a.daily_quota_per_user
             AND NOT EXISTS (SELECT 1 FROM ad_engagements p
                  WHERE p.ad_id = a.id AND p.user_id = $1::uuid AND p.view_date = CURRENT_DATE
                    AND p.status = 'pending' AND p.created_at > now() - interval '20 minutes')
           ORDER BY random() LIMIT 1`,
          params,
        );
        return rows[0] || null;
      };
      const ad = (wantAdmob ? await pickAd('admob') : null) || await pickAd(null);
      if (ad) {
        const feePercent = dec(ad.platform_fee_percent ?? feeDefault);
        const gross = dec(ad.reward_efy);
        const fee = roundMoney(gross.times(feePercent).div(100));
        const net = roundMoney(gross.minus(fee));
        const engagementId = uuid();
        await query(
          `INSERT INTO ad_engagements
            (id, ad_id, user_id, status, reward_efy, fee_efy, net_efy)
           VALUES ($1,$2,$3,'pending',$4,$5,$6)`,
          [engagementId, ad.id, req.user.id, money(gross), money(fee), money(net)],
        );
        return res.json({
          kind: 'ad',
          ad: mapAd(ad, { id: engagementId }, feeDefault, settings.ad_timer_seconds),
          quota,
          settings: platformPublic(settings),
          mode: continuous ? 'continuous' : 'cadence',
          interval,
        });
      }
      reason = 'no_ads';
    }

    const { items } = await listPosts({
      viewerId: req.user.id,
      allowAdult,
      order: 'random',
      limit: 1,
    });
    if (!items[0]) throw new ApiError(404, 'NO_REELS', 'No reels available yet.');
    res.json({
      kind: 'reel',
      reel: items[0],
      quota,
      settings: platformPublic(settings),
      mode: continuous ? 'continuous' : 'cadence',
      interval,
      reason,
    });
  }),
);

router.get(
  '/ads/network',
  h(async (_req, res) => {
    const settings = await getPlatformSettings();
    res.setHeader('Cache-Control', 'public, max-age=60');
    res.json({ networkAds: platformPublic(settings).networkAds });
  }),
);

router.get(
  '/ads/display',
  requireAuth,
  h(async (req, res) => {
    const { rows } = await query(
      `SELECT id, advertiser, title, description, thumbnail_url, cta_url
       FROM ads
       WHERE status = 'active' AND slot_feed = TRUE AND network IS NULL
       ORDER BY random() LIMIT 3`,
    );
    if (rows.length) {
      const fresh = [];
      for (const row of rows) {
        const ins = await query(
          `INSERT INTO ad_display_views (ad_id, user_id) VALUES ($1, $2)
           ON CONFLICT (ad_id, user_id, view_date) DO NOTHING RETURNING ad_id`,
          [row.id, req.user.id],
        );
        if (ins.rows[0]) fresh.push(row.id);
      }
      if (fresh.length) {
        await query('UPDATE ads SET views = views + 1 WHERE id = ANY($1::uuid[])', [fresh]);
      }
    }
    res.json({
      items: rows.map((row) => ({
        id: row.id,
        advertiser: row.advertiser,
        title: row.title,
        description: row.description,
        thumbnailUrl: row.thumbnail_url,
        ctaUrl: row.cta_url,
      })),
    });
  }),
);

router.post(
  '/ads/display/:id/click',
  requireVerified,
  h(async (req, res) => {
    if (!isUuid(req.params.id)) throw new ApiError(404, 'AD_NOT_FOUND', 'Ad not found.');
    const { rows } = await query(
      `SELECT id, cta_url FROM ads
       WHERE id = $1 AND status = 'active' AND slot_feed = TRUE AND network IS NULL`,
      [req.params.id],
    );
    if (!rows[0]) throw new ApiError(404, 'AD_NOT_FOUND', 'Ad not found.');
    const ins = await query(
      `INSERT INTO ad_display_clicks (ad_id, user_id) VALUES ($1, $2)
       ON CONFLICT (ad_id, user_id, click_date) DO NOTHING RETURNING ad_id`,
      [rows[0].id, req.user.id],
    );
    if (ins.rows[0]) {
      await query('UPDATE ads SET clicks = clicks + 1 WHERE id = $1', [rows[0].id]);
    }
    res.json({ ok: true, ctaUrl: rows[0].cta_url || null });
  }),
);

router.post(
  '/ads/:id/complete',
  requireVerified,
  h(async (req, res) => {
    const body = z
      .object({
        engagementId: z.string().uuid(),
        watchedSeconds: z.coerce.number().int().min(0).max(3600),
      })
      .parse(req.body);
    if (!isUuid(req.params.id)) throw new ApiError(404, 'ENGAGEMENT_NOT_FOUND', 'Ad session not found.');

    const outcome = await withTx(async (client) => {
      const settings = await getPlatformSettings(client);
      if (!settings.phase1_enabled || !settings.phase2_enabled) {
        return { error: new ApiError(409, 'ADS_DISABLED', 'Rewarded ads are currently turned off.') };
      }
      const { rows: engRows } = await client.query(
        'SELECT * FROM ad_engagements WHERE id = $1 AND user_id = $2 FOR UPDATE',
        [body.engagementId, req.user.id],
      );
      const engagement = engRows[0];
      if (!engagement || engagement.ad_id !== req.params.id) {
        return { error: new ApiError(404, 'ENGAGEMENT_NOT_FOUND', 'Ad session not found.') };
      }
      if (engagement.status === 'completed') {
        return { error: new ApiError(409, 'ALREADY_CLAIMED', 'This reward was already claimed.') };
      }
      if (engagement.status !== 'pending') {
        return { error: new ApiError(409, 'ENGAGEMENT_EXPIRED', 'This ad session expired. Watch again.') };
      }
      const fakeGate = settings.fake_gate_enabled !== false;
      const grace = Math.max(0, Math.min(30, Number(settings.ad_grace_seconds ?? 2)));
      const admobMin = Math.max(0, Math.min(180, Number(settings.admob_min_watch_seconds ?? 5)));
      const elapsedSec = Math.max(0, (Date.now() - new Date(engagement.created_at).getTime()) / 1000);
      if (fakeGate && elapsedSec > 7200) {
        await client.query("UPDATE ad_engagements SET status = 'expired' WHERE id = $1", [engagement.id]);
        return { error: new ApiError(409, 'ENGAGEMENT_EXPIRED', 'This ad session expired. Watch again.') };
      }

      const { rows: adRows } = await client.query('SELECT * FROM ads WHERE id = $1 FOR UPDATE', [
        req.params.id,
      ]);
      const ad = adRows[0];
      if (!ad || ad.status !== 'active') {
        await client.query("UPDATE ad_engagements SET status = 'expired' WHERE id = $1", [engagement.id]);
        return { error: new ApiError(409, 'AD_UNAVAILABLE', 'This ad is no longer running.') };
      }
      const timerRequired = Number(settings.ad_timer_seconds) || Number(ad.avg_timer_seconds) || 15;
      let storedWatched = Number(body.watchedSeconds);
      if (ad.network === 'admob') {
        if (fakeGate && admobMin > 0 && elapsedSec + 0.5 < admobMin) {
          return {
            error: new ApiError(400, 'AD_NOT_WATCHED', `Watch the full ad (${admobMin}s minimum) to earn.`),
          };
        }
        if (fakeGate) storedWatched = Math.max(0, Math.round(Math.min(storedWatched, elapsedSec)));
      } else {
        if (storedWatched < timerRequired - 1) {
          return {
            error: new ApiError(400, 'TIMER_NOT_COMPLETE', `Watch the full ${timerRequired}s to earn.`),
          };
        }
        if (fakeGate && elapsedSec + grace < timerRequired) {
          return {
            error: new ApiError(400, 'TIMER_NOT_COMPLETE', `Watch the full ${timerRequired}s to earn.`),
          };
        }
        if (fakeGate) storedWatched = Math.min(storedWatched, Math.max(0, Math.ceil(elapsedSec + grace)));
      }

      const quota = await getOrCreateQuota(client, req.user.id);
      const effectiveLimit = resolveLimit(settings, req.user.daily_ad_limit, req.user.level_daily_ad_limit);
      const unlimited = effectiveLimit === -1;
      if (!unlimited && Number(quota.completed_count) >= effectiveLimit) {
        await client.query("UPDATE ad_engagements SET status = 'expired' WHERE id = $1", [engagement.id]);
        return {
          error: new ApiError(409, 'DAILY_QUOTA_REACHED', 'Daily ad quota reached. Enjoy normal reels.'),
        };
      }
      const { rows: adCountRows } = await client.query(
        `SELECT COUNT(*)::int AS c FROM ad_engagements
         WHERE ad_id = $1 AND user_id = $2 AND view_date = CURRENT_DATE AND status = 'completed'`,
        [ad.id, req.user.id],
      );
      if (Number(adCountRows[0].c) >= Number(ad.daily_quota_per_user)) {
        await client.query("UPDATE ad_engagements SET status = 'expired' WHERE id = $1", [engagement.id]);
        return { error: new ApiError(409, 'AD_QUOTA_REACHED', 'You reached this ad’s daily limit.') };
      }
      if (dec(ad.spend).plus(dec(ad.reward_efy)).gt(dec(ad.budget_cap))) {
        await client.query("UPDATE ad_engagements SET status = 'expired' WHERE id = $1", [engagement.id]);
        return { error: new ApiError(409, 'AD_BUDGET_EXHAUSTED', 'This campaign budget is exhausted.') };
      }

      const feePercent = dec(ad.platform_fee_percent ?? settings.platform_fee_percent);
      const gross = roundMoney(ad.reward_efy);
      const fee = roundMoney(gross.times(feePercent).div(100));
      const net = roundMoney(gross.minus(fee));
      if (net.lte(0)) {
        return { error: new ApiError(400, 'NOTHING_TO_EARN', 'This ad has no claimable reward.') };
      }

      const commissionPercent = dec(settings.referral_commission_percent ?? 0);
      let commission = commissionPercent.gt(0)
        ? roundMoney(net.times(commissionPercent).div(100))
        : dec(0);
      let referrerId = null;
      if (commission.gt(0)) {
        const { rows: uplineRows } = await client.query(
          `SELECT COALESCE(u.referred_by,
             (SELECT a.id FROM users a
              WHERE LOWER(a.username) = 'earnify' AND a.status = 'active' AND a.id <> u.id
              ORDER BY a.created_at ASC LIMIT 1),
             (SELECT a.id FROM users a
              WHERE a.role = 'SUPER_ADMIN' AND a.status = 'active' AND a.id <> u.id
              ORDER BY a.created_at ASC LIMIT 1)) AS referrer_id
           FROM users u WHERE u.id = $1`,
          [req.user.id],
        );
        referrerId = uplineRows[0]?.referrer_id || null;
        if (!referrerId || referrerId === req.user.id) {
          referrerId = null;
          commission = dec(0);
        }
      }
      const earned = roundMoney(net.minus(commission));
      if (earned.lte(0)) {
        return { error: new ApiError(400, 'NOTHING_TO_EARN', 'This ad has no claimable reward.') };
      }

      await client.query(
        `UPDATE ad_engagements SET status = 'completed', watched_seconds = $2,
           reward_efy = $3, fee_efy = $4, net_efy = $5, completed_at = now()
         WHERE id = $1`,
        [engagement.id, storedWatched, money(gross), money(fee), money(net)],
      );
      await client.query(
        `UPDATE ads SET views = views + 1, spend = spend + $2, updated_at = now() WHERE id = $1`,
        [ad.id, money(gross)],
      );
      await client.query(
        `UPDATE daily_ad_quotas SET completed_count = completed_count + 1,
           earned_total = earned_total + $2
         WHERE user_id = $1 AND quota_date = CURRENT_DATE`,
        [req.user.id, money(earned)],
      );
      await client.query('UPDATE users SET xp = xp + 5 WHERE id = $1', [req.user.id]);

      const credited = await creditWallet(client, {
        userId: req.user.id,
        amount: earned,
        fee,
        type: 'ad_reward',
        referenceType: 'ad',
        referenceId: ad.id,
        note: `Reward from ${ad.advertiser} ad`,
        meta: {
          gross: money(gross),
          adTitle: ad.title,
          engagementId: engagement.id,
          referralCommission: money(commission),
        },
      });

      if (referrerId && commission.gt(0)) {
        await creditWallet(client, {
          userId: referrerId,
          amount: commission,
          type: 'referral_commission',
          counterpartyId: req.user.id,
          counterpartyLabel: `@${req.user.username}`,
          referenceType: 'ad',
          referenceId: ad.id,
          note: `Referral commission — ${Number(settings.referral_commission_percent)}% of @${req.user.username}'s ad reward`,
          meta: { percent: Number(settings.referral_commission_percent), earnerUsername: req.user.username, adId: ad.id },
        });
      }

      const streakRepair = await maybeRepairStreak(client, req.user.id, engagement.id);

      return {
        earned: money(earned),
        gross: money(gross),
        fee: money(fee),
        commission: money(commission),
        balance: credited.balance,
        transactionId: credited.transaction.id,
        streakRepair,
        quota: {
          used: Number(quota.completed_count) + 1,
          limit: effectiveLimit,
          unlimited,
          remaining: unlimited
            ? null
            : Math.max(0, effectiveLimit - (Number(quota.completed_count) + 1)),
          earnedToday: money(dec(quota.earned_total).plus(earned)),
        },
      };
    });

    if (outcome.error) throw outcome.error;
    res.json(outcome);
  }),
);

router.post(
  '/ads/:id/click',
  requireVerified,
  h(async (req, res) => {
    const body = z.object({ engagementId: z.string().uuid() }).parse(req.body);
    if (!isUuid(req.params.id)) throw new ApiError(404, 'AD_NOT_FOUND', 'Ad not found.');
    const { rows } = await query(
      `UPDATE ad_engagements SET clicked = TRUE
       WHERE id = $1 AND user_id = $2 AND ad_id = $3 AND clicked = FALSE
       RETURNING ad_id`,
      [body.engagementId, req.user.id, req.params.id],
    );
    if (rows[0]) {
      await query('UPDATE ads SET clicks = clicks + 1 WHERE id = $1', [req.params.id]);
    }
    const { rows: adRows } = await query('SELECT cta_url FROM ads WHERE id = $1', [req.params.id]);
    res.json({ ok: true, ctaUrl: adRows[0]?.cta_url || null });
  }),
);

export default router;
