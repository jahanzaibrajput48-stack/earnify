import { Router } from 'express';
import { z } from 'zod';
import { query, withTx } from '../db.js';
import { requireVerified } from '../middleware/auth.js';
import { queuePush } from '../services/push.js';
import { ApiError, h, normalizeUsername, uuid } from '../utils.js';

const router = Router();
const MAX_MEMBERS = 50;
const EDIT_WINDOW_MS = 15 * 60 * 1000;

function parseGroupId(raw) {
  const parsed = z.string().uuid().safeParse(raw);
  if (!parsed.success) throw new ApiError(404, 'GROUP_NOT_FOUND', 'Group not found.');
  return parsed.data;
}

function parseMessageId(raw) {
  const parsed = z.string().uuid().safeParse(raw);
  if (!parsed.success) throw new ApiError(404, 'MESSAGE_NOT_FOUND', 'Message not found.');
  return parsed.data;
}

function mapGroupMessage(row, meId) {
  const deleted = Boolean(row.deleted_at);
  return {
    id: row.id,
    body: deleted ? '' : row.body,
    createdAt: row.created_at,
    editedAt: row.edited_at || null,
    deleted,
    mine: row.sender_id === meId,
    sender: {
      id: row.sender_id,
      username: row.sender_username,
      displayName: row.sender_display_name,
      avatarUrl: row.sender_avatar_url,
      avatarColor: row.sender_avatar_color,
    },
  };
}

const GROUP_MESSAGE_SELECT = `SELECT gm.*, u.username AS sender_username, u.display_name AS sender_display_name,
        u.avatar_url AS sender_avatar_url, u.avatar_color AS sender_avatar_color
 FROM chat_group_messages gm JOIN users u ON u.id = gm.sender_id`;

async function getMembership(groupId, userId) {
  const { rows } = await query(
    `SELECT g.id, g.name, g.owner_id, g.created_at, g.updated_at, gm.role, gm.last_read_at
     FROM chat_group_members gm JOIN chat_groups g ON g.id = gm.group_id
     WHERE gm.group_id = $1::uuid AND gm.user_id = $2::uuid`,
    [groupId, userId],
  );
  return rows[0] || null;
}

async function fetchMembers(groupId, client = null) {
  const run = client ? (sql, params) => client.query(sql, params) : query;
  const { rows } = await run(
    `SELECT gm.user_id, gm.role, gm.joined_at, u.username, u.display_name, u.avatar_url, u.avatar_color
     FROM chat_group_members gm JOIN users u ON u.id = gm.user_id
     WHERE gm.group_id = $1::uuid
     ORDER BY CASE gm.role WHEN 'owner' THEN 0 WHEN 'admin' THEN 1 ELSE 2 END, gm.joined_at ASC`,
    [groupId],
  );
  return rows.map((row) => ({
    id: row.user_id,
    username: row.username,
    displayName: row.display_name,
    avatarUrl: row.avatar_url,
    avatarColor: row.avatar_color,
    role: row.role,
    joinedAt: row.joined_at,
  }));
}

async function resolveUsers(usernames) {
  const cleaned = [...new Set(usernames.map((name) => normalizeUsername(name)).filter(Boolean))];
  if (!cleaned.length) return [];
  const { rows } = await query(
    "SELECT id, username, display_name, avatar_url, avatar_color FROM users WHERE username = ANY($1::text[]) AND status = 'active'",
    [cleaned],
  );
  const map = new Map(rows.map((row) => [row.username, row]));
  for (const name of cleaned) {
    if (!map.has(name)) throw new ApiError(404, 'USER_NOT_FOUND', `@${name} not found.`);
  }
  return cleaned.map((name) => map.get(name));
}

router.get(
  '/groups',
  requireVerified,
  h(async (req, res) => {
    const { rows } = await query(
      `SELECT g.id, g.name, g.owner_id, g.created_at, g.updated_at, gm.role, gm.last_read_at,
              (SELECT COUNT(*)::int FROM chat_group_members c WHERE c.group_id = g.id) AS member_count,
              (SELECT COUNT(*)::int FROM chat_group_messages m
               WHERE m.group_id = g.id AND m.sender_id <> $1::uuid AND m.deleted_at IS NULL
                 AND (gm.last_read_at IS NULL OR m.created_at > gm.last_read_at)) AS unread,
              lm.id AS last_id, lm.body AS last_body, lm.sender_id AS last_sender_id,
              lm.created_at AS last_created_at, lm.deleted_at AS last_deleted_at,
              lu.username AS last_username, lu.display_name AS last_display_name
       FROM chat_group_members gm
       JOIN chat_groups g ON g.id = gm.group_id
       LEFT JOIN LATERAL (
         SELECT m.id, m.body, m.sender_id, m.created_at, m.deleted_at
         FROM chat_group_messages m WHERE m.group_id = g.id
         ORDER BY m.created_at DESC, m.id DESC LIMIT 1
       ) lm ON TRUE
       LEFT JOIN users lu ON lu.id = lm.sender_id
       WHERE gm.user_id = $1::uuid
       ORDER BY COALESCE(lm.created_at, g.updated_at, g.created_at) DESC
       LIMIT 100`,
      [req.user.id],
    );
    res.json({
      items: rows.map((row) => ({
        id: row.id,
        name: row.name,
        ownerId: row.owner_id,
        role: row.role,
        memberCount: Number(row.member_count),
        unread: Number(row.unread),
        createdAt: row.created_at,
        lastMessage: row.last_id
          ? {
              id: row.last_id,
              body: row.last_deleted_at ? '' : row.last_body,
              deleted: Boolean(row.last_deleted_at),
              mine: row.last_sender_id === req.user.id,
              senderId: row.last_sender_id,
              senderName: row.last_display_name || row.last_username || 'Member',
              createdAt: row.last_created_at,
            }
          : null,
      })),
    });
  }),
);

