import { Router } from 'express';
import { z } from 'zod';
import { query, withTx } from '../db.js';
import { requireVerified } from '../middleware/auth.js';
import { creditWallet, debitWallet, getPlatformSettings } from '../services/economy.js';
import { viewerAdultVisibility } from '../services/posts.js';
import { queuePush } from '../services/push.js';
import { ApiError, dec, h, money, normalizeUsername, roundMoney, uuid } from '../utils.js';

const router = Router();

export const CHAT_REACTIONS = ['❤️', '😂', '😮', '😢', '👏', '🔥', '🙏', '💯'];

function amountFrom(raw) {
  const text = String(raw ?? '').trim();
  if (!/^\d{1,12}(\.\d{1,8})?$/.test(text)) {
    throw new ApiError(400, 'INVALID_AMOUNT', 'Enter a valid EFY amount (max 8 decimals).');
  }
  const value = roundMoney(text);
  if (value.lte(0) || value.gt(1000000)) {
    throw new ApiError(400, 'INVALID_AMOUNT', 'Amount must be greater than 0 and below 1,000,000 EFY.');
  }
  return value;
}

function parseId(raw) {
  const parsed = z.string().uuid().safeParse(raw);
  if (!parsed.success) throw new ApiError(404, 'MESSAGE_NOT_FOUND', 'Message not found.');
  return parsed.data;
}

const TIP_REFERENCE_TYPES = ['message', 'message_request'];

async function tipUsageToday(runner, userId) {
  const { rows } = await runner.query(
    `SELECT COALESCE(SUM(amount), 0) AS used
     FROM transactions
     WHERE user_id = $1::uuid AND type = 'p2p_send'
       AND reference_type = ANY($2::text[])
       AND created_at >= (date_trunc('day', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC')`,
    [userId, TIP_REFERENCE_TYPES],
  );
  return dec(rows[0]?.used ?? 0);
}

async function tipLimitStatus(runner, settings, userId) {
  const limit = dec(settings.daily_tip_limit_efy ?? 100);
  const used = await tipUsageToday(runner, userId);
  const enabled = limit.gt(0);
  const left = limit.minus(used);
  const remaining = enabled && left.gt(0) ? left : dec(0);
  return {
    enabled,
    limit: Number(limit.toFixed(8)),
    used: Number(used.toFixed(8)),
    remaining: Number(remaining.toFixed(8)),
    rawLimit: limit,
    rawUsed: used,
  };
}

function assertTipWithinLimit(info, amount) {
  if (!info.enabled) {
    throw new ApiError(403, 'TIP_LIMIT_REACHED', 'Tipping is currently disabled by admin.');
  }
  if (info.rawUsed.plus(amount).gt(info.rawLimit)) {
    const limit = Number(info.rawLimit.toFixed(8));
    const left = info.rawLimit.minus(info.rawUsed);
    const remaining = left.gt(0) ? Number(left.toFixed(8)) : 0;
    throw new ApiError(
      403,
      'TIP_LIMIT_REACHED',
      remaining > 0
        ? `Daily tip limit is ${limit} EFY. You can still tip ${remaining} EFY today.`
        : `Daily tip limit reached (${limit} EFY per day). Try again tomorrow.`,
    );
  }
}

async function assertNotBlocked(client, userId, partnerId) {
  const { rows } = await client.query(
    `SELECT blocker_id FROM user_blocks
     WHERE (blocker_id = $1::uuid AND blocked_id = $2::uuid)
        OR (blocker_id = $2::uuid AND blocked_id = $1::uuid)`,
    [userId, partnerId],
  );
  if (rows.some((row) => row.blocker_id === userId)) {
    throw new ApiError(403, 'YOU_BLOCKED', 'You blocked this user. Unblock from Chat details to continue.');
  }
  if (rows[0]) throw new ApiError(403, 'BLOCKED', 'You cannot message or call this user.');
}

