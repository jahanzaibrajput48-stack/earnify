import { Router } from 'express';
import { z } from 'zod';
import { query, withTx } from '../db.js';
import { requireVerified } from '../middleware/auth.js';
import { upload, uploadImage } from '../middleware/upload.js';
import {
  attachHttpViewer,
  broadcastLike,
  broadcastRoomEvent,
  endLiveRoom,
  ingestHostHttpChunk,
  isLiveStreaming,
  kickCohost,
} from '../services/live-relay.js';
import {
  accessMode,
  canGoLive,
  creditWallet,
  debitWallet,
  getPlatformSettings,
  getWallet,
} from '../services/economy.js';
import { liveLog } from '../services/live-debug.js';
import { computeAgencyCommission, recordAgencyCommission } from '../services/agency.js';
import { mapPost, POST_SELECT } from '../services/serializers.js';
import { createAlert } from '../services/alerts.js';
import { syncUserLevel } from '../services/levels.js';
import { queuePush } from '../services/push.js';
import { isKnownLensKey } from './lenses.js';
import { ApiError, dec, h, isAdminRole, money, roundMoney, uuid } from '../utils.js';

const router = Router();

const LIVE_NSFW_BLOCK_SCORE = 0.75;
const FIRST_GIFT_BONUS_EFY = 30;

const LENS_KEY_RE = /^[a-z0-9_-]{0,32}$/;
const PRESENCE_WINDOW = "interval '45 seconds'";
const PRESENCE_TOUCH_MS = 12000;
const presenceTouch = new Map();
const presenceSeen = new Map();
const presenceCountCache = new Map();
const presencePending = new Map();
const presenceFlushMs = 1200;
const stateCache = new Map();
const STATE_CACHE_TTL_MS = 2500;
const hostPostCache = new Map();
const HOST_POST_TTL_MS = 8000;

async function loadHostPostInfo(postId) {
  const cached = hostPostCache.get(postId);
  if (cached && Date.now() - cached.at < HOST_POST_TTL_MS) return cached.value;
  const { rows } = await query(
    "SELECT id, user_id, live_ended_at FROM posts WHERE id = $1::uuid AND type = 'live'",
    [postId],
  );
  const value = rows[0] || null;
  if (hostPostCache.size > 256) hostPostCache.clear();
  hostPostCache.set(postId, { at: Date.now(), value });
  return value;
}

function invalidateLiveState(postId) {
  stateCache.delete(postId);
  hostPostCache.delete(postId);
}

function touchLivePresence(postId, userId) {
  const nowMs = Date.now();
  let room = presenceSeen.get(postId);
  if (!room) {
    room = new Map();
    presenceSeen.set(postId, room);
  }
  room.set(userId, nowMs);

  const presenceKey = `${postId}:${userId}`;
  if (nowMs - (presenceTouch.get(presenceKey) || 0) > PRESENCE_TOUCH_MS) {
    presenceTouch.set(presenceKey, nowMs);
    let pending = presencePending.get(postId);
    if (!pending) {
      pending = new Set();
      presencePending.set(postId, pending);
    }
    pending.add(userId);
  }

  let dc = presenceCountCache.get(postId);
  if (!dc || nowMs - dc.at >= 1000) {
    for (const [uid, seenAt] of room) {
      if (nowMs - seenAt > 45000) room.delete(uid);
    }
    dc = { count: room.size, at: nowMs };
    presenceCountCache.set(postId, dc);
  }
  return dc.count;
}

let presenceFlushing = false;

async function flushPresencePending() {
  if (presenceFlushing) return;
  presenceFlushing = true;
  try {
    let budget = 8000;
    for (const [postId, userIds] of presencePending) {
      if (budget <= 0) break;
      if (!isUuid(postId) || !userIds.size) {
        presencePending.delete(postId);
        continue;
      }
      const take = Math.min(userIds.size, budget, 400);
      const ids = [];
      for (const uid of userIds) {
        ids.push(uid);
        if (ids.length >= take) break;
      }
      for (const uid of ids) userIds.delete(uid);
      budget -= ids.length;
      if (!userIds.size) presencePending.delete(postId);
      const params = [postId];
      const values = ids.map((uid) => {
        params.push(uid);
        return `($1::uuid, $${params.length}::uuid, now())`;
      });
      try {
        await query(
          `INSERT INTO live_presence (post_id, user_id, last_seen) VALUES ${values.join(',')}
           ON CONFLICT (post_id, user_id) DO UPDATE SET last_seen = now()`,
          params,
        );
      } catch (err) {
        console.error('[live] presence flush failed', err?.message || err);
      }
    }
  } finally {
    presenceFlushing = false;
  }
}

const presenceFlusher = setInterval(() => {
  if (presencePending.size) flushPresencePending().catch(() => {});
  const nowMs = Date.now();
  if (presenceTouch.size > 4000) {
    for (const [key, seenAt] of presenceTouch) {
      if (nowMs - seenAt > 120000) presenceTouch.delete(key);
    }
  }
  for (const [postId, room] of presenceSeen) {
    for (const [uid, seenAt] of room) {
      if (nowMs - seenAt > 45000) room.delete(uid);
    }
    if (!room.size && !presencePending.has(postId)) {
      presenceSeen.delete(postId);
      presenceCountCache.delete(postId);
    }
  }
  if (stateCache.size > 64) {
    for (const [postId, entry] of stateCache) {
      if (nowMs - entry.at > 5000) stateCache.delete(postId);
    }
  }
}, presenceFlushMs);
if (typeof presenceFlusher.unref === 'function') presenceFlusher.unref();

async function buildLiveState(postId) {
  const post = await loadLive(postId);
  const [giftRows, totalRows, topRows, messageRows, superRows, cohostRows, challenge, race] = await Promise.all([
    query(
      `SELECT g.*, COALESCE(gf.animation, 'sparkle') AS animation,
              u.username AS sender_username, u.display_name AS sender_display_name,
              u.avatar_url AS sender_avatar_url, u.avatar_color AS sender_avatar_color
       FROM live_gifts g JOIN users u ON u.id = g.sender_id
       LEFT JOIN gifts gf ON gf.id = g.gift_id
       WHERE g.post_id = $1::uuid ORDER BY g.created_at DESC LIMIT 30`,
      [post.id],
    ),
    query(
      `SELECT COALESCE(SUM(price_efy) FILTER (WHERE COALESCE(currency, 'efy') = 'efy'), 0) AS efy,
              COALESCE(SUM(price_efy) FILTER (WHERE currency = 'diamond'), 0) AS diamond,
              COUNT(*)::int AS c
       FROM live_gifts WHERE post_id = $1::uuid`,
      [post.id],
    ),
    query(
      `SELECT u.username, u.display_name, u.avatar_url, u.avatar_color, SUM(g.price_efy) AS total
       FROM live_gifts g JOIN users u ON u.id = g.sender_id
       WHERE g.post_id = $1::uuid AND COALESCE(g.currency, 'efy') = 'efy'
       GROUP BY u.id ORDER BY total DESC LIMIT 3`,
      [post.id],
    ),
    query(
      `${MESSAGE_SELECT}
       WHERE m.post_id = $1::uuid ORDER BY m.created_at DESC LIMIT 40`,
      [post.id],
    ),
    query(
      `${MESSAGE_SELECT}
       WHERE m.post_id = $1::uuid AND m.kind = 'super' ORDER BY m.created_at DESC LIMIT 3`,
      [post.id],
    ),
    query(
      `SELECT c.user_id, c.video_url, c.joined_at, u.username, u.display_name, u.avatar_url, u.avatar_color
       FROM live_cohosts c JOIN users u ON u.id = c.user_id
       WHERE c.post_id = $1::uuid ORDER BY c.joined_at ASC`,
      [post.id],
    ),
    buildChallengeView(post.id),
    buildRaceView(post.id),
  ]);
  return {
    post,
    gifts: giftRows.rows.map(giftEvent),
    totals: {
      efy: Number(totalRows.rows[0].efy),
      diamond: Number(totalRows.rows[0].diamond || 0),
      count: Number(totalRows.rows[0].c),
    },
    topSupporters: topRows.rows.map((row) => ({
      username: row.username,
      displayName: row.display_name,
      avatarUrl: row.avatar_url,
      avatarColor: row.avatar_color,
      total: Number(row.total),
    })),
    messages: messageRows.rows.reverse().map(messageEvent),
    chatHasMore: messageRows.rows.length >= 40,
    superChats: superRows.rows.map(messageEvent),
    cohosts: cohostRows.rows.map((row) => ({
      user: {
        id: row.user_id,
        username: row.username,
        displayName: row.display_name,
        avatarUrl: row.avatar_url,
        avatarColor: row.avatar_color,
      },
      videoUrl: row.video_url || null,
      joinedAt: row.joined_at,
    })),
    challenge,
    race,
  };
}

function getLiveState(postId) {
  const nowMs = Date.now();
  const existing = stateCache.get(postId);
  if (existing && nowMs - existing.at < STATE_CACHE_TTL_MS) return existing.promise;
  const entry = { at: nowMs, promise: null, value: null };
  entry.promise = buildLiveState(postId)
    .then((value) => {
      entry.value = value;
      return value;
    })
    .catch((err) => {
      if (stateCache.get(postId) === entry) stateCache.delete(postId);
      throw err;
    });
  stateCache.set(postId, entry);
  return entry.promise;
}

async function loadLive(postId) {
  const { rows } = await query(`${POST_SELECT} WHERE p.id = $2::uuid AND p.type = 'live'`, [
    '00000000-0000-0000-0000-000000000000',
    postId,
  ]);
  if (!rows[0]) throw new ApiError(404, 'LIVE_NOT_FOUND', 'This live room does not exist.');
  return rows[0];
}

