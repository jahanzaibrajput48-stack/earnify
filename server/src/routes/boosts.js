import { Router } from 'express';
import { z } from 'zod';
import { query, withTx } from '../db.js';
import { requireVerified } from '../middleware/auth.js';
import { debitWallet, getPlatformSettings } from '../services/economy.js';
import { ApiError, h, money, uuid } from '../utils.js';

const router = Router();

const DEFAULT_OPTIONS = [
  { minutes: 10, coins: 10 },
  { minutes: 30, coins: 25 },
  { minutes: 60, coins: 45 },
];

function parseCoinOptions(value) {
  let parsed = value;
  if (typeof value === 'string') {
    try {
      parsed = JSON.parse(value);
    } catch {
      parsed = null;
    }
  }
  const list = Array.isArray(parsed) && parsed.length ? parsed : DEFAULT_OPTIONS;
  return list
    .map((item) => ({ minutes: Number(item?.minutes), coins: Number(item?.coins) }))
    .filter((item) => Number.isFinite(item.minutes) && item.minutes > 0
      && Number.isFinite(item.coins) && item.coins > 0)
    .sort((a, b) => a.minutes - b.minutes);
}

function boostConfig(settings) {
  return {
    enabled: Boolean(settings.boost_enabled),
    coinOptions: parseCoinOptions(settings.boost_coin_options),
    adMinutes: Math.max(1, Number(settings.boost_ad_minutes) || 15),
    cooldownMinutes: Math.max(0, Number(settings.boost_cooldown_minutes) || 0),
    perFeed: Math.min(5, Math.max(1, Number(settings.boost_per_feed) || 2)),
  };
}

function boostView(row) {
  return {
    id: row.id,
    method: row.method,
    minutes: Number(row.minutes),
    coinsSpent: String(row.coins_spent ?? '0'),
    adsWatched: Number(row.ads_watched || 0),
    status: row.status === 'active' && new Date(row.ends_at).getTime() > Date.now() ? 'active' : 'completed',
    startsAt: row.starts_at,
    endsAt: row.ends_at,
    createdAt: row.created_at,
    post: row.caption === undefined
      ? undefined
      : {
        id: row.post_id,
        type: row.post_type,
        caption: row.caption,
        thumbnailUrl: row.thumbnail_url,
        videoUrl: row.video_url,
      },
  };
}

const BOOST_SELECT = `
  SELECT b.*, p.type AS post_type, p.caption, p.thumbnail_url, p.video_url
  FROM post_boosts b JOIN posts p ON p.id = b.post_id`;

async function statePayload(userId) {
  const runner = { query };
  const settings = await getPlatformSettings();
  // Lazy-complete expired boosts so eligibility and history stay accurate.
  await runner.query(
    "UPDATE post_boosts SET status = 'completed' WHERE user_id = $1 AND status = 'active' AND ends_at <= now()",
    [userId],
  );
  const [activeRows, lastRows, historyRows, walletRows] = await Promise.all([
    runner.query(`${BOOST_SELECT} WHERE b.user_id = $1 AND b.status = 'active' AND b.ends_at > now() ORDER BY b.ends_at DESC LIMIT 1`, [userId]),
    runner.query(
      `SELECT ends_at + ($2::int * interval '1 minute') AS next_at
       FROM post_boosts WHERE user_id = $1 ORDER BY created_at DESC LIMIT 1`,
      [userId, boostConfig(settings).cooldownMinutes],
    ),
    runner.query(`${BOOST_SELECT} WHERE b.user_id = $1 ORDER BY b.created_at DESC LIMIT 10`, [userId]),
    runner.query('SELECT balance FROM wallets WHERE user_id = $1', [userId]),
  ]);
  const config = boostConfig(settings);
  const last = lastRows.rows[0];
  const nextAt = last?.next_at ? new Date(last.next_at) : null;
  return {
    ...config,
    balance: String(walletRows.rows[0]?.balance ?? '0'),
    active: activeRows.rows[0] ? boostView(activeRows.rows[0]) : null,
    nextEligibleAt: nextAt && nextAt.getTime() > Date.now() ? nextAt.toISOString() : null,
    history: historyRows.rows.map(boostView),
  };
}