function formatMessage(row, meId) {
  const deleted = Boolean(row.deleted_at);
  const request = !deleted && row.request_amount !== null && row.request_amount !== undefined;
  const call = !deleted && row.call_id && row.call_kind
    ? {
        id: row.call_id,
        kind: row.call_kind,
        status: row.call_status || 'ringing',
        durationSeconds: Number(row.call_duration || 0),
        mine: row.call_caller_id === meId,
      }
    : null;
  return {
    id: row.id,
    body: deleted ? '' : row.body,
    efyAmount: deleted ? null : row.efy_amount,
    transferId: deleted ? null : row.transfer_id,
    createdAt: row.created_at,
    readAt: row.read_at,
    editedAt: row.edited_at || null,
    deleted,
    mine: row.sender_id === meId,
    type: deleted ? 'deleted' : call ? 'call' : request ? 'request' : row.efy_amount ? 'transfer' : row.shared_post_id ? 'shared' : 'text',
    call,
    request: request
      ? {
          amount: row.request_amount,
          status: row.request_status || 'pending',
          transferId: row.request_transfer_id || null,
        }
      : null,
    reactions: [],
    replyTo: row.reply_id
      ? {
          id: row.reply_id,
          body: row.reply_deleted_at ? '' : row.reply_body,
          efyAmount: row.reply_deleted_at ? null : row.reply_efy,
          deleted: Boolean(row.reply_deleted_at),
          mine: row.reply_sender_id === meId,
        }
      : null,
    sharedPost: !deleted && row.shared_id
      ? {
          id: row.shared_id,
          type: row.shared_type,
          caption: row.shared_caption,
          thumbnailUrl: row.shared_thumbnail,
          videoUrl: row.shared_video,
          username: row.shared_username,
        }
      : null,
  };
}

const MESSAGE_SELECT = `SELECT m.*,
        p.id AS shared_id, p.type AS shared_type, p.caption AS shared_caption,
        p.thumbnail_url AS shared_thumbnail, p.video_url AS shared_video,
        su.username AS shared_username,
        rm.id AS reply_id, rm.body AS reply_body, rm.efy_amount AS reply_efy,
        rm.sender_id AS reply_sender_id, rm.deleted_at AS reply_deleted_at,
        c.kind AS call_kind, c.status AS call_status, c.duration_seconds AS call_duration,
        c.caller_id AS call_caller_id, c.callee_id AS call_callee_id
 FROM messages m
 LEFT JOIN posts p ON p.id = m.shared_post_id AND p.status = 'published'
 LEFT JOIN users su ON su.id = p.user_id
 LEFT JOIN messages rm ON rm.id = m.reply_to_id
 LEFT JOIN calls c ON c.id = m.call_id`;

async function withReactions(rows, meId) {
  const formatted = rows.map((row) => formatMessage(row, meId));
  const ids = rows.map((row) => row.id);
  if (!ids.length) return formatted;
  const { rows: rx } = await query(
    `SELECT message_id, emoji, COUNT(*)::int AS count, BOOL_OR(user_id = $1::uuid) AS reacted
     FROM message_reactions
     WHERE message_id = ANY($2::uuid[])
     GROUP BY message_id, emoji
     ORDER BY MIN(created_at)`,
    [meId, ids],
  );
  const map = new Map();
  for (const item of rx) {
    if (!map.has(item.message_id)) map.set(item.message_id, []);
    map.get(item.message_id).push({ emoji: item.emoji, count: Number(item.count), mine: Boolean(item.reacted) });
  }
  return formatted.map((message) => ({ ...message, reactions: message.deleted ? [] : (map.get(message.id) || []) }));
}