function isUuid(value) {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(value || ''));
}

async function challengeProgress(runner, postId, challenge) {
  if (!challenge) return null;
  const { rows } = await runner.query(
    `SELECT COALESCE(SUM(price_efy), 0) AS total FROM live_gifts
     WHERE post_id = $1::uuid AND created_at >= $2 AND COALESCE(currency, 'efy') = 'efy'`,
    [postId, challenge.started_at],
  );
  return Number(rows[0].total);
}

async function latestChallenge(postId) {
  const { rows } = await query(
    `SELECT * FROM live_challenges WHERE post_id = $1::uuid ORDER BY started_at DESC LIMIT 1`,
    [postId],
  );
  return rows[0] || null;
}

async function buildChallengeView(postId) {
  let challenge = await latestChallenge(postId);
  if (!challenge) return null;
  if (challenge.status === 'active' && new Date(challenge.ends_at).getTime() <= Date.now()) {
    await query("UPDATE live_challenges SET status = 'ended' WHERE id = $1", [challenge.id]);
    challenge = { ...challenge, status: 'ended' };
  }
  const progress = await challengeProgress({ query }, postId, challenge);
  return {
    id: challenge.id,
    title: challenge.title,
    goalEfy: Number(challenge.goal_efy),
    progressEfy: progress,
    durationMinutes: challenge.duration_minutes,
    status: challenge.status,
    startedAt: challenge.started_at,
    endsAt: challenge.ends_at,
    completedAt: challenge.completed_at,
  };
}

function giftEvent(row) {
  return {
    id: row.id,
    giftCode: row.gift_code,
    giftName: row.gift_name,
    emoji: row.emoji,
    animation: row.animation || 'sparkle',
    quantity: row.quantity,
    priceEfy: Number(row.price_efy),
    currency: row.currency === 'diamond' ? 'diamond' : 'efy',
    createdAt: row.created_at,
    sender: {
      id: row.sender_id,
      username: row.sender_username,
      displayName: row.sender_display_name,
      avatarUrl: row.sender_avatar_url,
      avatarColor: row.sender_avatar_color,
    },
  };
}

function messageEvent(row) {
  return {
    id: row.id,
    body: row.body,
    kind: row.kind,
    amountEfy: Number(row.amount_efy || 0),
    createdAt: row.created_at,
    author: {
      id: row.user_id,
      username: row.username,
      displayName: row.display_name,
      avatarUrl: row.avatar_url,
      avatarColor: row.avatar_color,
    },
  };
}

const MESSAGE_SELECT = `
  SELECT m.*, u.username, u.display_name, u.avatar_url, u.avatar_color
  FROM live_messages m JOIN users u ON u.id = m.user_id`;

router.get(
  '/live/wallpapers',
  h(async (_req, res) => {
    const { rows } = await query(
      `SELECT key, label, emoji, image_url FROM live_wallpapers
       WHERE active = TRUE ORDER BY sort_order ASC, label ASC`,
    );
    res.setHeader('Cache-Control', 'no-cache');
    res.json({
      wallpapers: rows.map((row) => ({
        key: row.key,
        label: row.label,
        emoji: row.emoji,
        imageUrl: row.image_url || '',
      })),
    });
  }),
);

router.get(
  '/live/gifts',
  requireVerified,
  h(async (req, res) => {
    const { rows } = await query(
      'SELECT id, code, name, emoji, price_efy, tier, animation, currency FROM gifts WHERE active = TRUE ORDER BY sort_order ASC',
    );
    const wallet = await getWallet(null, req.user.id);
    const settings = await getPlatformSettings();
    const diamondsOk = (settings.diamond_enabled ?? true) !== false && (settings.diamond_gifting_enabled ?? true) !== false;
    const sentBefore = await query(
      "SELECT 1 FROM live_gifts WHERE sender_id = $1::uuid AND COALESCE(currency, 'efy') = 'efy' LIMIT 1",
      [req.user.id],
    );
    res.json({
      items: rows.filter((row) => diamondsOk || row.currency !== 'diamond').map((row) => ({
        id: row.id,
        code: row.code,
        name: row.name,
        emoji: row.emoji,
        priceEfy: Number(row.price_efy),
        currency: row.currency === 'diamond' ? 'diamond' : 'efy',
        tier: row.tier,
        animation: row.animation || 'sparkle',
      })),
      balance: wallet?.balance ?? '0',
      diamondBalance: wallet?.balance_diamond ?? '0',
      diamondEnabled: (settings.diamond_enabled ?? true) !== false,
      diamondGiftingEnabled: (settings.diamond_gifting_enabled ?? true) !== false,
      hasSentGift: Boolean(sentBefore.rows[0]),
      firstGiftBonusEfy: FIRST_GIFT_BONUS_EFY,
    });
  }),
);

router.get(
  '/live/active',
  requireVerified,
  h(async (req, res) => {
    const tab = req.query.tab === 'following' ? 'following' : 'foryou';
    const followClause = tab === 'following'
      ? `AND EXISTS (SELECT 1 FROM follows f WHERE f.follower_id = $1::uuid AND f.following_id = p.user_id)`
      : '';
    const { rows } = await query(
      `SELECT p.id, p.caption, p.video_url, p.thumbnail_url, p.live_aspect, p.views, p.created_at,
              u.id AS author_id, u.username, u.display_name, u.avatar_url, u.avatar_color,
              u.monetization_verified, u.role,
              (SELECT COUNT(*)::int FROM live_presence lp
                WHERE lp.post_id = p.id AND lp.last_seen > now() - ${PRESENCE_WINDOW}) AS viewers,
              EXISTS (SELECT 1 FROM follows f2
                WHERE f2.follower_id = $1::uuid AND f2.following_id = p.user_id) AS is_following
       FROM posts p JOIN users u ON u.id = p.user_id
       WHERE p.type = 'live' AND p.status = 'published' AND p.live_ended_at IS NULL
         AND p.created_at > now() - interval '24 hours'
         ${followClause}
       ORDER BY viewers DESC, p.created_at DESC
       LIMIT 30`,
      [req.user.id],
    );
    res.json({
      tab,
      items: rows.map((row) => ({
        id: row.id,
        caption: row.caption || '',
        videoUrl: row.video_url,
        thumbnailUrl: row.thumbnail_url,
        aspect: row.live_aspect || '9:16',
        viewers: Number(row.viewers || 0),
        views: Number(row.views || 0),
        isFollowing: Boolean(row.is_following),
        createdAt: row.created_at,
        author: {
          id: row.author_id,
          username: row.username,
          displayName: row.display_name,
          avatarUrl: row.avatar_url,
          avatarColor: row.avatar_color,
          monetizationVerified: Boolean(row.monetization_verified) || isAdminRole(row.role),
        },
      })),
    });
  }),
);

router.get(
  '/live/:id/state',
  requireVerified,
  h(async (req, res) => {
    if (!isUuid(req.params.id)) throw new ApiError(404, 'LIVE_NOT_FOUND', 'This live room does not exist.');
    const snapshot = await getLiveState(req.params.id);
    const post = snapshot.post;
    const viewers = touchLivePresence(post.id, req.user.id);
    const wallet = await getWallet(null, req.user.id);
    res.json({
      post: mapPost(post),
      isHost: post.user_id === req.user.id,
      liveEnded: Boolean(post.live_ended_at),
      streaming: isLiveStreaming(post.id),
      viewers,
      balance: wallet?.balance ?? '0',
      diamondBalance: wallet?.balance_diamond ?? '0',
      gifts: snapshot.gifts,
      totals: snapshot.totals,
      topSupporters: snapshot.topSupporters,
      challenge: snapshot.challenge,
      race: snapshot.race,
      messages: snapshot.messages,
      chatHasMore: snapshot.chatHasMore,
      superChats: snapshot.superChats,
      cohosts: snapshot.cohosts,
      me: { id: req.user.id, username: req.user.username, displayName: req.user.display_name },
    });
  }),
);

