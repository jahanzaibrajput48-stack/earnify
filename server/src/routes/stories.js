import { Router } from 'express';
import { z } from 'zod';
import { query } from '../db.js';
import { requireVerified } from '../middleware/auth.js';
import { uploadStory } from '../middleware/upload.js';
import { ApiError, h, uuid } from '../utils.js';

const router = Router();

function mapStory(row) {
  return {
    id: row.id,
    mediaUrl: row.media_url,
    mediaKind: row.media_kind === 'video' ? 'video' : 'image',
    caption: row.caption,
    createdAt: row.created_at,
    expiresAt: row.expires_at,
    seen: Boolean(row.seen),
    liked: Boolean(row.liked),
    likeCount: Number(row.like_count || 0),
    viewCount: Number(row.view_count || 0),
    reactions: row.reaction_list || [],
  };
}

async function visibleStory(id, userId) {
  const { rows } = await query(
    `SELECT * FROM stories
     WHERE id = $1 AND status = 'published' AND expires_at > now()
       AND (user_id = $2::uuid OR user_id IN (SELECT following_id FROM follows WHERE follower_id = $2::uuid))`,
    [id, userId],
  );
  if (!rows[0]) throw new ApiError(404, 'STORY_NOT_FOUND', 'This story expired or is not visible to you.');
  return rows[0];
}

router.get(
  '/stories',
  requireVerified,
  h(async (req, res) => {
    await query("DELETE FROM stories WHERE expires_at <= now() OR status = 'removed'").catch(() => {});
    const { rows } = await query(
      `SELECT s.*, u.username, u.display_name, u.avatar_url, u.avatar_color, u.monetization_verified,
              (SELECT COUNT(*)::int FROM story_views v WHERE v.story_id = s.id) AS view_count,
              (SELECT COUNT(*)::int FROM story_likes l WHERE l.story_id = s.id) AS like_count,
              EXISTS (SELECT 1 FROM story_views v WHERE v.story_id = s.id AND v.user_id = $1::uuid) AS seen,
              EXISTS (SELECT 1 FROM story_likes l WHERE l.story_id = s.id AND l.user_id = $1::uuid) AS liked,
              COALESCE((
                SELECT json_agg(json_build_object('emoji', r.emoji, 'count', r.count))
                FROM (SELECT emoji, COUNT(*)::int AS count FROM story_reactions
                      WHERE story_id = s.id GROUP BY emoji) r
              )::jsonb, '[]'::jsonb) AS reaction_list
       FROM stories s
       JOIN users u ON u.id = s.user_id
       WHERE s.status = 'published' AND s.expires_at > now()
         AND (s.user_id = $1::uuid
              OR s.user_id IN (SELECT following_id FROM follows WHERE follower_id = $1::uuid))
       ORDER BY s.created_at ASC`,
      [req.user.id],
    );

    const groups = new Map();
    for (const row of rows) {
      if (!groups.has(row.user_id)) {
        groups.set(row.user_id, {
          user: {
            id: row.user_id,
            username: row.username,
            displayName: row.display_name,
            avatarUrl: row.avatar_url,
            avatarColor: row.avatar_color,
            monetizationVerified: row.monetization_verified,
          },
          items: [],
        });
      }
      groups.get(row.user_id).items.push(mapStory(row));
    }

    const list = [...groups.values()].map((group) => ({
      ...group,
      isSelf: group.user.id === req.user.id,
      seenAll: group.items.every((item) => item.seen),
      latestAt: group.items[group.items.length - 1].createdAt,
    }));

    list.sort((a, b) => {
      if (a.isSelf !== b.isSelf) return a.isSelf ? -1 : 1;
      if (a.seenAll !== b.seenAll) return a.seenAll ? 1 : -1;
      return new Date(b.latestAt) - new Date(a.latestAt);
    });

    const { rows: liveRows } = await query(
      `SELECT lp.id AS post_id, lp.caption, u.id AS user_id, u.username, u.display_name,
              u.avatar_url, u.avatar_color, u.monetization_verified
       FROM posts lp
       JOIN users u ON u.id = lp.user_id
       WHERE lp.type = 'live' AND lp.status = 'published' AND lp.live_ended_at IS NULL
         AND u.status = 'active' AND lp.user_id <> $1::uuid
       ORDER BY lp.created_at DESC
       LIMIT 12`,
      [req.user.id],
    );
    const liveUsers = liveRows.map((row) => ({
      postId: row.post_id,
      caption: row.caption,
      user: {
        id: row.user_id,
        username: row.username,
        displayName: row.display_name,
        avatarUrl: row.avatar_url,
        avatarColor: row.avatar_color,
        monetizationVerified: Boolean(row.monetization_verified),
      },
    }));

    res.json({ groups: list, liveUsers });
  }),
);