router.post(
  '/groups',
  requireVerified,
  h(async (req, res) => {
    const body = z.object({
      name: z.string().trim().min(2, 'Group name at least 2 characters.').max(50),
      usernames: z.array(z.string().trim().min(1).max(30)).min(1, 'Add at least one member.').max(MAX_MEMBERS - 1),
    }).parse(req.body);
    const users = await resolveUsers(body.usernames);
    const members = users.filter((item) => item.id !== req.user.id);
    if (!members.length) throw new ApiError(400, 'NEED_MEMBERS', 'Add at least one other member.');
    const groupId = uuid();
    await withTx(async (client) => {
      await client.query('INSERT INTO chat_groups (id, name, owner_id) VALUES ($1,$2,$3)', [groupId, body.name, req.user.id]);
      await client.query(
        "INSERT INTO chat_group_members (group_id, user_id, role, last_read_at) VALUES ($1,$2,'owner',now())",
        [groupId, req.user.id],
      );
      for (const member of members) {
        await client.query(
          "INSERT INTO chat_group_members (group_id, user_id, role, last_read_at) VALUES ($1,$2,'member',now()) ON CONFLICT DO NOTHING",
          [groupId, member.id],
        );
      }
    });
    const group = await getMembership(groupId, req.user.id);
    res.status(201).json({
      group: {
        id: group.id,
        name: group.name,
        ownerId: group.owner_id,
        role: group.role,
        createdAt: group.created_at,
      },
      members: await fetchMembers(groupId),
    });
  }),
);

router.get(
  '/groups/:id',
  requireVerified,
  h(async (req, res) => {
    const groupId = parseGroupId(req.params.id);
    const group = await getMembership(groupId, req.user.id);
    if (!group) throw new ApiError(404, 'GROUP_NOT_FOUND', 'Group not found.');

    const { rows: unreadRows } = await query(
      `SELECT MIN(created_at) AS first_unread FROM chat_group_messages
       WHERE group_id = $1::uuid AND sender_id <> $2::uuid AND deleted_at IS NULL
         AND created_at > COALESCE($3::timestamptz, '-infinity'::timestamptz)`,
      [groupId, req.user.id, group.last_read_at],
    );
    await query(
      'UPDATE chat_group_members SET last_read_at = now() WHERE group_id = $1::uuid AND user_id = $2::uuid',
      [groupId, req.user.id],
    );
    const { rows } = await query(
      `SELECT * FROM (
         ${GROUP_MESSAGE_SELECT}
         WHERE gm.group_id = $1::uuid
         ORDER BY gm.created_at DESC, gm.id DESC
         LIMIT 200
       ) recent ORDER BY created_at ASC, id ASC`,
      [groupId],
    );
    const members = await fetchMembers(groupId);
    res.json({
      group: {
        id: group.id,
        name: group.name,
        ownerId: group.owner_id,
        role: group.role,
        createdAt: group.created_at,
      },
      members,
      items: rows.map((row) => mapGroupMessage(row, req.user.id)),
      firstUnreadAt: unreadRows[0]?.first_unread || null,
    });
  }),
);

router.patch(
  '/groups/:id',
  requireVerified,
  h(async (req, res) => {
    const groupId = parseGroupId(req.params.id);
    const body = z.object({ name: z.string().trim().min(2).max(50) }).parse(req.body);
    await withTx(async (client) => {
      const { rows } = await client.query(
        `SELECT gm.role FROM chat_group_members gm
         WHERE gm.group_id = $1::uuid AND gm.user_id = $2::uuid FOR UPDATE`,
        [groupId, req.user.id],
      );
      if (!rows[0]) throw new ApiError(404, 'GROUP_NOT_FOUND', 'Group not found.');
      if (!['owner', 'admin'].includes(rows[0].role)) {
        throw new ApiError(403, 'FORBIDDEN', 'Sirf group owner/admin name change kar sakta hai.');
      }
      await client.query('UPDATE chat_groups SET name = $2, updated_at = now() WHERE id = $1::uuid', [groupId, body.name]);
    });
    res.json({ ok: true, name: body.name });
  }),
);