router.post(
  '/live/:id/gift',
  requireVerified,
  h(async (req, res) => {
    if (!isUuid(req.params.id)) throw new ApiError(404, 'LIVE_NOT_FOUND', 'This live room does not exist.');
    const body = z
      .object({
        giftId: z.string().uuid(),
        quantity: z.coerce.number().int().min(1).max(10).default(1),
        side: z.enum(['host', 'opponent']).optional(),
      })
      .parse(req.body);
    await settleExpiredRaces(req.params.id);

    const outcome = await withTx(async (client) => {
      const { rows: postRows } = await client.query(
        "SELECT * FROM posts WHERE id = $1::uuid AND type = 'live' FOR UPDATE",
        [req.params.id],
      );
      const post = postRows[0];
      if (!post) return { error: new ApiError(404, 'LIVE_NOT_FOUND', 'This live room does not exist.') };
      if (post.live_ended_at) return { error: new ApiError(409, 'LIVE_ENDED', 'This live has ended.') };
      const { rows: raceRows } = await client.query(
        `SELECT * FROM live_races
         WHERE post_id = $1::uuid AND status = 'active' AND ends_at > now()
         ORDER BY started_at DESC LIMIT 1 FOR UPDATE`,
        [post.id],
      );
      const activeRace = raceRows[0] || null;
      const side = activeRace && body.side === 'opponent' ? 'opponent' : 'host';
      const recipientId = activeRace && side === 'opponent' ? activeRace.opponent_id : post.user_id;
      if (recipientId === req.user.id) {
        return { error: new ApiError(400, 'CANNOT_GIFT_SELF', 'You cannot send a gift to your own side.') };
      }
      if (activeRace && side === 'opponent') {
        const { rows: cohostRows } = await client.query(
          'SELECT 1 FROM live_cohosts WHERE post_id = $1::uuid AND user_id = $2::uuid',
          [post.id, recipientId],
        );
        if (!cohostRows[0]) {
          return { error: new ApiError(409, 'RACE_OPPONENT_LEFT', 'The co-host has left this live — pick the other side.') };
        }
      }
      const { rows: giftRows } = await client.query(
        'SELECT * FROM gifts WHERE id = $1 AND active = TRUE',
        [body.giftId],
      );
      const gift = giftRows[0];
      if (!gift) return { error: new ApiError(404, 'GIFT_NOT_FOUND', 'This gift is no longer available.') };
      const { rows: priorGiftRows } = await client.query(
        "SELECT 1 FROM live_gifts WHERE sender_id = $1::uuid AND COALESCE(currency, 'efy') = 'efy' LIMIT 1",
        [req.user.id],
      );
      const isFirstGift = !priorGiftRows[0];

      const settings = await getPlatformSettings(client);
      const giftCurrency = gift.currency === 'diamond' ? 'diamond' : 'efy';
      if (giftCurrency === 'diamond') {
        if ((settings.diamond_enabled ?? true) === false || (settings.diamond_gifting_enabled ?? true) === false) {
          throw new ApiError(403, 'DIAMOND_GIFTS_DISABLED', 'Diamond EFY gifting is currently paused by the Earnify admin.');
        }
        if (activeRace) {
          throw new ApiError(400, 'DIAMOND_GIFT_RACE', 'Diamond gifts are not available during a Gift Race — use golden EFY gifts.');
        }
        const total = roundMoney(dec(gift.price_efy).times(body.quantity));
        const feePercent = dec(settings.platform_fee_percent ?? 0);
        const fee = roundMoney(total.times(feePercent).div(100));
        const hostDiamond = roundMoney(total.minus(fee));
        const sent = await debitWallet(client, {
          userId: req.user.id,
          amount: total,
          fee,
          type: 'diamond_gift_sent',
          currency: 'diamond',
          counterpartyId: recipientId,
          referenceType: 'live',
          referenceId: post.id,
          note: `Sent ${gift.name} × ${body.quantity} Diamond gift in a live`,
          meta: { gift: gift.code, quantity: body.quantity, currency: 'diamond', hostDiamond: money(hostDiamond) },
        });
        const giftId = uuid();
        if (hostDiamond.gt(0)) {
          await creditWallet(client, {
            userId: recipientId,
            amount: hostDiamond,
            fee,
            type: 'diamond_gift_received',
            currency: 'diamond',
            counterpartyId: req.user.id,
            counterpartyLabel: `@${req.user.username}`,
            referenceType: 'live',
            referenceId: post.id,
            note: `Live Diamond gift — ${gift.name} × ${body.quantity} from @${req.user.username}`,
            meta: { gift: gift.code, quantity: body.quantity, currency: 'diamond', sender: req.user.username },
          });
        }
        await client.query(
          `INSERT INTO live_gifts
            (id, post_id, sender_id, host_id, gift_id, gift_code, gift_name, emoji, quantity, price_efy, host_efy, race_id, race_side, agency_commission, currency)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)`,
          [
            giftId,
            post.id,
            req.user.id,
            recipientId,
            gift.id,
            gift.code,
            gift.name,
            gift.emoji,
            body.quantity,
            money(total),
            money(hostDiamond),
            null,
            null,
            '0',
            'diamond',
          ],
        );
        return {
          ok: true,
          balance: null,
          diamondBalance: sent.balance,
          currency: 'diamond',
          firstGiftBonus: 0,
          recipientId,
          raceId: null,
          gift: {
            id: giftId,
            giftCode: gift.code,
            giftName: gift.name,
            emoji: gift.emoji,
            animation: gift.animation || 'sparkle',
            quantity: body.quantity,
            priceEfy: Number(total),
            currency: 'diamond',
            sender: {
              id: req.user.id,
              username: req.user.username,
              displayName: req.user.display_name,
              avatarUrl: req.user.avatar_url,
              avatarColor: req.user.avatar_color,
            },
          },
          challengeCompleted: false,
          challenge: null,
        };
      }
      const total = roundMoney(dec(gift.price_efy).times(body.quantity));
      const feePercent = dec(settings.platform_fee_percent ?? 0);
      const fee = roundMoney(total.times(feePercent).div(100));
      const hostEfy = roundMoney(total.minus(fee));

      const sent = await debitWallet(client, {
        userId: req.user.id,
        amount: total,
        type: 'gift_sent',
        counterpartyId: recipientId,
        referenceType: 'live',
        referenceId: post.id,
        note: `Sent ${gift.name} × ${body.quantity} in a live`,
        meta: { gift: gift.code, quantity: body.quantity, hostEfy: money(hostEfy), side: activeRace ? side : undefined },
      });
      const giftId = uuid();
      const agency = await computeAgencyCommission(client, { hostId: recipientId, hostEfy });
      const hostNet = agency ? agency.hostNet : hostEfy;
      if (hostNet.gt(0)) {
        await creditWallet(client, {
          userId: recipientId,
          amount: hostNet,
          fee,
          type: 'gift_received',
          counterpartyId: req.user.id,
          counterpartyLabel: `@${req.user.username}`,
          referenceType: 'live',
          referenceId: post.id,
          note: `Live gift — ${gift.name} × ${body.quantity} from @${req.user.username}`,
          meta: {
            gift: gift.code,
            quantity: body.quantity,
            sender: req.user.username,
            side: activeRace ? side : undefined,
            agencyCommission: agency ? money(agency.commission) : undefined,
            agencyRate: agency ? agency.rate : undefined,
          },
        });
      }
      if (agency) {
        await creditWallet(client, {
          userId: agency.ownerId,
          amount: agency.commission,
          type: 'agency_commission',
          counterpartyId: recipientId,
          counterpartyLabel: `@${agency.hostUsername}`,
          referenceType: 'live',
          referenceId: post.id,
          note: `Agency commission ${agency.rate}% — ${gift.name} × ${body.quantity} from @${agency.hostUsername}`,
          meta: {
            source: 'live_gift',
            gift: gift.code,
            quantity: body.quantity,
            hostEfy: money(hostEfy),
            rate: agency.rate,
          },
        });
        await recordAgencyCommission(client, {
          agencyId: agency.agencyId,
          ownerId: agency.ownerId,
          hostId: recipientId,
          sourceType: 'live_gift',
          sourceId: giftId,
          postId: post.id,
          hostEfy,
          rate: agency.rate,
          amount: agency.commission,
        });
      }

      await client.query(
        `INSERT INTO live_gifts
          (id, post_id, sender_id, host_id, gift_id, gift_code, gift_name, emoji, quantity, price_efy, host_efy, race_id, race_side, agency_commission, currency)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)`,
        [
          giftId,
          post.id,
          req.user.id,
          recipientId,
          gift.id,
          gift.code,
          gift.name,
          gift.emoji,
          body.quantity,
          money(total),
          money(hostEfy),
          activeRace ? activeRace.id : null,
          activeRace ? side : null,
          agency ? money(agency.commission) : '0',
          'efy',
        ],
      );

      let firstGiftBonus = 0;
      let balance = sent.balance;
      if (isFirstGift) {
        const bonus = await creditWallet(client, {
          userId: req.user.id,
          amount: FIRST_GIFT_BONUS_EFY,
          type: 'first_gift_bonus',
          referenceType: 'live',
          referenceId: post.id,
          note: 'First gift bonus',
          meta: { gift: gift.code, quantity: body.quantity },
        });
        firstGiftBonus = FIRST_GIFT_BONUS_EFY;
        balance = bonus.balance;
      }

      const { rows: challengeRows } = await client.query(
        `SELECT * FROM live_challenges
         WHERE post_id = $1::uuid AND status = 'active' AND ends_at > now()
         ORDER BY started_at DESC LIMIT 1 FOR UPDATE`,
        [post.id],
      );
      let challenge = challengeRows[0] || null;
      let completedNow = false;
      if (challenge) {
        const progress = await challengeProgress(client, post.id, challenge);
        if (progress >= Number(challenge.goal_efy)) {
          await client.query(
            "UPDATE live_challenges SET status = 'completed', completed_at = now() WHERE id = $1",
            [challenge.id],
          );
          challenge = { ...challenge, status: 'completed', completed_at: new Date().toISOString() };
          completedNow = true;
        }
      }

      return {
        ok: true,
        balance,
        firstGiftBonus,
        recipientId,
        raceId: activeRace ? activeRace.id : null,
        gift: {
          id: giftId,
          giftCode: gift.code,
          giftName: gift.name,
          emoji: gift.emoji,
          animation: gift.animation || 'sparkle',
          quantity: body.quantity,
          priceEfy: Number(total),
          currency: 'efy',
          sender: {
            id: req.user.id,
            username: req.user.username,
            displayName: req.user.display_name,
            avatarUrl: req.user.avatar_url,
            avatarColor: req.user.avatar_color,
          },
        },
        challengeCompleted: completedNow,
        challenge: challenge
          ? {
              id: challenge.id,
              title: challenge.title,
              goalEfy: Number(challenge.goal_efy),
              status: challenge.status,
            }
          : null,
      };
    });

    if (outcome.error) throw outcome.error;
    invalidateLiveState(req.params.id);
    if (outcome.recipientId && outcome.recipientId !== req.user.id) {
      const { gift } = outcome;
      queuePush(outcome.recipientId, {
        type: 'live_gift',
        title: `${gift.emoji || '🎁'} ${gift.giftName} × ${gift.quantity}`.trim(),
        body: `@${req.user.username} sent a gift in your live`,
        url: `/live/${req.params.id}`,
      });
    }
    broadcastRoomEvent(req.params.id, { type: 'gift', gift: outcome.gift });
    let race = null;
    if (outcome.raceId) {
      race = await buildRaceView(req.params.id);
      broadcastRoomEvent(req.params.id, { type: 'race', race });
    }
    res.json({ ...outcome, race });
  }),
);