router.get(
  '/messages/conversations',
  requireVerified,
  h(async (req, res) => {
    const { rows } = await query(
      `WITH partners AS (
         SELECT m.*, CASE WHEN m.sender_id = $1::uuid THEN m.receiver_id ELSE m.sender_id END AS partner_id
         FROM messages m
         WHERE m.sender_id = $1::uuid OR m.receiver_id = $1::uuid
       ), last AS (
         SELECT DISTINCT ON (partner_id) * FROM partners
         ORDER BY partner_id, created_at DESC
       )
       SELECT last.*, u.username, u.display_name, u.avatar_url, u.avatar_color, u.account_type,
              u.monetization_verified,
              (mp.peer_id IS NOT NULL) AS pinned,
              c.kind AS call_kind, c.status AS call_status, c.duration_seconds AS call_duration,
              c.caller_id AS call_caller_id,
              (SELECT COUNT(*)::int FROM messages un
               WHERE un.sender_id = last.partner_id AND un.receiver_id = $1::uuid AND un.read_at IS NULL) AS unread
       FROM last JOIN users u ON u.id = last.partner_id
       LEFT JOIN message_pins mp ON mp.user_id = $1::uuid AND mp.peer_id = last.partner_id
       LEFT JOIN calls c ON c.id = last.call_id
       ORDER BY (mp.peer_id IS NOT NULL) DESC, last.created_at DESC
       LIMIT 50`,
      [req.user.id],
    );
    res.json({
      items: rows.map((row) => ({
        user: {
          id: row.partner_id,
          username: row.username,
          displayName: row.display_name,
          avatarUrl: row.avatar_url,
          avatarColor: row.avatar_color,
          accountType: row.account_type,
          monetizationVerified: row.monetization_verified,
        },
        lastMessage: {
          body: row.deleted_at ? '' : row.body,
          efyAmount: row.efy_amount,
          requestAmount: row.request_amount,
          requestStatus: row.request_status,
          sharedPostId: row.shared_post_id,
          call: row.call_id
            ? {
                kind: row.call_kind,
                status: row.call_status,
                durationSeconds: Number(row.call_duration || 0),
                mine: row.call_caller_id === req.user.id,
              }
            : null,
          mine: row.sender_id === req.user.id,
          createdAt: row.created_at,
          type: row.deleted_at
            ? 'deleted'
            : row.call_id
              ? 'call'
              : row.request_amount
                ? 'request'
                : row.efy_amount
                  ? 'transfer'
                  : row.shared_post_id
                    ? 'shared'
                    : 'text',
        },
        unread: Number(row.unread),
        pinned: Boolean(row.pinned),
      })),
    });
  }),
);

router.get(
  '/messages/:username',
  requireVerified,
  h(async (req, res) => {
    const username = normalizeUsername(req.params.username);
    const { rows: userRows } = await query(
      `SELECT u.id, u.username, u.display_name, u.avatar_url, u.avatar_color, u.account_type,
              u.monetization_verified, l.name AS level_name, l.badge_color AS level_color,
              EXISTS (SELECT 1 FROM follows f WHERE f.follower_id = $2::uuid AND f.following_id = u.id) AS is_following,
              EXISTS (SELECT 1 FROM user_blocks b WHERE b.blocker_id = $2::uuid AND b.blocked_id = u.id) AS i_blocked,
              EXISTS (SELECT 1 FROM user_blocks b WHERE b.blocker_id = u.id AND b.blocked_id = $2::uuid) AS blocked_me
       FROM users u LEFT JOIN user_levels l ON l.id = u.level_id
       WHERE u.username = $1 AND u.status = 'active'`,
      [username, req.user.id],
    );
    const partner = userRows[0];
    if (!partner) throw new ApiError(404, 'USER_NOT_FOUND', 'Conversation partner not found.');

    const { rows: unreadRows } = await query(
      `SELECT MIN(created_at) AS first_unread FROM messages
       WHERE sender_id = $1 AND receiver_id = $2 AND read_at IS NULL`,
      [partner.id, req.user.id],
    );

    await query(
      `UPDATE messages SET read_at = now()
       WHERE sender_id = $1 AND receiver_id = $2 AND read_at IS NULL`,
      [partner.id, req.user.id],
    );

    const { rows } = await query(
      `${MESSAGE_SELECT}
       WHERE (m.sender_id = $1::uuid AND m.receiver_id = $2::uuid)
          OR (m.sender_id = $2::uuid AND m.receiver_id = $1::uuid)
       ORDER BY m.created_at ASC
       LIMIT 200`,
      [req.user.id, partner.id],
    );

    const settings = await getPlatformSettings();
    const tip = await tipLimitStatus({ query }, settings, req.user.id);
    const tipLimit = { enabled: tip.enabled, limit: tip.limit, used: tip.used, remaining: tip.remaining };

    res.json({
      partner: {
        id: partner.id,
        username: partner.username,
        displayName: partner.display_name,
        avatarUrl: partner.avatar_url,
        avatarColor: partner.avatar_color,
        accountType: partner.account_type,
        monetizationVerified: partner.monetization_verified,
        level: partner.level_name ? { name: partner.level_name, badgeColor: partner.level_color } : null,
        isFollowing: Boolean(partner.is_following),
        blocked: Boolean(partner.i_blocked),
        blockedMe: Boolean(partner.blocked_me),
      },
      items: await withReactions(rows, req.user.id),
      firstUnreadAt: unreadRows[0]?.first_unread || null,
      tipLimit,
    });
  }),
);