async function assertBoostEligible(client, userId, settings) {
  if (!settings.boost_enabled) {
    throw new ApiError(409, 'BOOST_DISABLED', 'Boosting is currently turned off by the platform.');
  }
  const { rows: activeRows } = await client.query(
    "SELECT id FROM post_boosts WHERE user_id = $1 AND status = 'active' AND ends_at > now() LIMIT 1",
    [userId],
  );
  if (activeRows[0]) {
    throw new ApiError(409, 'BOOST_ACTIVE', 'Aap ka ek boost already chal raha hai. Uske khatam hone ka intezar karein.');
  }
  const cooldown = Math.max(0, Number(settings.boost_cooldown_minutes) || 0);
  if (cooldown > 0) {
    const { rows } = await client.query(
      `SELECT b.ends_at, b.ends_at + ($2::int * interval '1 minute') AS next_at
       FROM post_boosts b WHERE b.user_id = $1 ORDER BY b.created_at DESC LIMIT 1`,
      [userId, cooldown],
    );
    const nextAt = rows[0]?.next_at ? new Date(rows[0].next_at) : null;
    if (nextAt && nextAt.getTime() > Date.now()) {
      throw new ApiError(
        409,
        'BOOST_COOLDOWN',
        'Boosts ke darmiyan gap zaroori hai. Abhi agli boost kuch dair baad enable hogi.',
        { nextEligibleAt: nextAt.toISOString() },
      );
    }
  }
}

async function assertOwnPost(client, userId, postId) {
  const { rows } = await client.query(
    "SELECT id FROM posts WHERE id = $1 AND user_id = $2 AND status = 'published'",
    [postId, userId],
  );
  if (!rows[0]) {
    throw new ApiError(404, 'POST_NOT_FOUND', 'Sirf apni published content hi boost ki ja sakti hai.');
  }
}

async function insertBoost(client, { postId, userId, method, minutes, coinsSpent = 0, adsWatched = 0 }) {
  const id = uuid();
  const { rows } = await client.query(
    `INSERT INTO post_boosts (id, post_id, user_id, method, minutes, coins_spent, ads_watched, status, starts_at, ends_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7,'active', now(), now() + ($5::int * interval '1 minute'))
     RETURNING *`,
    [id, postId, userId, method, minutes, money(coinsSpent), adsWatched],
  );
  return rows[0];
}

router.get(
  '/boosts/state',
  requireVerified,
  h(async (req, res) => {
    res.json(await statePayload(req.user.id));
  }),
);

router.get(
  '/boosts/posts',
  requireVerified,
  h(async (req, res) => {
    const { rows } = await query(
      `SELECT id, type, caption, thumbnail_url, video_url, views, created_at
       FROM posts
       WHERE user_id = $1 AND status = 'published' AND type IN ('reel', 'post')
       ORDER BY created_at DESC LIMIT 24`,
      [req.user.id],
    );
    res.json({
      items: rows.map((row) => ({
        id: row.id,
        type: row.type,
        caption: row.caption,
        thumbnailUrl: row.thumbnail_url,
        videoUrl: row.video_url,
        views: Number(row.views),
        createdAt: row.created_at,
      })),
    });
  }),
);

router.post(
  '/boosts/coin',
  requireVerified,
  h(async (req, res) => {
    const body = z
      .object({
        postId: z.string().uuid(),
        minutes: z.coerce.number().int().positive(),
      })
      .parse(req.body);

    const outcome = await withTx(async (client) => {
      const settings = await getPlatformSettings(client);
      await assertBoostEligible(client, req.user.id, settings);
      await assertOwnPost(client, req.user.id, body.postId);
      const option = parseCoinOptions(settings.boost_coin_options).find((item) => item.minutes === body.minutes);
      if (!option) {
        throw new ApiError(400, 'INVALID_OPTION', 'Ye duration available nahi hai. Options refresh karein.');
      }
      const debit = await debitWallet(client, {
        userId: req.user.id,
        amount: option.coins,
        type: 'boost_spend',
        referenceType: 'post',
        referenceId: body.postId,
        note: `Content boost — ${option.minutes} min`,
        meta: { minutes: option.minutes, method: 'coins' },
      });
      const boost = await insertBoost(client, {
        postId: body.postId,
        userId: req.user.id,
        method: 'coins',
        minutes: option.minutes,
        coinsSpent: option.coins,
      });
      return { boostId: boost.id, endsAt: boost.ends_at, minutes: option.minutes, coins: option.coins, balance: debit.balance };
    });

    res.json({ ...outcome, state: await statePayload(req.user.id) });
  }),
);