router.get(
  '/live/:id/messages',
  requireVerified,
  h(async (req, res) => {
    if (!isUuid(req.params.id)) throw new ApiError(404, 'LIVE_NOT_FOUND', 'This live room does not exist.');
    const before = req.query.before && !Number.isNaN(Date.parse(req.query.before))
      ? new Date(req.query.before).toISOString()
      : null;
    const params = [req.params.id];
    let where = 'm.post_id = $1::uuid';
    if (before) {
      params.push(before);
      where += ` AND m.created_at < $${params.length}`;
    }
    const { rows } = await query(
      `${MESSAGE_SELECT} WHERE ${where} ORDER BY m.created_at DESC LIMIT 30`,
      params,
    );
    const hasMore = rows.length >= 30;
    res.json({ messages: rows.reverse().map(messageEvent), hasMore });
  }),
);

router.post(
  '/live/:id/message',
  requireVerified,
  h(async (req, res) => {
    if (!isUuid(req.params.id)) throw new ApiError(404, 'LIVE_NOT_FOUND', 'This live room does not exist.');
    const body = z.object({ body: z.string().trim().min(1).max(300) }).parse(req.body);
    const { rows: postRows } = await query(
      "SELECT id, live_ended_at FROM posts WHERE id = $1::uuid AND type = 'live'",
      [req.params.id],
    );
    const post = postRows[0];
    if (!post) throw new ApiError(404, 'LIVE_NOT_FOUND', 'This live room does not exist.');
    if (post.live_ended_at) throw new ApiError(409, 'LIVE_ENDED', 'This live has ended.');
    const id = uuid();
    await query(
      'INSERT INTO live_messages (id, post_id, user_id, body) VALUES ($1,$2,$3,$4)',
      [id, post.id, req.user.id, body.body],
    );
    invalidateLiveState(post.id);
    const { rows } = await query(`${MESSAGE_SELECT} WHERE m.id = $1`, [id]);
    const message = messageEvent(rows[0]);
    broadcastRoomEvent(post.id, { type: 'message', message });
    res.status(201).json({ message });
  }),
);

router.post(
  '/live/:id/superchat',
  requireVerified,
  h(async (req, res) => {
    if (!isUuid(req.params.id)) throw new ApiError(404, 'LIVE_NOT_FOUND', 'This live room does not exist.');
    const body = z
      .object({
        body: z.string().trim().min(1).max(200),
        amount: z.coerce.number().min(5).max(5000),
      })
      .parse(req.body);

    const outcome = await withTx(async (client) => {
      const { rows } = await client.query(
        "SELECT * FROM posts WHERE id = $1::uuid AND type = 'live' FOR UPDATE",
        [req.params.id],
      );
      const post = rows[0];
      if (!post) return { error: new ApiError(404, 'LIVE_NOT_FOUND', 'This live room does not exist.') };
      if (post.live_ended_at) return { error: new ApiError(409, 'LIVE_ENDED', 'This live has ended.') };
      if (post.user_id === req.user.id) {
        return { error: new ApiError(400, 'CANNOT_SUPER_SELF', 'You cannot send a Super Chat to your own live.') };
      }

      const amount = roundMoney(dec(body.amount));
      const settings = await getPlatformSettings(client);
      const feePercent = dec(settings.platform_fee_percent ?? 0);
      const fee = roundMoney(amount.times(feePercent).div(100));
      const hostEfy = roundMoney(amount.minus(fee));

      const sent = await debitWallet(client, {
        userId: req.user.id,
        amount,
        type: 'super_chat_sent',
        counterpartyId: post.user_id,
        referenceType: 'live',
        referenceId: post.id,
        note: `Super Chat ${money(amount)} EFY in a live`,
        meta: { kind: 'super_chat', hostEfy: money(hostEfy) },
      });
      const id = uuid();
      const agency = await computeAgencyCommission(client, { hostId: post.user_id, hostEfy });
      const hostNet = agency ? agency.hostNet : hostEfy;
      if (hostNet.gt(0)) {
        await creditWallet(client, {
          userId: post.user_id,
          amount: hostNet,
          fee,
          type: 'super_chat_received',
          counterpartyId: req.user.id,
          counterpartyLabel: `@${req.user.username}`,
          referenceType: 'live',
          referenceId: post.id,
          note: `Super Chat from @${req.user.username}`,
          meta: {
            kind: 'super_chat',
            sender: req.user.username,
            agencyCommission: agency ? money(agency.commission) : undefined,
            agencyRate: agency ? agency.rate : undefined,
          },
        });
      }
      if (agency) {
        await creditWallet(client, {
          userId: agency.ownerId,
          amount: agency.commission,
          type: 'agency_commission',
          counterpartyId: post.user_id,
          counterpartyLabel: `@${agency.hostUsername}`,
          referenceType: 'live',
          referenceId: post.id,
          note: `Agency commission ${agency.rate}% — Super Chat from @${agency.hostUsername}`,
          meta: { source: 'super_chat', hostEfy: money(hostEfy), rate: agency.rate },
        });
        await recordAgencyCommission(client, {
          agencyId: agency.agencyId,
          ownerId: agency.ownerId,
          hostId: post.user_id,
          sourceType: 'super_chat',
          sourceId: id,
          postId: post.id,
          hostEfy,
          rate: agency.rate,
          amount: agency.commission,
        });
      }

      await client.query(
        `INSERT INTO live_messages (id, post_id, user_id, body, kind, amount_efy)
         VALUES ($1,$2,$3,$4,'super',$5)`,
        [id, post.id, req.user.id, body.body, money(amount)],
      );
      const { rows: msgRows } = await client.query(`${MESSAGE_SELECT} WHERE m.id = $1`, [id]);
      return { message: messageEvent(msgRows[0]), balance: sent.balance, hostId: post.user_id, amount: money(amount) };
    });

    if (outcome.error) throw outcome.error;
    invalidateLiveState(req.params.id);
    broadcastRoomEvent(req.params.id, { type: 'message', message: outcome.message });
    if (outcome.hostId && outcome.hostId !== req.user.id) {
      queuePush(outcome.hostId, {
        type: 'super_chat',
        title: `Super Chat · @${req.user.username}`,
        body: `${body.body} (${outcome.amount} EFY)`,
        url: `/live/${req.params.id}`,
      });
    }
    res.status(201).json({ message: outcome.message, balance: outcome.balance });
  }),
);

router.post(
  '/live/:id/challenge',
  requireVerified,
  h(async (req, res) => {
    if (!isUuid(req.params.id)) throw new ApiError(404, 'LIVE_NOT_FOUND', 'This live room does not exist.');
    const body = z
      .object({
        title: z.string().trim().min(2).max(60),
        goalEfy: z.coerce.number().min(1).max(1000000),
        minutes: z.coerce.number().int().min(1).max(120),
      })
      .parse(req.body);

    const outcome = await withTx(async (client) => {
      const { rows } = await client.query(
        "SELECT * FROM posts WHERE id = $1::uuid AND type = 'live' FOR UPDATE",
        [req.params.id],
      );
      const post = rows[0];
      if (!post) return { error: new ApiError(404, 'LIVE_NOT_FOUND', 'This live room does not exist.') };
      if (post.user_id !== req.user.id) {
        return { error: new ApiError(403, 'HOST_ONLY', 'Only the host can start a challenge.') };
      }
      if (post.live_ended_at) return { error: new ApiError(409, 'LIVE_ENDED', 'This live has ended.') };

      await client.query(
        "UPDATE live_challenges SET status = 'ended' WHERE post_id = $1::uuid AND status = 'active'",
        [post.id],
      );
      const id = uuid();
      const { rows: created } = await client.query(
        `INSERT INTO live_challenges
          (id, post_id, title, goal_efy, duration_minutes, status, created_by, started_at, ends_at)
         VALUES ($1,$2,$3,$4,$5,'active',$6, now(), now() + make_interval(mins => $5::int))
         RETURNING *`,
        [id, post.id, body.title, money(body.goalEfy), body.minutes, req.user.id],
      );
      return { challenge: created[0] };
    });

    if (outcome.error) throw outcome.error;
    invalidateLiveState(req.params.id);
    const challenge = outcome.challenge;
    const view = {
      id: challenge.id,
      title: challenge.title,
      goalEfy: Number(challenge.goal_efy),
      progressEfy: 0,
      durationMinutes: challenge.duration_minutes,
      status: challenge.status,
      startedAt: challenge.started_at,
      endsAt: challenge.ends_at,
    };
    broadcastRoomEvent(req.params.id, { type: 'challenge', challenge: view });
    res.json({ challenge: view });
  }),
);

router.delete(
  '/live/:id/challenge',
  requireVerified,
  h(async (req, res) => {
    if (!isUuid(req.params.id)) throw new ApiError(404, 'LIVE_NOT_FOUND', 'This live room does not exist.');
    const { rows } = await query('SELECT user_id FROM posts WHERE id = $1::uuid AND type = \'live\'', [
      req.params.id,
    ]);
    if (!rows[0]) throw new ApiError(404, 'LIVE_NOT_FOUND', 'This live room does not exist.');
    if (rows[0].user_id !== req.user.id) throw new ApiError(403, 'HOST_ONLY', 'Only the host can end the challenge.');
    await query(
      "UPDATE live_challenges SET status = 'ended' WHERE post_id = $1::uuid AND status = 'active'",
      [req.params.id],
    );
    invalidateLiveState(req.params.id);
    broadcastRoomEvent(req.params.id, { type: 'challenge', challenge: null });
    res.json({ ok: true });
  }),
);