router.get(
  '/stories/:id/reactors',
  requireVerified,
  h(async (req, res) => {
    const { rows } = await query('SELECT * FROM stories WHERE id = $1', [req.params.id]);
    const story = rows[0];
    if (!story) throw new ApiError(404, 'STORY_NOT_FOUND', 'Story not found.');
    if (story.user_id !== req.user.id) {
      throw new ApiError(403, 'FORBIDDEN', 'Only the story owner can see activity.');
    }
    const [reactionRows, likeRows, viewRows] = await Promise.all([
      query(
        `SELECT r.emoji, r.created_at, u.id, u.username, u.display_name, u.avatar_url, u.avatar_color
         FROM story_reactions r JOIN users u ON u.id = r.user_id
         WHERE r.story_id = $1 ORDER BY r.created_at DESC`,
        [req.params.id],
      ),
      query(
        `SELECT l.created_at, u.id, u.username, u.display_name, u.avatar_url, u.avatar_color
         FROM story_likes l JOIN users u ON u.id = l.user_id
         WHERE l.story_id = $1 ORDER BY l.created_at DESC`,
        [req.params.id],
      ),
      query('SELECT COUNT(*)::int AS c FROM story_views WHERE story_id = $1', [req.params.id]),
    ]);

    const mapUser = (row) => ({
      id: row.id,
      username: row.username,
      displayName: row.display_name,
      avatarUrl: row.avatar_url,
      avatarColor: row.avatar_color,
    });

    res.json({
      views: Number(viewRows.rows[0].c),
      reactions: reactionRows.rows.map((row) => ({ emoji: row.emoji, at: row.created_at, user: mapUser(row) })),
      likes: likeRows.rows.map((row) => ({ at: row.created_at, user: mapUser(row) })),
    });
  }),
);

router.post(
  '/stories',
  requireVerified,
  uploadStory.single('image'),
  h(async (req, res) => {
    if (!req.file) throw new ApiError(400, 'MEDIA_REQUIRED', 'Add a photo or video for your story.');
    const caption = String(req.body.caption || '').trim().slice(0, 120);
    const mediaKind = String(req.file.mimetype || '').startsWith('video/') ? 'video' : 'image';
    const id = uuid();
    const { rows } = await query(
      `INSERT INTO stories (id, user_id, media_url, caption, media_kind)
       VALUES ($1, $2, $3, $4, $5)
       RETURNING *`,
      [id, req.user.id, `/uploads/${req.file.filename}`, caption, mediaKind],
    );
    res.status(201).json({ story: mapStory(rows[0]) });
  }),
);

router.post(
  '/stories/:id/view',
  requireVerified,
  h(async (req, res) => {
    await visibleStory(req.params.id, req.user.id);
    await query(
      'INSERT INTO story_views (story_id, user_id) VALUES ($1, $2) ON CONFLICT DO NOTHING',
      [req.params.id, req.user.id],
    );
    res.json({ ok: true });
  }),
);

router.post(
  '/stories/:id/like',
  requireVerified,
  h(async (req, res) => {
    await visibleStory(req.params.id, req.user.id);
    const { rows: existing } = await query(
      'SELECT 1 FROM story_likes WHERE story_id = $1 AND user_id = $2',
      [req.params.id, req.user.id],
    );
    let liked;
    if (existing[0]) {
      await query('DELETE FROM story_likes WHERE story_id = $1 AND user_id = $2', [
        req.params.id,
        req.user.id,
      ]);
      liked = false;
    } else {
      await query('INSERT INTO story_likes (story_id, user_id) VALUES ($1, $2) ON CONFLICT DO NOTHING', [
        req.params.id,
        req.user.id,
      ]);
      liked = true;
    }
    const { rows } = await query(
      'SELECT COUNT(*)::int AS c FROM story_likes WHERE story_id = $1',
      [req.params.id],
    );
    res.json({ liked, likeCount: Number(rows[0].c) });
  }),
);

router.post(
  '/stories/:id/react',
  requireVerified,
  h(async (req, res) => {
    const body = z.object({ emoji: z.string().trim().min(1).max(16) }).parse(req.body);
    await visibleStory(req.params.id, req.user.id);
    await query(
      `INSERT INTO story_reactions (story_id, user_id, emoji) VALUES ($1, $2, $3)
       ON CONFLICT (story_id, user_id) DO UPDATE SET emoji = EXCLUDED.emoji, created_at = now()`,
      [req.params.id, req.user.id, body.emoji],
    );
    res.json({ ok: true, emoji: body.emoji });
  }),
);

router.delete(
  '/stories/:id',
  requireVerified,
  h(async (req, res) => {
    const { rowCount } = await query('DELETE FROM stories WHERE id = $1 AND user_id = $2', [
      req.params.id,
      req.user.id,
    ]);
    if (!rowCount) throw new ApiError(404, 'STORY_NOT_FOUND', 'Story not found.');
    res.json({ ok: true });
  }),
);

export default router;