router.post(
  '/boosts/ad/session',
  requireVerified,
  h(async (req, res) => {
    const body = z.object({ postId: z.string().uuid() }).parse(req.body);

    const outcome = await withTx(async (client) => {
      const settings = await getPlatformSettings(client);
      if (settings.timer_ads_enabled === false) {
        throw new ApiError(403, 'TIMER_ADS_OFF', 'Timer ads abhi off hain — Boost ad se boost filhaal band hai.');
      }
      await assertBoostEligible(client, req.user.id, settings);
      await assertOwnPost(client, req.user.id, body.postId);
      const { rows: adRows } = await client.query(
        `SELECT a.* FROM ads a
         WHERE a.status = 'active' AND a.slot_boost = TRUE
           AND a.spend + a.reward_efy <= a.budget_cap
           AND NOT EXISTS (
             SELECT 1 FROM boost_ad_sessions s
             WHERE s.ad_id = a.id AND s.user_id = $1 AND s.status = 'pending'
               AND s.created_at > now() - interval '20 minutes'
           )
         ORDER BY random() LIMIT 1`,
        [req.user.id],
      );
      const ad = adRows[0];
      if (!ad) throw new ApiError(404, 'NO_BOOST_ADS', 'Abhi koi ad available nahi hai. Thori dair baad try karein.');
      const sessionId = uuid();
      await client.query(
        `INSERT INTO boost_ad_sessions (id, user_id, post_id, ad_id, status) VALUES ($1,$2,$3,$4,'pending')`,
        [sessionId, req.user.id, body.postId, ad.id],
      );
      return {
        sessionId,
        ad: {
          id: ad.id,
          advertiser: ad.advertiser,
          title: ad.title,
          videoUrl: ad.video_url,
          thumbnailUrl: ad.thumbnail_url,
          ctaUrl: ad.cta_url,
          timerSeconds: Number(settings.ad_timer_seconds) || Number(ad.avg_timer_seconds) || 15,
        },
        boostMinutes: boostConfig(settings).adMinutes,
      };
    });

    res.json(outcome);
  }),
);

router.post(
  '/boosts/ad/complete',
  requireVerified,
  h(async (req, res) => {
    const body = z
      .object({
        sessionId: z.string().uuid(),
        watchedSeconds: z.coerce.number().int().min(0).max(7200),
      })
      .parse(req.body);

    const outcome = await withTx(async (client) => {
      const settings = await getPlatformSettings(client);
      const { rows: sessionRows } = await client.query(
        'SELECT * FROM boost_ad_sessions WHERE id = $1 AND user_id = $2 FOR UPDATE',
        [body.sessionId, req.user.id],
      );
      const session = sessionRows[0];
      if (!session) throw new ApiError(404, 'BOOST_SESSION_NOT_FOUND', 'Boost ad session nahi mili.');
      if (session.status === 'completed') {
        throw new ApiError(409, 'BOOST_ALREADY_CLAIMED', 'Ye boost ad already claim ho chuki hai.');
      }
      if (session.status !== 'pending' || Date.now() - new Date(session.created_at).getTime() > 20 * 60 * 1000) {
        await client.query("UPDATE boost_ad_sessions SET status = 'expired' WHERE id = $1", [session.id]);
        throw new ApiError(409, 'BOOST_SESSION_EXPIRED', 'Session expire ho gayi. Dobara ad dekhein.');
      }
      const { rows: adRows } = await client.query('SELECT * FROM ads WHERE id = $1', [session.ad_id]);
      const ad = adRows[0];
      if (!ad || ad.status !== 'active') {
        await client.query("UPDATE boost_ad_sessions SET status = 'expired' WHERE id = $1", [session.id]);
        throw new ApiError(409, 'AD_UNAVAILABLE', 'Ye ad ab chal nahi rahi.');
      }
      const timerRequired = Number(settings.ad_timer_seconds) || Number(ad.avg_timer_seconds) || 15;
      if (body.watchedSeconds < timerRequired - 1) {
        throw new ApiError(400, 'TIMER_NOT_COMPLETE', `Ad ka full ${timerRequired}s timer mukammal karein.`);
      }
      await assertBoostEligible(client, req.user.id, settings);
      await assertOwnPost(client, req.user.id, session.post_id);

      const minutes = boostConfig(settings).adMinutes;
      await client.query(
        "UPDATE boost_ad_sessions SET status = 'completed', watched_seconds = $2 WHERE id = $1",
        [session.id, body.watchedSeconds],
      );
      await client.query('UPDATE ads SET views = views + 1 WHERE id = $1', [ad.id]);
      const boost = await insertBoost(client, {
        postId: session.post_id,
        userId: req.user.id,
        method: 'ads',
        minutes,
        adsWatched: 1,
      });
      return { boostId: boost.id, endsAt: boost.ends_at, minutes };
    });

    res.json({ ...outcome, state: await statePayload(req.user.id) });
  }),
);

export default router;