router.post(
  '/groups/:id/members',
  requireVerified,
  h(async (req, res) => {
    const groupId = parseGroupId(req.params.id);
    const body = z.object({
      usernames: z.array(z.string().trim().min(1).max(30)).min(1).max(20),
    }).parse(req.body);
    const group = await getMembership(groupId, req.user.id);
    if (!group) throw new ApiError(404, 'GROUP_NOT_FOUND', 'Group not found.');
    const users = await resolveUsers(body.usernames);
    const { rows: existingRows } = await query(
      'SELECT user_id FROM chat_group_members WHERE group_id = $1::uuid',
      [groupId],
    );
    const existing = new Set(existingRows.map((row) => row.user_id));
    const fresh = users.filter((item) => !existing.has(item.id));
    if (existing.size + fresh.length > MAX_MEMBERS) {
      throw new ApiError(400, 'GROUP_FULL', `Group can have up to ${MAX_MEMBERS} members.`);
    }
    for (const member of fresh) {
      await query(
        "INSERT INTO chat_group_members (group_id, user_id, role, last_read_at) VALUES ($1::uuid,$2::uuid,'member',now()) ON CONFLICT DO NOTHING",
        [groupId, member.id],
      );
    }
    res.json({ members: await fetchMembers(groupId) });
  }),
);

router.delete(
  '/groups/:id/members/:userId',
  requireVerified,
  h(async (req, res) => {
    const groupId = parseGroupId(req.params.id);
    const targetParsed = z.string().uuid().safeParse(req.params.userId);
    if (!targetParsed.success) throw new ApiError(404, 'USER_NOT_FOUND', 'Member not found.');
    const targetId = targetParsed.data;
    const leaving = targetId === req.user.id;
    const result = await withTx(async (client) => {
      const { rows: meRows } = await client.query(
        'SELECT role FROM chat_group_members WHERE group_id = $1::uuid AND user_id = $2::uuid FOR UPDATE',
        [groupId, req.user.id],
      );
      if (!meRows[0]) throw new ApiError(404, 'GROUP_NOT_FOUND', 'Group not found.');
      const myRole = meRows[0].role;
      const { rows: targetRows } = await client.query(
        'SELECT role FROM chat_group_members WHERE group_id = $1::uuid AND user_id = $2::uuid FOR UPDATE',
        [groupId, targetId],
      );
      if (!targetRows[0]) throw new ApiError(404, 'USER_NOT_FOUND', 'Member not found.');
      if (!leaving) {
        if (!['owner', 'admin'].includes(myRole)) {
          throw new ApiError(403, 'FORBIDDEN', 'Sirf owner/admin members remove kar sakta hai.');
        }
        if (targetRows[0].role === 'owner') {
          throw new ApiError(400, 'CANNOT_REMOVE_OWNER', 'Group owner ko remove nahi kiya ja sakta.');
        }
        await client.query('DELETE FROM chat_group_members WHERE group_id = $1::uuid AND user_id = $2::uuid', [groupId, targetId]);
        return { left: false, deleted: false };
      }
      if (myRole === 'owner') {
        const { rows: nextRows } = await client.query(
          `SELECT user_id FROM chat_group_members
           WHERE group_id = $1::uuid AND user_id <> $2::uuid
           ORDER BY joined_at ASC LIMIT 1 FOR UPDATE`,
          [groupId, req.user.id],
        );
        await client.query('DELETE FROM chat_group_members WHERE group_id = $1::uuid AND user_id = $2::uuid', [groupId, req.user.id]);
        if (nextRows[0]) {
          await client.query(
            "UPDATE chat_group_members SET role = 'owner' WHERE group_id = $1::uuid AND user_id = $2::uuid",
            [groupId, nextRows[0].user_id],
          );
          await client.query('UPDATE chat_groups SET owner_id = $2, updated_at = now() WHERE id = $1::uuid', [groupId, nextRows[0].user_id]);
          return { left: true, deleted: false };
        }
        await client.query('DELETE FROM chat_groups WHERE id = $1::uuid', [groupId]);
        return { left: true, deleted: true };
      }
      await client.query('DELETE FROM chat_group_members WHERE group_id = $1::uuid AND user_id = $2::uuid', [groupId, req.user.id]);
      return { left: true, deleted: false };
    });
    if (result.deleted) {
      res.json({ ok: true, left: true, deleted: true });
      return;
    }
    res.json({ ok: true, ...result, members: result.left && result.deleted ? [] : await fetchMembers(groupId) });
  }),
);

