import { Router } from 'express';
import { z } from 'zod';
import { withTx } from '../db.js';
import { requireVerified } from '../middleware/auth.js';
import { isUserOnline } from '../services/chat-realtime.js';
import { ApiError, h, normalizeUsername, uuid } from '../utils.js';

const router = Router();

const CALL_WINDOW_MS = 60 * 1000;
const CALL_MAX_PER_WINDOW = 6;
const callAttempts = new Map();

function assertCallRate(userId) {
  const now = Date.now();
  const recent = (callAttempts.get(userId) || []).filter((ts) => now - ts < CALL_WINDOW_MS);
  if (recent.length >= CALL_MAX_PER_WINDOW) {
    throw new ApiError(429, 'CALL_RATE_LIMIT', 'Too many call attempts — wait a minute and try again.');
  }
  recent.push(now);
  callAttempts.set(userId, recent);
  if (callAttempts.size > 5000) {
    for (const [key, list] of callAttempts) {
      if (!list.length || now - list[list.length - 1] > CALL_WINDOW_MS) callAttempts.delete(key);
    }
  }
}

router.post(
  '/calls',
  requireVerified,
  h(async (req, res) => {
    assertCallRate(req.user.id);
    const body = z
      .object({
        toUsername: z.string().trim().min(1).max(30),
        kind: z.enum(['voice', 'video']).default('voice'),
      })
      .parse(req.body);
    const username = normalizeUsername(body.toUsername);

    const result = await withTx(async (client) => {
      const { rows: userRows } = await client.query(
        `SELECT u.id, u.username, u.display_name, u.avatar_url, u.avatar_color
         FROM users u WHERE u.username = $1 AND u.status = 'active'`,
        [username],
      );
      const partner = userRows[0];
      if (!partner) throw new ApiError(404, 'USER_NOT_FOUND', 'Call partner not found.');
      if (partner.id === req.user.id) throw new ApiError(400, 'SELF_CALL', 'You cannot call yourself.');

      const { rows: blockRows } = await client.query(
        `SELECT blocker_id FROM user_blocks
         WHERE (blocker_id = $1::uuid AND blocked_id = $2::uuid)
            OR (blocker_id = $2::uuid AND blocked_id = $1::uuid)`,
        [req.user.id, partner.id],
      );
      if (blockRows.some((row) => row.blocker_id === req.user.id)) {
        throw new ApiError(403, 'YOU_BLOCKED', 'You blocked this user. Unblock from Chat details to call them.');
      }
      if (blockRows[0]) throw new ApiError(403, 'BLOCKED', 'You cannot call this user.');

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
        if (!follows[0]) throw new ApiError(403, 'DMS_FOLLOWERS_ONLY', 'Only people this creator follows can message or call them.');
      }

      await client.query(
        "UPDATE calls SET status = 'missed', ended_at = now() WHERE status = 'ringing' AND created_at < now() - interval '60 seconds'",
      );
      const { rows: busyRows } = await client.query(
        `SELECT 1 FROM calls
         WHERE status IN ('ringing', 'accepted')
           AND (caller_id = ANY($1::uuid[]) OR callee_id = ANY($1::uuid[]))
         LIMIT 1`,
        [[req.user.id, partner.id]],
      );
      if (busyRows[0]) throw new ApiError(409, 'CALL_BUSY', 'A call is already in progress.');

      const online = isUserOnline(partner.id);
      const callId = uuid();
      const messageId = uuid();
      const status = online ? 'ringing' : 'missed';
      await client.query(
        `INSERT INTO calls (id, caller_id, callee_id, kind, status, message_id, ended_at)
         VALUES ($1,$2,$3,$4,$5,$6, CASE WHEN $5::text = 'missed' THEN now() ELSE NULL END)`,
        [callId, req.user.id, partner.id, body.kind, status, messageId],
      );
      await client.query(
        "INSERT INTO messages (id, sender_id, receiver_id, body, call_id) VALUES ($1,$2,$3,'',$4)",
        [messageId, req.user.id, partner.id, callId],
      );
      return { callId, messageId, partner, online, status };
    });

    res.status(201).json({
      call: {
        id: result.callId,
        kind: body.kind,
        status: result.status,
        online: result.online,
      },
      messageId: result.messageId,
      to: {
        id: result.partner.id,
        username: result.partner.username,
        displayName: result.partner.display_name,
        avatarUrl: result.partner.avatar_url,
        avatarColor: result.partner.avatar_color,
      },
    });
  }),
);

export default router;