router.post(
  '/live/:id/race',
  requireVerified,
  h(async (req, res) => {
    if (!isUuid(req.params.id)) throw new ApiError(404, 'LIVE_NOT_FOUND', 'This live room does not exist.');
    const body = z
      .object({
        durationSeconds: z.coerce.number().int().min(20).max(3600).default(180),
        opponentId: z.string().uuid().optional(),
      })
      .parse(req.body || {});
    const post = await loadLive(req.params.id);
    if (post.user_id !== req.user.id) {
      throw new ApiError(403, 'HOST_ONLY', 'Only the host can start a gift race.');
    }
    if (post.live_ended_at) throw new ApiError(409, 'LIVE_ENDED', 'This live has ended.');
    const { rows: cohostRows } = await query(
      'SELECT user_id FROM live_cohosts WHERE post_id = $1::uuid ORDER BY joined_at ASC',
      [post.id],
    );
    if (!cohostRows.length) {
      throw new ApiError(400, 'RACE_NEEDS_COHOST', 'A co-host must join before starting a gift race.');
    }
    let opponentId = cohostRows[0].user_id;
    if (body.opponentId) {
      if (!cohostRows.some((row) => row.user_id === body.opponentId)) {
        throw new ApiError(400, 'RACE_OPPONENT_NOT_COHOST', 'A race can only run against an active co-host.');
      }
      opponentId = body.opponentId;
    }
    await settleActiveRacesForPost(post.id);
    const { rows } = await query(
      `INSERT INTO live_races (id, post_id, host_id, opponent_id, status, duration_seconds, created_by)
       VALUES ($1, $2::uuid, $3::uuid, $4::uuid, 'pending', $5, $3::uuid) RETURNING *`,
      [uuid(), post.id, post.user_id, opponentId, body.durationSeconds],
    );
    const race = await raceToView(rows[0]);
    invalidateLiveState(post.id);
    broadcastRoomEvent(post.id, { type: 'race', race });
    res.status(201).json({ race });
  }),
);

router.post(
  '/live/:id/race/accept',
  requireVerified,
  h(async (req, res) => {
    if (!isUuid(req.params.id)) throw new ApiError(404, 'LIVE_NOT_FOUND', 'This live room does not exist.');
    const post = await loadLive(req.params.id);
    if (post.live_ended_at) throw new ApiError(409, 'LIVE_ENDED', 'This live has ended.');
    const outcome = await withTx(async (client) => {
      const { rows } = await client.query(
        `SELECT * FROM live_races
         WHERE post_id = $1::uuid AND opponent_id = $2::uuid AND status = 'pending'
         ORDER BY created_at DESC LIMIT 1 FOR UPDATE`,
        [post.id, req.user.id],
      );
      const race = rows[0];
      if (!race) return { error: new ApiError(404, 'RACE_NOT_FOUND', 'No pending race invite.') };
      const { rows: updated } = await client.query(
        `UPDATE live_races
         SET status = 'active', started_at = now(), ends_at = now() + make_interval(secs => duration_seconds)
         WHERE id = $1 RETURNING *`,
        [race.id],
      );
      return { race: updated[0] };
    });
    if (outcome.error) throw outcome.error;
    scheduleRaceSettle(outcome.race);
    const race = await raceToView(outcome.race);
    invalidateLiveState(post.id);
    broadcastRoomEvent(post.id, { type: 'race', race });
    res.json({ race });
  }),
);

router.post(
  '/live/:id/race/decline',
  requireVerified,
  h(async (req, res) => {
    if (!isUuid(req.params.id)) throw new ApiError(404, 'LIVE_NOT_FOUND', 'This live room does not exist.');
    const { rows } = await query(
      `UPDATE live_races SET status = 'cancelled', settled_at = now()
       WHERE post_id = $1::uuid AND opponent_id = $2::uuid AND status = 'pending'
       RETURNING id`,
      [req.params.id, req.user.id],
    );
    if (!rows[0]) throw new ApiError(404, 'RACE_NOT_FOUND', 'No pending race invite.');
    const race = await buildRaceView(req.params.id);
    invalidateLiveState(req.params.id);
    broadcastRoomEvent(req.params.id, { type: 'race', race });
    res.json({ ok: true, race });
  }),
);

router.delete(
  '/live/:id/race',
  requireVerified,
  h(async (req, res) => {
    if (!isUuid(req.params.id)) throw new ApiError(404, 'LIVE_NOT_FOUND', 'This live room does not exist.');
    const post = await loadLive(req.params.id);
    if (post.user_id !== req.user.id) {
      throw new ApiError(403, 'HOST_ONLY', 'Only the host can stop the race.');
    }
    const { rows: active } = await query(
      "SELECT id FROM live_races WHERE post_id = $1::uuid AND status = 'active'",
      [post.id],
    );
    for (const row of active) await settleRace(row.id);
    await query(
      "UPDATE live_races SET status = 'cancelled', settled_at = now() WHERE post_id = $1::uuid AND status = 'pending'",
      [post.id],
    );
    const race = await buildRaceView(post.id);
    invalidateLiveState(post.id);
    broadcastRoomEvent(post.id, { type: 'race', race });
    res.json({ ok: true, race });
  }),
);

router.patch(
  '/live/:id/filter',
  requireVerified,
  h(async (req, res) => {
    if (!isUuid(req.params.id)) throw new ApiError(404, 'LIVE_NOT_FOUND', 'This live room does not exist.');
    const body = z.object({ filter: z.string().trim().regex(LENS_KEY_RE) }).parse(req.body);
    if (!(await isKnownLensKey(body.filter))) {
      throw new ApiError(400, 'UNKNOWN_LENS', 'This lens does not exist.');
    }
    const { rows } = await query(
      `UPDATE posts SET live_filter = $2 WHERE id = $1::uuid AND type = 'live' AND user_id = $3
       RETURNING live_filter`,
      [req.params.id, body.filter, req.user.id],
    );
    if (!rows[0]) throw new ApiError(403, 'HOST_ONLY', 'Only the host can change the live filter.');
    invalidateLiveState(req.params.id);
    res.json({ filter: rows[0].live_filter });
  }),
);

router.post(
  '/live/start',
  requireVerified,
  uploadImage.single('thumbnail'),
  h(async (req, res) => {
    const liveSettings = await getPlatformSettings();
    if (!canGoLive(req.user, liveSettings)) {
      if (accessMode(liveSettings.live_access_mode) === 'stop') {
        throw new ApiError(403, 'LIVE_PAUSED', 'Live is temporarily paused by the Earnify admin team.');
      }
      throw new ApiError(403, 'LIVE_REQUIRES_VERIFICATION', 'Go Live is only available to verified (monetized) creators.');
    }
    const caption = String(req.body?.caption || '').trim().slice(0, 300) || 'Live now on Earnify 🔴';
    const aspect = ['9:16', '1:1', '16:9'].includes(req.body?.aspect) ? req.body.aspect : '9:16';
    const { rows: previous } = await query(
      "SELECT id FROM posts WHERE user_id = $1 AND type = 'live' AND status = 'published' AND live_ended_at IS NULL",
      [req.user.id],
    );
    for (const old of previous) {
      await settleActiveRacesForPost(old.id);
      endLiveRoom(old.id);
      invalidateLiveState(old.id);
    }
    await query(
      "UPDATE posts SET live_ended_at = now() WHERE user_id = $1 AND type = 'live' AND live_ended_at IS NULL",
      [req.user.id],
    );
    const postId = uuid();
    const thumbnailUrl = req.file ? `/uploads/${req.file.filename}` : null;
    await query(
      `INSERT INTO posts
        (id, user_id, type, media_kind, caption, video_url, thumbnail_url, duration_seconds, live_aspect)
       VALUES ($1, $2, 'live', 'video', $3, NULL, $4, 0, $5)`,
      [postId, req.user.id, caption, thumbnailUrl, aspect],
    );
    await query('UPDATE users SET xp = xp + 10 WHERE id = $1', [req.user.id]);
    try {
      await syncUserLevel(null, req.user.id);
    } catch (error) {
      console.warn('[levels] live start:', error.message);
    }
    const post = await loadLive(postId);
    try {
      const { rows: followerRows } = await query(
        'SELECT follower_id FROM follows WHERE following_id = $1::uuid',
        [req.user.id],
      );
      const followerIds = followerRows.map((row) => row.follower_id);
      if (followerIds.length) {
        queuePush(followerIds, {
          type: 'live_start',
          title: `🔴 ${req.user.display_name || req.user.username} is live`,
          body: caption || 'Join the live now!',
          url: `/live/${postId}`,
        });
      }
    } catch (error) {
      console.warn('[push] live start:', error.message);
    }
    liveLog('live-start', { postId, userId: req.user.id, username: req.user.username, aspect, hasThumb: Boolean(req.file) });
    res.status(201).json({ post: mapPost(post) });
  }),
);

router.post(
  '/live/:id/client-error',
  requireVerified,
  h(async (req, res) => {
    if (!isUuid(req.params.id)) throw new ApiError(404, 'LIVE_NOT_FOUND', 'This live room does not exist.');
    const body = z
      .object({
        stage: z.string().trim().min(1).max(80),
        message: z.string().max(600).optional().default(''),
        detail: z.any().optional(),
      })
      .parse(req.body || {});
    let detail = body.detail;
    try { detail = JSON.parse(JSON.stringify(detail ?? null).slice(0, 1500)); } catch { detail = null; }
    liveLog('client-error', {
      postId: req.params.id,
      userId: req.user.id,
      username: req.user.username,
      stage: body.stage,
      message: body.message,
      detail,
    });
    res.json({ ok: true });
  }),
);