router.post(
  '/groups/:id/messages',
  requireVerified,
  h(async (req, res) => {
    const groupId = parseGroupId(req.params.id);
    const body = z.object({ body: z.string().trim().min(1).max(2000) }).parse(req.body);
    const group = await getMembership(groupId, req.user.id);
    if (!group) throw new ApiError(404, 'GROUP_NOT_FOUND', 'Group not found.');
    const messageId = uuid();
    await withTx(async (client) => {
      await client.query(
        'INSERT INTO chat_group_messages (id, group_id, sender_id, body) VALUES ($1,$2,$3,$4)',
        [messageId, groupId, req.user.id, body.body],
      );
      await client.query('UPDATE chat_groups SET updated_at = now() WHERE id = $1::uuid', [groupId]);
      await client.query(
        'UPDATE chat_group_members SET last_read_at = now() WHERE group_id = $1::uuid AND user_id = $2::uuid',
        [groupId, req.user.id],
      );
    });
    const { rows } = await query(`${GROUP_MESSAGE_SELECT} WHERE gm.id = $1::uuid`, [messageId]);
    const { rows: memberRows } = await query(
      'SELECT user_id FROM chat_group_members WHERE group_id = $1::uuid AND user_id <> $2::uuid',
      [groupId, req.user.id],
    );
    const memberIds = memberRows.map((row) => row.user_id);
    if (memberIds.length) {
      queuePush(memberIds, {
        type: 'group_message',
        title: group.name,
        body: `${req.user.display_name || req.user.username}: ${body.body.slice(0, 160)}`,
        url: `/messages?group=${groupId}`,
      });
    }
    res.status(201).json({ message: mapGroupMessage(rows[0], req.user.id) });
  }),
);

router.patch(
  '/groups/:id/messages/:messageId',
  requireVerified,
  h(async (req, res) => {
    const groupId = parseGroupId(req.params.id);
    const messageId = parseMessageId(req.params.messageId);
    const body = z.object({ body: z.string().trim().min(1).max(2000) }).parse(req.body);
    await withTx(async (client) => {
      const { rows: memberRows } = await client.query(
        'SELECT 1 FROM chat_group_members WHERE group_id = $1::uuid AND user_id = $2::uuid',
        [groupId, req.user.id],
      );
      if (!memberRows[0]) throw new ApiError(404, 'GROUP_NOT_FOUND', 'Group not found.');
      const { rows } = await client.query(
        'SELECT * FROM chat_group_messages WHERE id = $1::uuid AND group_id = $2::uuid AND sender_id = $3::uuid FOR UPDATE',
        [messageId, groupId, req.user.id],
      );
      const message = rows[0];
      if (!message) throw new ApiError(404, 'MESSAGE_NOT_FOUND', 'Message not found.');
      if (message.deleted_at) throw new ApiError(409, 'MESSAGE_DELETED', 'Deleted message edit nahi ho sakti.');
      if (Date.now() - new Date(message.created_at).getTime() > EDIT_WINDOW_MS) {
        throw new ApiError(400, 'EDIT_WINDOW_EXPIRED', 'Edit window (15 minutes) guzar chuki hai.');
      }
      await client.query('UPDATE chat_group_messages SET body = $2, edited_at = now() WHERE id = $1::uuid', [messageId, body.body]);
    });
    const { rows } = await query(`${GROUP_MESSAGE_SELECT} WHERE gm.id = $1::uuid`, [messageId]);
    res.json({ message: mapGroupMessage(rows[0], req.user.id) });
  }),
);

router.delete(
  '/groups/:id/messages/:messageId',
  requireVerified,
  h(async (req, res) => {
    const groupId = parseGroupId(req.params.id);
    const messageId = parseMessageId(req.params.messageId);
    await withTx(async (client) => {
      const { rows: memberRows } = await client.query(
        'SELECT 1 FROM chat_group_members WHERE group_id = $1::uuid AND user_id = $2::uuid',
        [groupId, req.user.id],
      );
      if (!memberRows[0]) throw new ApiError(404, 'GROUP_NOT_FOUND', 'Group not found.');
      const { rows } = await client.query(
        'SELECT id FROM chat_group_messages WHERE id = $1::uuid AND group_id = $2::uuid AND sender_id = $3::uuid FOR UPDATE',
        [messageId, groupId, req.user.id],
      );
      if (!rows[0]) throw new ApiError(404, 'MESSAGE_NOT_FOUND', 'Message not found.');
      await client.query(
        "UPDATE chat_group_messages SET deleted_at = now(), body = '' WHERE id = $1::uuid",
        [messageId],
      );
    });
    res.json({ ok: true, id: messageId });
  }),
);

export default router;