router.post(
  '/messages',
  requireVerified,
  h(async (req, res) => {
    const body = z
      .object({
        toUsername: z.string().trim().min(1).max(30),
        body: z.string().trim().max(2000).optional(),
        sharedPostId: z.string().uuid().optional(),
        efyAmount: z.union([z.string(), z.number()]).optional(),
        requestAmount: z.union([z.string(), z.number()]).optional(),
        replyToId: z.string().uuid().optional(),
      })
      .parse(req.body);
    if (!body.body && !body.sharedPostId && body.efyAmount === undefined && body.requestAmount === undefined) {
      throw new ApiError(400, 'EMPTY_MESSAGE', 'Write a message, share a video, request EFY, or attach a tip.');
    }
    const amount = body.efyAmount !== undefined ? amountFrom(body.efyAmount) : null;
    const requestAmount = body.requestAmount !== undefined ? amountFrom(body.requestAmount) : null;
    if (amount && requestAmount) {
      throw new ApiError(400, 'CANNOT_COMBINE', 'Ek message me tip aur payment request dono nahi bhej sakte.');
    }
    if (requestAmount && body.sharedPostId) {
      throw new ApiError(400, 'CANNOT_COMBINE', 'Payment request ke sath video share nahi kar sakte.');
    }
    const username = normalizeUsername(body.toUsername);

    const result = await withTx(async (client) => {
      const { rows: userRows } = await client.query(
        `SELECT u.id, u.username, w.address FROM users u
         LEFT JOIN wallets w ON w.user_id = u.id
         WHERE u.username = $1 AND u.status = 'active'`,
        [username],
      );
      const partner = userRows[0];
      if (!partner) throw new ApiError(404, 'USER_NOT_FOUND', 'Recipient not found.');
      if (partner.id === req.user.id) throw new ApiError(400, 'SELF_MESSAGE', 'You cannot message yourself.');
      await assertNotBlocked(client, req.user.id, partner.id);
      const { rows: prefRows } = await client.query(
        'SELECT who_can_message FROM user_settings WHERE user_id = $1',
        [partner.id],
      );
      const whoCanMessage = prefRows[0]?.who_can_message || 'everyone';
      if (whoCanMessage === 'nobody') {
        throw new ApiError(403, 'DMS_CLOSED', 'This creator is not accepting new messages.');
      }
      if (whoCanMessage === 'followers') {
        const { rows: follows } = await client.query(
          'SELECT 1 FROM follows WHERE follower_id = $1::uuid AND following_id = $2::uuid',
          [partner.id, req.user.id],
        );
        if (!follows[0]) throw new ApiError(403, 'DMS_FOLLOWERS_ONLY', 'Only people this creator follows can send messages.');
      }
      if (body.replyToId) {
        const { rows: replyRows } = await client.query(
          `SELECT 1 FROM messages WHERE id = $1
           AND ((sender_id = $2::uuid AND receiver_id = $3::uuid) OR (sender_id = $3::uuid AND receiver_id = $2::uuid))`,
          [body.replyToId, req.user.id, partner.id],
        );
        if (!replyRows[0]) throw new ApiError(404, 'REPLY_NOT_FOUND', 'The message you are replying to is unavailable.');
      }
      if (amount && !partner.address) {
        throw new ApiError(400, 'NO_RECIPIENT_WALLET', 'This user has not activated an EFY wallet yet.');
      }
      if (amount) {
        const settings = await getPlatformSettings(client);
        assertTipWithinLimit(await tipLimitStatus(client, settings, req.user.id), amount);
      }
      if (body.sharedPostId) {
        const allowAdult = await viewerAdultVisibility(req.user);
        const { rows: postRows } = await client.query(
          `SELECT id FROM posts WHERE id = $1 AND status = 'published' AND (is_adult = FALSE OR $2::boolean)`,
          [body.sharedPostId, allowAdult],
        );
        if (!postRows[0]) throw new ApiError(404, 'POST_NOT_FOUND', 'That video is unavailable.');
      }

      const messageId = uuid();
      let transferId = null;
      if (amount) {
        const out = await debitWallet(client, {
          userId: req.user.id,
          amount,
          type: 'p2p_send',
          counterpartyId: partner.id,
          counterpartyLabel: `@${partner.username}`,
          referenceType: 'message',
          referenceId: messageId,
          note: `EFY sent in chat${body.body ? ` — ${body.body.slice(0, 60)}` : ''}`,
          meta: { address: partner.address },
        });
        await creditWallet(client, {
          userId: partner.id,
          amount,
          type: 'p2p_receive',
          counterpartyId: req.user.id,
          counterpartyLabel: `@${req.user.username}`,
          referenceType: 'message',
          referenceId: messageId,
          note: `EFY received in chat from @${req.user.username}`,
          meta: { address: req.user.wallet_address },
        });
        transferId = out.transaction.id;
      }

      await client.query(
        `INSERT INTO messages
           (id, sender_id, receiver_id, body, shared_post_id, efy_amount, transfer_id, reply_to_id, request_amount, request_status)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
        [
          messageId,
          req.user.id,
          partner.id,
          body.body || '',
          body.sharedPostId || null,
          amount ? amount.toFixed(8) : null,
          transferId,
          body.replyToId || null,
          requestAmount ? requestAmount.toFixed(8) : null,
          requestAmount ? 'pending' : null,
        ],
      );
      return { messageId, partner };
    });

    const { rows } = await query(
      `${MESSAGE_SELECT} WHERE m.id = $1`,
      [result.messageId],
    );
    const [message] = await withReactions(rows, req.user.id);
    const preview = amount
      ? `Aapko ${money(amount)} EFY tip mili`
      : requestAmount
        ? `Aapko ${money(requestAmount)} EFY ki request aayi`
        : body.sharedPostId
          ? body.body
            ? `Video share ki: ${body.body}`
            : 'Ne aapko video share ki'
          : body.body || 'Naya message';
    queuePush(result.partner.id, {
      type: 'message',
      title: `@${req.user.username}`,
      body: preview,
      url: `/messages?with=${encodeURIComponent(req.user.username)}`,
    });
    res.status(201).json({
      message,
      partner: { id: result.partner.id, username: result.partner.username },
    });
  }),
);

router.post(
  '/messages/:username/block',
  requireVerified,
  h(async (req, res) => {
    const username = normalizeUsername(req.params.username);
    const { rows } = await query("SELECT id FROM users WHERE username = $1 AND status = 'active'", [username]);
    if (!rows[0]) throw new ApiError(404, 'USER_NOT_FOUND', 'User not found.');
    if (rows[0].id === req.user.id) throw new ApiError(400, 'SELF_BLOCK', 'You cannot block yourself.');
    await query(
      `INSERT INTO user_blocks (blocker_id, blocked_id) VALUES ($1::uuid, $2::uuid)
       ON CONFLICT (blocker_id, blocked_id) DO NOTHING`,
      [req.user.id, rows[0].id],
    );
    res.json({ blocked: true });
  }),
);

router.delete(
  '/messages/:username/block',
  requireVerified,
  h(async (req, res) => {
    const username = normalizeUsername(req.params.username);
    const { rows } = await query("SELECT id FROM users WHERE username = $1 AND status = 'active'", [username]);
    if (!rows[0]) throw new ApiError(404, 'USER_NOT_FOUND', 'User not found.');
    await query(
      'DELETE FROM user_blocks WHERE blocker_id = $1::uuid AND blocked_id = $2::uuid',
      [req.user.id, rows[0].id],
    );
    res.json({ blocked: false });
  }),
);

router.post(
  '/messages/:username/read',
  requireVerified,
  h(async (req, res) => {
    const username = normalizeUsername(req.params.username);
    const { rows } = await query('SELECT id FROM users WHERE username = $1', [username]);
    if (!rows[0]) throw new ApiError(404, 'USER_NOT_FOUND', 'User not found.');
    await query(
      `UPDATE messages SET read_at = now()
       WHERE sender_id = $1 AND receiver_id = $2 AND read_at IS NULL`,
      [rows[0].id, req.user.id],
    );
    res.json({ ok: true });
  }),
);

router.post(
  '/messages/:username/pin',
  requireVerified,
  h(async (req, res) => {
    const username = normalizeUsername(req.params.username);
    const { rows } = await query("SELECT id FROM users WHERE username = $1 AND status = 'active'", [username]);
    if (!rows[0]) throw new ApiError(404, 'USER_NOT_FOUND', 'User not found.');
    await query(
      `INSERT INTO message_pins (user_id, peer_id) VALUES ($1,$2)
       ON CONFLICT (user_id, peer_id) DO NOTHING`,
      [req.user.id, rows[0].id],
    );
    res.json({ pinned: true });
  }),
);

router.delete(
  '/messages/:username/pin',
  requireVerified,
  h(async (req, res) => {
    const username = normalizeUsername(req.params.username);
    const { rows } = await query('SELECT id FROM users WHERE username = $1', [username]);
    if (!rows[0]) throw new ApiError(404, 'USER_NOT_FOUND', 'User not found.');
    await query('DELETE FROM message_pins WHERE user_id = $1 AND peer_id = $2', [req.user.id, rows[0].id]);
    res.json({ pinned: false });
  }),
);

router.patch(
  '/messages/item/:id',
  requireVerified,
  h(async (req, res) => {
    const id = parseId(req.params.id);
    const body = z.object({ body: z.string().trim().min(1).max(2000) }).parse(req.body);
    await withTx(async (client) => {
      const { rows } = await client.query(
        'SELECT * FROM messages WHERE id = $1::uuid AND sender_id = $2::uuid FOR UPDATE',
        [id, req.user.id],
      );
      const message = rows[0];
      if (!message) throw new ApiError(404, 'MESSAGE_NOT_FOUND', 'Message not found.');
      if (message.deleted_at) throw new ApiError(409, 'MESSAGE_DELETED', 'Deleted message edit nahi ho sakti.');
      if (message.efy_amount || message.request_amount || message.shared_post_id || message.call_id) {
        throw new ApiError(400, 'NOT_EDITABLE', 'Sirf text messages edit ho sakte hain.');
      }
      if (Date.now() - new Date(message.created_at).getTime() > 15 * 60 * 1000) {
        throw new ApiError(400, 'EDIT_WINDOW_EXPIRED', 'Edit window (15 minutes) guzar chuki hai.');
      }
      await client.query('UPDATE messages SET body = $2, edited_at = now() WHERE id = $1::uuid', [id, body.body]);
    });
    const { rows } = await query(`${MESSAGE_SELECT} WHERE m.id = $1::uuid`, [id]);
    const [message] = await withReactions(rows, req.user.id);
    res.json({ message });
  }),
);

router.delete(
  '/messages/item/:id',
  requireVerified,
  h(async (req, res) => {
    const id = parseId(req.params.id);
    await withTx(async (client) => {
      const { rows } = await client.query(
        'SELECT * FROM messages WHERE id = $1::uuid AND sender_id = $2::uuid FOR UPDATE',
        [id, req.user.id],
      );
      const message = rows[0];
      if (!message) throw new ApiError(404, 'MESSAGE_NOT_FOUND', 'Message not found.');
      if (message.deleted_at) return;
      if (message.call_id) throw new ApiError(400, 'NOT_DELETABLE', 'Call history delete nahi ho sakti.');
      if (message.efy_amount) throw new ApiError(400, 'NOT_DELETABLE', 'EFY transfers delete nahi ho sakte.');
      if (message.request_amount) throw new ApiError(400, 'NOT_DELETABLE', 'Payment request delete karne ke bajaye cancel karein.');
      await client.query(
        "UPDATE messages SET deleted_at = now(), body = '', shared_post_id = NULL WHERE id = $1::uuid",
        [id],
      );
      await client.query('DELETE FROM message_reactions WHERE message_id = $1::uuid', [id]);
    });
    res.json({ ok: true, id });
  }),
);

router.post(
  '/messages/item/:id/react',
  requireVerified,
  h(async (req, res) => {
    const id = parseId(req.params.id);
    const body = z.object({ emoji: z.enum(CHAT_REACTIONS) }).parse(req.body);
    await withTx(async (client) => {
      const { rows } = await client.query(
        `SELECT id, deleted_at FROM messages
         WHERE id = $1::uuid AND (sender_id = $2::uuid OR receiver_id = $2::uuid) FOR UPDATE`,
        [id, req.user.id],
      );
      const message = rows[0];
      if (!message) throw new ApiError(404, 'MESSAGE_NOT_FOUND', 'Message not found.');
      if (message.deleted_at) throw new ApiError(400, 'MESSAGE_DELETED', 'Deleted message par reaction nahi de sakte.');
      const removed = await client.query(
        'DELETE FROM message_reactions WHERE message_id = $1::uuid AND user_id = $2::uuid AND emoji = $3',
        [id, req.user.id, body.emoji],
      );
      if (removed.rowCount === 0) {
        await client.query(
          `INSERT INTO message_reactions (message_id, user_id, emoji) VALUES ($1::uuid,$2::uuid,$3)
           ON CONFLICT (message_id, user_id, emoji) DO NOTHING`,
          [id, req.user.id, body.emoji],
        );
      }
    });
    const { rows: rx } = await query(
      `SELECT emoji, COUNT(*)::int AS count, BOOL_OR(user_id = $1::uuid) AS mine
       FROM message_reactions WHERE message_id = $2::uuid
       GROUP BY emoji ORDER BY MIN(created_at)`,
      [req.user.id, id],
    );
    res.json({
      messageId: id,
      reactions: rx.map((item) => ({ emoji: item.emoji, count: Number(item.count), mine: Boolean(item.mine) })),
    });
  }),
);

router.post(
  '/messages/item/:id/request',
  requireVerified,
  h(async (req, res) => {
    const id = parseId(req.params.id);
    const body = z.object({ action: z.enum(['pay', 'decline', 'cancel']) }).parse(req.body);
    const outcome = await withTx(async (client) => {
      const { rows } = await client.query(
        `SELECT * FROM messages
         WHERE id = $1::uuid AND (sender_id = $2::uuid OR receiver_id = $2::uuid) FOR UPDATE`,
        [id, req.user.id],
      );
      const message = rows[0];
      if (!message) throw new ApiError(404, 'MESSAGE_NOT_FOUND', 'Message not found.');
      if (!message.request_amount) throw new ApiError(400, 'NOT_A_REQUEST', 'Ye payment request nahi hai.');
      if (message.deleted_at) throw new ApiError(409, 'MESSAGE_DELETED', 'Ye request delete ho chuki hai.');
      if ((message.request_status || 'pending') !== 'pending') {
        throw new ApiError(409, 'REQUEST_CLOSED', 'Ye request pehle hi close ho chuki hai.');
      }
      const requesterId = message.sender_id;
      const payerId = message.receiver_id;
      if (body.action === 'cancel') {
        if (req.user.id !== requesterId) throw new ApiError(403, 'FORBIDDEN', 'Sirf requester request cancel kar sakta hai.');
        await client.query("UPDATE messages SET request_status = 'cancelled' WHERE id = $1::uuid", [id]);
        return { status: 'cancelled' };
      }
      if (req.user.id !== payerId) {
        throw new ApiError(403, 'FORBIDDEN', body.action === 'pay' ? 'Sirf receiver request pay kar sakta hai.' : 'Sirf receiver request decline kar sakta hai.');
      }
      if (body.action === 'decline') {
        await client.query("UPDATE messages SET request_status = 'declined' WHERE id = $1::uuid", [id]);
        return { status: 'declined' };
      }

      const amount = dec(message.request_amount);
      const { rows: userRows } = await client.query(
        `SELECT u.id, u.username, w.address FROM users u
         LEFT JOIN wallets w ON w.user_id = u.id
         WHERE u.id IN ($1::uuid, $2::uuid)`,
        [payerId, requesterId],
      );
      const payer = userRows.find((item) => item.id === payerId);
      const requester = userRows.find((item) => item.id === requesterId);
      if (!payer || !requester) throw new ApiError(404, 'USER_NOT_FOUND', 'User not found.');
      if (!requester.address) throw new ApiError(400, 'NO_RECIPIENT_WALLET', 'Requester ka EFY wallet active nahi hai.');
      await assertNotBlocked(client, payerId, requesterId);
      const settings = await getPlatformSettings(client);
      assertTipWithinLimit(await tipLimitStatus(client, settings, payerId), amount);
      const out = await debitWallet(client, {
        userId: payerId,
        amount,
        type: 'p2p_send',
        counterpartyId: requesterId,
        counterpartyLabel: `@${requester.username}`,
        referenceType: 'message_request',
        referenceId: message.id,
        note: `Paid EFY request in chat${message.body ? ` — ${message.body.slice(0, 60)}` : ''}`,
        meta: { address: requester.address, requestMessageId: message.id },
      });
      await creditWallet(client, {
        userId: requesterId,
        amount,
        type: 'p2p_receive',
        counterpartyId: payerId,
        counterpartyLabel: `@${req.user.username}`,
        referenceType: 'message_request',
        referenceId: message.id,
        note: `EFY request paid in chat by @${req.user.username}`,
        meta: { address: payer.address },
      });
      await client.query(
        "UPDATE messages SET request_status = 'paid', request_transfer_id = $2::uuid WHERE id = $1::uuid",
        [id, out.transaction.id],
      );
      return { status: 'paid', transferId: out.transaction.id };
    });
    const { rows } = await query(`${MESSAGE_SELECT} WHERE m.id = $1::uuid`, [id]);
    const [message] = await withReactions(rows, req.user.id);
    res.json({ ...outcome, message });
  }),
);

export default router;