function readRawBody(req, limit) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    let done = false;
    const fail = (status, code, message) => {
      if (done) return;
      done = true;
      reject(new ApiError(status, code, message));
    };
    req.on('data', (chunk) => {
      if (done) return;
      size += chunk.length;
      if (size > limit) {
        fail(413, 'LIVE_CHUNK_TOO_LARGE', 'Stream chunk too large.');
        req.resume();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (done) return;
      done = true;
      resolve(Buffer.concat(chunks));
    });
    req.on('error', () => fail(400, 'LIVE_CHUNK_ABORTED', 'Stream chunk upload failed.'));
    req.on('aborted', () => fail(400, 'LIVE_CHUNK_ABORTED', 'Stream chunk upload aborted.'));
  });
}

router.post(
  '/live/:id/stream-chunk',
  requireVerified,
  h(async (req, res) => {
    if (!isUuid(req.params.id)) throw new ApiError(404, 'LIVE_NOT_FOUND', 'This live room does not exist.');
    try { req.socket?.setNoDelay?.(true); } catch { /* ignore */ }
    const post = await loadHostPostInfo(req.params.id);
    if (!post) throw new ApiError(404, 'LIVE_NOT_FOUND', 'This live room does not exist.');
    if (post.user_id !== req.user.id) throw new ApiError(403, 'HOST_ONLY', 'Only the host can stream this live.');
    if (post.live_ended_at) throw new ApiError(410, 'LIVE_ENDED', 'This live has ended.');
    const restart = String(req.headers['x-stream-restart'] || '') === '1';
    const buffer = await readRawBody(req, 4 * 1024 * 1024);
    ingestHostHttpChunk(post.id, buffer, { restart, userId: req.user.id });
    res.status(204).end();
  }),
);

router.get('/live/:id/stream', requireVerified, async (req, res) => {
  let cleanup = null;
  try {
    try { req.socket?.setNoDelay?.(true); } catch { /* ignore */ }
    if (!isUuid(req.params.id)) {
      res.status(404).json({ error: { code: 'LIVE_NOT_FOUND', message: 'This live room does not exist.' } });
      return;
    }
    const { rows } = await query(
      "SELECT id, status, live_ended_at FROM posts WHERE id = $1::uuid AND type = 'live'",
      [req.params.id],
    );
    const post = rows[0];
    if (!post) {
      res.status(404).json({ error: { code: 'LIVE_NOT_FOUND', message: 'This live room does not exist.' } });
      return;
    }
    if (post.status !== 'published' || post.live_ended_at) {
      res.status(410).json({ error: { code: 'LIVE_ENDED', message: 'This live has ended.' } });
      return;
    }
    res.status(200);
    res.setHeader('Content-Type', 'video/webm');
    res.setHeader('Cache-Control', 'no-cache, no-store, no-transform');
    res.setHeader('X-Accel-Buffering', 'no');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders?.();
    cleanup = attachHttpViewer(post.id, res, { userId: req.user.id });
    res.on('close', () => { try { cleanup?.(); } catch { /* ignore */ } });
    res.on('error', () => { try { cleanup?.(); } catch { /* ignore */ } });
  } catch {
    try { cleanup?.(); } catch { /* ignore */ }
    if (!res.headersSent) {
      res.status(500).json({ error: { code: 'STREAM_FAILED', message: 'Could not start stream.' } });
    } else {
      try { res.end(); } catch { /* ignore */ }
    }
  }
});

router.post(
  '/live/:id/end',
  requireVerified,
  h(async (req, res) => {
    if (!isUuid(req.params.id)) throw new ApiError(404, 'LIVE_NOT_FOUND', 'This live room does not exist.');
    const { rows } = await query(
      `UPDATE posts SET live_ended_at = now() WHERE id = $1::uuid AND type = 'live' AND user_id = $2
       RETURNING id`,
      [req.params.id, req.user.id],
    );
    if (!rows[0]) throw new ApiError(403, 'HOST_ONLY', 'Only the host can end this live.');
    await query(
      "UPDATE live_challenges SET status = 'ended' WHERE post_id = $1::uuid AND status = 'active'",
      [req.params.id],
    );
    await settleActiveRacesForPost(req.params.id);
    endLiveRoom(req.params.id);
    invalidateLiveState(req.params.id);
    liveLog('live-end', { postId: req.params.id, userId: req.user.id });
    res.json({ ok: true });
  }),
);

function userSummary(row, prefix = '') {
  return {
    id: row[`${prefix}id`],
    username: row[`${prefix}username`],
    displayName: row[`${prefix}display_name`],
    avatarUrl: row[`${prefix}avatar_url`],
    avatarColor: row[`${prefix}avatar_color`],
  };
}

/* ---------- Gift Race (1v1 host vs cohost) ---------- */

const raceTimers = new Map();

function sideUserFrom(row) {
  if (!row) return null;
  return {
    id: row.id,
    username: row.username,
    displayName: row.display_name,
    avatarUrl: row.avatar_url,
    avatarColor: row.avatar_color,
  };
}

async function raceScores(runner, raceId) {
  const { rows } = await runner.query(
    `SELECT race_side, COALESCE(SUM(price_efy), 0) AS gross, COALESCE(SUM(host_efy), 0) AS net,
            COUNT(*)::int AS c
     FROM live_gifts WHERE race_id = $1::uuid AND COALESCE(currency, 'efy') = 'efy' GROUP BY race_side`,
    [raceId],
  );
  const out = { host: { gross: 0, net: 0, count: 0 }, opponent: { gross: 0, net: 0, count: 0 } };
  for (const row of rows) {
    const side = row.race_side === 'opponent' ? 'opponent' : 'host';
    out[side] = { gross: Number(row.gross), net: Number(row.net), count: Number(row.c) };
  }
  return out;
}

async function latestRace(postId) {
  const { rows } = await query(
    'SELECT * FROM live_races WHERE post_id = $1::uuid ORDER BY created_at DESC LIMIT 1',
    [postId],
  );
  return rows[0] || null;
}

async function settleRace(raceId) {
  return withTx(async (client) => {
    const { rows } = await client.query('SELECT * FROM live_races WHERE id = $1::uuid FOR UPDATE', [raceId]);
    const race = rows[0];
    if (!race || race.status !== 'active') return { changed: false, race: null };
    const scores = await raceScores(client, race.id);
    const hostGross = roundMoney(dec(scores.host.gross));
    const oppGross = roundMoney(dec(scores.opponent.gross));
    const { rows: userRows } = await client.query(
      'SELECT id, username, display_name FROM users WHERE id = ANY($1::uuid[])',
      [[race.host_id, race.opponent_id]],
    );
    const byId = new Map(userRows.map((u) => [u.id, u]));
    let result = 'tie';
    let winnerId = null;
    let loserId = null;
    let winnerGross = dec(0);
    let loserGross = dec(0);
    let requested = dec(0);
    if (hostGross.gt(oppGross)) {
      result = 'host';
      winnerId = race.host_id;
      loserId = race.opponent_id;
      winnerGross = hostGross;
      loserGross = oppGross;
      requested = roundMoney(oppGross.times(0.5));
    } else if (oppGross.gt(hostGross)) {
      result = 'opponent';
      winnerId = race.opponent_id;
      loserId = race.host_id;
      winnerGross = oppGross;
      loserGross = hostGross;
      requested = roundMoney(hostGross.times(0.5));
    }
    let paid = dec(0);
    if (winnerId && loserId && requested.gt(0)) {
      const { rows: walletRows } = await client.query(
        'SELECT balance FROM wallets WHERE user_id = $1 FOR UPDATE',
        [loserId],
      );
      const available = dec(walletRows[0]?.balance ?? 0);
      paid = roundMoney(requested.gt(available) ? available : requested);
      if (paid.gt(0)) {
        const winnerName = byId.get(winnerId)?.username || 'winner';
        const loserName = byId.get(loserId)?.username || 'loser';
        await debitWallet(client, {
          userId: loserId,
          amount: paid,
          type: 'race_loss',
          counterpartyId: winnerId,
          counterpartyLabel: `@${winnerName}`,
          referenceType: 'live_race',
          referenceId: race.id,
          note: `Gift race loss — 50% of ${money(loserGross)} EFY sent to @${winnerName}`,
          meta: { raceId: race.id, side: result === 'host' ? 'opponent' : 'host' },
        });
        await creditWallet(client, {
          userId: winnerId,
          amount: paid,
          type: 'race_win',
          counterpartyId: loserId,
          counterpartyLabel: `@${loserName}`,
          referenceType: 'live_race',
          referenceId: race.id,
          note: `Gift race win — prize from @${loserName}`,
          meta: { raceId: race.id, side: result },
        });
      }
    }
    const { rows: updated } = await client.query(
      `UPDATE live_races
       SET status = 'completed', settled_at = now(), winner_id = $2, loser_id = $3,
           winner_total_efy = $4, loser_total_efy = $5, transfer_efy = $6, result = $7
       WHERE id = $1 RETURNING *`,
      [race.id, winnerId, loserId, money(winnerGross), money(loserGross), money(paid), result],
    );
    return { changed: true, race: updated[0] };
  });
}

async function raceToView(race) {
  if (!race) return null;
  const scores = await raceScores({ query }, race.id);
  const { rows: userRows } = await query(
    'SELECT id, username, display_name, avatar_url, avatar_color FROM users WHERE id = ANY($1::uuid[])',
    [[race.host_id, race.opponent_id]],
  );
  const byId = new Map(userRows.map((u) => [u.id, u]));
  const hostUser = sideUserFrom(byId.get(race.host_id));
  const oppUser = sideUserFrom(byId.get(race.opponent_id));
  const winnerSide = race.result === 'host' || race.result === 'opponent' ? race.result : null;
  return {
    id: race.id,
    status: race.status,
    durationSeconds: race.duration_seconds,
    createdAt: race.created_at,
    startedAt: race.started_at,
    endsAt: race.ends_at,
    settledAt: race.settled_at,
    host: { user: hostUser, score: scores.host.gross, net: scores.host.net, gifts: scores.host.count },
    opponent: { user: oppUser, score: scores.opponent.gross, net: scores.opponent.net, gifts: scores.opponent.count },
    result: race.result || null,
    winnerSide,
    winner: race.winner_id ? sideUserFrom(byId.get(race.winner_id)) : null,
    loser: race.loser_id ? sideUserFrom(byId.get(race.loser_id)) : null,
    winnerTotalEfy: Number(race.winner_total_efy || 0),
    loserTotalEfy: Number(race.loser_total_efy || 0),
    transferEfy: Number(race.transfer_efy || 0),
  };
}

async function buildRaceView(postId) {
  let race = await latestRace(postId);
  if (!race) return null;
  if (race.status === 'active' && new Date(race.ends_at).getTime() <= Date.now()) {
    await settleRace(race.id);
    race = await latestRace(postId);
  }
  return raceToView(race);
}

async function broadcastRace(postId) {
  try {
    const race = await buildRaceView(postId);
    broadcastRoomEvent(postId, { type: 'race', race });
  } catch { /* live room may be gone */ }
}

function scheduleRaceSettle(race) {
  const existing = raceTimers.get(race.id);
  if (existing) clearTimeout(existing);
  const delay = Math.max(0, new Date(race.ends_at).getTime() - Date.now()) + 150;
  const timer = setTimeout(async () => {
    raceTimers.delete(race.id);
    try {
      const outcome = await settleRace(race.id);
      if (outcome.changed) await broadcastRace(race.post_id);
    } catch (err) {
      console.error('[race] settle failed', err?.message || err);
    }
  }, Math.min(delay, 3600 * 1000));
  if (typeof timer.unref === 'function') timer.unref();
  raceTimers.set(race.id, timer);
}

async function settleExpiredRaces(postId) {
  const { rows } = await query(
    `SELECT id FROM live_races
     WHERE post_id = $1::uuid AND status = 'active' AND ends_at <= now()`,
    [postId],
  );
  for (const row of rows) {
    const outcome = await settleRace(row.id);
    if (outcome.changed) await broadcastRace(postId);
  }
}

async function settleActiveRacesForPost(postId) {
  const { rows } = await query(
    "SELECT id FROM live_races WHERE post_id = $1::uuid AND status = 'active'",
    [postId],
  );
  for (const row of rows) {
    const outcome = await settleRace(row.id);
    if (outcome.changed) await broadcastRace(postId);
  }
  await query(
    "UPDATE live_races SET status = 'cancelled', settled_at = now() WHERE post_id = $1::uuid AND status = 'pending'",
    [postId],
  );
}

async function handleOpponentLeft(postId, userId) {
  const { rows } = await query(
    "SELECT id FROM live_races WHERE post_id = $1::uuid AND opponent_id = $2::uuid AND status = 'active'",
    [postId, userId],
  );
  for (const row of rows) {
    const outcome = await settleRace(row.id);
    if (outcome.changed) await broadcastRace(postId);
  }
  await query(
    `UPDATE live_races SET status = 'cancelled', settled_at = now()
     WHERE post_id = $1::uuid AND opponent_id = $2::uuid AND status = 'pending'`,
    [postId, userId],
  );
  await broadcastRace(postId);
}

const raceSweeper = setInterval(async () => {
  try {
    const { rows } = await query(
      "SELECT id, post_id FROM live_races WHERE status = 'active' AND ends_at <= now() LIMIT 10",
    );
    for (const row of rows) {
      const outcome = await settleRace(row.id);
      if (outcome.changed) await broadcastRace(row.post_id);
    }
  } catch { /* db closing */ }
}, 4000);
if (typeof raceSweeper.unref === 'function') raceSweeper.unref();

router.get(
  '/live/invites/mine',
  requireVerified,
  h(async (req, res) => {
    const { rows } = await query(
      `SELECT i.id, i.post_id, i.created_at, p.caption,
              u.id AS host_id, u.username AS host_username, u.display_name AS host_display_name,
              u.avatar_url AS host_avatar_url, u.avatar_color AS host_avatar_color
       FROM live_invites i
       JOIN posts p ON p.id = i.post_id
       JOIN users u ON u.id = i.host_id
       WHERE i.invitee_id = $1::uuid AND i.status = 'pending'
         AND p.status = 'published' AND p.live_ended_at IS NULL
       ORDER BY i.created_at DESC LIMIT 5`,
      [req.user.id],
    );
    res.json({
      items: rows.map((row) => ({
        id: row.id,
        postId: row.post_id,
        caption: row.caption,
        createdAt: row.created_at,
        host: userSummary(row, 'host_'),
      })),
    });
  }),
);

router.get(
  '/live/:id/invites',
  requireVerified,
  h(async (req, res) => {
    if (!isUuid(req.params.id)) throw new ApiError(404, 'LIVE_NOT_FOUND', 'This live room does not exist.');
    const post = await loadLive(req.params.id);
    if (post.user_id !== req.user.id) throw new ApiError(403, 'HOST_ONLY', 'Only the host can manage collabs.');
    const [inviteRows, cohostRows] = await Promise.all([
      query(
        `SELECT i.id, i.status, i.created_at, u.id, u.username, u.display_name, u.avatar_url, u.avatar_color
         FROM live_invites i JOIN users u ON u.id = i.invitee_id
         WHERE i.post_id = $1::uuid AND i.status IN ('pending', 'accepted')
         ORDER BY i.created_at DESC`,
        [post.id],
      ),
      query(
        `SELECT c.user_id, c.video_url, u.username, u.display_name, u.avatar_url, u.avatar_color
         FROM live_cohosts c JOIN users u ON u.id = c.user_id
         WHERE c.post_id = $1::uuid ORDER BY c.joined_at ASC`,
        [post.id],
      ),
    ]);
    res.json({
      invites: inviteRows.rows.map((row) => ({
        id: row.id,
        status: row.status,
        createdAt: row.created_at,
        user: userSummary(row),
      })),
      cohosts: cohostRows.rows.map((row) => ({
        user: {
          id: row.user_id,
          username: row.username,
          displayName: row.display_name,
          avatarUrl: row.avatar_url,
          avatarColor: row.avatar_color,
        },
        videoUrl: row.video_url || null,
      })),
    });
  }),
);

router.post(
  '/live/:id/invite',
  requireVerified,
  h(async (req, res) => {
    if (!isUuid(req.params.id)) throw new ApiError(404, 'LIVE_NOT_FOUND', 'This live room does not exist.');
    const body = z.object({ userId: z.string().uuid() }).parse(req.body || {});
    const post = await loadLive(req.params.id);
    if (post.user_id !== req.user.id) throw new ApiError(403, 'HOST_ONLY', 'Only the host can invite co-hosts.');
    if (post.live_ended_at) throw new ApiError(409, 'LIVE_ENDED', 'This live has ended.');
    if (body.userId === req.user.id) throw new ApiError(400, 'CANNOT_INVITE_SELF', 'You cannot invite yourself.');
    const { rows: userRows } = await query(
      `SELECT id, username, display_name, avatar_url, avatar_color, monetization_verified, role, status
       FROM users WHERE id = $1::uuid`,
      [body.userId],
    );
    const invitee = userRows[0];
    if (!invitee || invitee.status !== 'active') {
      throw new ApiError(404, 'USER_NOT_FOUND', 'This member is not available.');
    }
    const liveSettings = await getPlatformSettings();
    if (!canGoLive(invitee, liveSettings)) {
      if (accessMode(liveSettings.live_access_mode) === 'stop') {
        throw new ApiError(400, 'LIVE_PAUSED', 'Live is temporarily paused by the Earnify admin team.');
      }
      throw new ApiError(400, 'INVITEE_NOT_VERIFIED', 'Collab invites can only be sent to verified creators.');
    }
    const { rows: cohost } = await query(
      'SELECT 1 FROM live_cohosts WHERE post_id = $1::uuid AND user_id = $2::uuid',
      [post.id, invitee.id],
    );
    if (cohost[0]) throw new ApiError(409, 'ALREADY_COHOST', 'This member is already a co-host.');
    const { rows } = await query(
      `INSERT INTO live_invites (id, post_id, host_id, invitee_id, status, created_at)
       VALUES ($1, $2::uuid, $3::uuid, $4::uuid, 'pending', now())
       ON CONFLICT (post_id, invitee_id) DO UPDATE
         SET status = 'pending', created_at = now(), responded_at = NULL
       RETURNING *`,
      [uuid(), post.id, req.user.id, invitee.id],
    );
    res.status(201).json({
      invite: {
        id: rows[0].id,
        status: rows[0].status,
        createdAt: rows[0].created_at,
        user: userSummary(invitee),
      },
    });
  }),
);

router.post(
  '/live/:id/invite/respond',
  requireVerified,
  h(async (req, res) => {
    if (!isUuid(req.params.id)) throw new ApiError(404, 'LIVE_NOT_FOUND', 'This live room does not exist.');
    const body = z.object({ action: z.enum(['accept', 'decline']) }).parse(req.body || {});
    const { rows } = await query(
      `SELECT i.*, p.live_ended_at, p.status AS post_status, p.live_aspect
       FROM live_invites i JOIN posts p ON p.id = i.post_id
       WHERE i.post_id = $1::uuid AND i.invitee_id = $2::uuid AND i.status = 'pending'
       ORDER BY i.created_at DESC LIMIT 1`,
      [req.params.id, req.user.id],
    );
    const invite = rows[0];
    if (!invite) throw new ApiError(404, 'INVITE_NOT_FOUND', 'This invite is no longer available.');
    if (invite.live_ended_at || invite.post_status !== 'published') {
      await query("UPDATE live_invites SET status = 'cancelled' WHERE id = $1", [invite.id]);
      throw new ApiError(409, 'LIVE_ENDED', 'The host\'s live has already ended.');
    }
    if (body.action === 'decline') {
      await query(
        "UPDATE live_invites SET status = 'declined', responded_at = now() WHERE id = $1",
        [invite.id],
      );
      return res.json({ ok: true, action: 'declined' });
    }
    const liveSettings = await getPlatformSettings();
    if (!canGoLive(req.user, liveSettings)) {
      if (accessMode(liveSettings.live_access_mode) === 'stop') {
        throw new ApiError(403, 'LIVE_PAUSED', 'Live is temporarily paused by the Earnify admin team.');
      }
      throw new ApiError(403, 'INVITE_REQUIRES_VERIFICATION', 'Joining a live is only available to verified (monetized) creators.');
    }
    await query(
      "UPDATE live_invites SET status = 'accepted', responded_at = now() WHERE id = $1",
      [invite.id],
    );
    await query(
      `INSERT INTO live_cohosts (post_id, user_id) VALUES ($1::uuid, $2::uuid)
       ON CONFLICT (post_id, user_id) DO NOTHING`,
      [invite.post_id, req.user.id],
    );
    invalidateLiveState(invite.post_id);
    res.json({ ok: true, action: 'accepted', postId: invite.post_id, aspect: invite.live_aspect || '9:16' });
  }),
);

router.delete(
  '/live/:id/invite/:userId',
  requireVerified,
  h(async (req, res) => {
    if (!isUuid(req.params.id)) throw new ApiError(404, 'LIVE_NOT_FOUND', 'This live room does not exist.');
    if (!isUuid(req.params.userId)) throw new ApiError(400, 'INVALID_USER', 'Invalid member.');
    const post = await loadLive(req.params.id);
    if (post.user_id !== req.user.id) throw new ApiError(403, 'HOST_ONLY', 'Only the host can manage collabs.');
    await query(
      `UPDATE live_invites SET status = 'cancelled'
       WHERE post_id = $1::uuid AND invitee_id = $2::uuid AND status = 'pending'`,
      [post.id, req.params.userId],
    );
    res.json({ ok: true });
  }),
);

router.post(
  '/live/:id/cohost/clip',
  requireVerified,
  upload.single('video'),
  h(async (req, res) => {
    if (!isUuid(req.params.id)) throw new ApiError(404, 'LIVE_NOT_FOUND', 'This live room does not exist.');
    if (!req.file) throw new ApiError(400, 'VIDEO_REQUIRED', 'Record a camera clip and upload it.');
    const post = await loadLive(req.params.id);
    if (post.live_ended_at) throw new ApiError(409, 'LIVE_ENDED', 'This live has ended.');
    const { rows } = await query(
      'SELECT 1 FROM live_cohosts WHERE post_id = $1::uuid AND user_id = $2::uuid',
      [post.id, req.user.id],
    );
    if (!rows[0]) throw new ApiError(403, 'NOT_COHOST', 'You are not a co-host of this live.');
    const videoUrl = `/uploads/${req.file.filename}`;
    await query(
      'UPDATE live_cohosts SET video_url = $3 WHERE post_id = $1::uuid AND user_id = $2::uuid',
      [post.id, req.user.id, videoUrl],
    );
    res.status(201).json({ videoUrl });
  }),
);

router.delete(
  '/live/:id/cohost',
  requireVerified,
  h(async (req, res) => {
    if (!isUuid(req.params.id)) throw new ApiError(404, 'LIVE_NOT_FOUND', 'This live room does not exist.');
    const { rowCount } = await query(
      'DELETE FROM live_cohosts WHERE post_id = $1::uuid AND user_id = $2::uuid',
      [req.params.id, req.user.id],
    );
    if (!rowCount) throw new ApiError(404, 'NOT_COHOST', 'You are not a co-host of this live.');
    await query(
      `UPDATE live_invites SET status = 'cancelled'
       WHERE post_id = $1::uuid AND invitee_id = $2::uuid AND status = 'accepted'`,
      [req.params.id, req.user.id],
    );
    await handleOpponentLeft(req.params.id, req.user.id);
    kickCohost(req.params.id, req.user.id, 'left');
    invalidateLiveState(req.params.id);
    res.json({ ok: true });
  }),
);

router.delete(
  '/live/:id/cohost/:userId',
  requireVerified,
  h(async (req, res) => {
    if (!isUuid(req.params.id)) throw new ApiError(404, 'LIVE_NOT_FOUND', 'This live room does not exist.');
    if (!isUuid(req.params.userId)) throw new ApiError(400, 'INVALID_USER', 'Invalid member.');
    const post = await loadLive(req.params.id);
    if (post.user_id !== req.user.id) throw new ApiError(403, 'HOST_ONLY', 'Only the host can remove co-hosts.');
    await query(
      'DELETE FROM live_cohosts WHERE post_id = $1::uuid AND user_id = $2::uuid',
      [post.id, req.params.userId],
    );
    await query(
      `UPDATE live_invites SET status = 'cancelled'
       WHERE post_id = $1::uuid AND invitee_id = $2::uuid AND status = 'accepted'`,
      [post.id, req.params.userId],
    );
    await handleOpponentLeft(post.id, req.params.userId);
    kickCohost(post.id, req.params.userId, 'removed');
    invalidateLiveState(post.id);
    res.json({ ok: true });
  }),
);

router.post(
  '/live/:id/like',
  requireVerified,
  h(async (req, res) => {
    if (!isUuid(req.params.id)) throw new ApiError(404, 'LIVE_NOT_FOUND', 'This live room does not exist.');
    const { rows: postRows } = await query(
      "SELECT id, live_ended_at FROM posts WHERE id = $1::uuid AND type = 'live'",
      [req.params.id],
    );
    const post = postRows[0];
    if (!post) throw new ApiError(404, 'LIVE_NOT_FOUND', 'This live room does not exist.');
    if (post.live_ended_at) throw new ApiError(409, 'LIVE_ENDED', 'This live has ended.');
    const { rows } = await query(
      'UPDATE posts SET live_likes = live_likes + 1 WHERE id = $1::uuid RETURNING live_likes',
      [post.id],
    );
    const liveLikes = Number(rows[0].live_likes);
    const cachedEntry = stateCache.get(post.id);
    if (cachedEntry) {
      if (cachedEntry.value) {
        cachedEntry.value.post = { ...cachedEntry.value.post, live_likes: liveLikes };
      } else {
        cachedEntry.promise
          .then((value) => { value.post = { ...value.post, live_likes: liveLikes }; })
          .catch(() => {});
      }
    }
    broadcastLike(post.id, liveLikes);
    res.json({ liveLikes });
  }),
);

router.post(
  '/live/:id/nsfw-report',
  requireVerified,
  h(async (req, res) => {
    if (!isUuid(req.params.id)) throw new ApiError(404, 'LIVE_NOT_FOUND', 'This live room does not exist.');
    const body = z
      .object({
        score: z.coerce.number().min(0).max(1),
        source: z.enum(['host', 'cohost']).optional(),
      })
      .parse(req.body || {});
    const post = await loadLive(req.params.id);
    if (post.live_ended_at) return res.json({ ok: true, recorded: false });
    let allowed = post.user_id === req.user.id;
    if (!allowed) {
      const { rows } = await query(
        'SELECT 1 FROM live_cohosts WHERE post_id = $1::uuid AND user_id = $2::uuid',
        [post.id, req.user.id],
      );
      allowed = Boolean(rows[0]);
    }
    if (!allowed) throw new ApiError(403, 'NOT_BROADCASTER', 'You are not the host or co-host of this live.');
    const settings = await getPlatformSettings();
    if (!settings.adult_detection_enabled || body.score < LIVE_NSFW_BLOCK_SCORE) {
      return res.json({ ok: true, recorded: false });
    }
    await query(
      `INSERT INTO moderation_flags (id, user_id, kind, score, media_kind, file_name)
       VALUES ($1, $2, 'live_nsfw_detected', $3, 'live', $4)`,
      [uuid(), post.user_id, body.score, post.id],
    );
    const { rows: hostRows } = await query('SELECT username FROM users WHERE id = $1', [post.user_id]);
    const hostUsername = hostRows[0]?.username || 'unknown';
    const alert = await createAlert({
      category: 'live_security',
      severity: 'critical',
      title: `Live 18+ detected: @${hostUsername}`,
      detail: JSON.stringify({
        postId: post.id,
        host: hostUsername,
        hostId: post.user_id,
        score: Number(body.score.toFixed(4)),
        source: body.source || (post.user_id === req.user.id ? 'host' : 'cohost'),
        reporter: req.user.username,
      }),
      fingerprint: `live_nsfw:${post.id}`,
      sourceRole: 'live_guard',
      reportedBy: req.user.id,
      referenceType: 'live',
      referenceId: post.id,
      dedupeMs: 90 * 1000,
    });
    res.json({ ok: true, recorded: true, alertSent: Boolean(alert) });
  }),
);

export default router;
