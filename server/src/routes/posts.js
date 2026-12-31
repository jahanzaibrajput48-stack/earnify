import { Readable } from 'node:stream';
import { Router } from 'express';
import { z } from 'zod';
import { query, withTx } from '../db.js';
import { requireAuth, requireVerified } from '../middleware/auth.js';
import { upload, uploadImage } from '../middleware/upload.js';
import { mapComment, mapPost, POST_SELECT } from '../services/serializers.js';
import { getPostById, listPosts, viewerAdultVisibility } from '../services/posts.js';
import { appendHashtagChain, ensureHashtagChainFor, GENESIS_HASH } from '../services/hashtags.js';
import { accessMode, canGoLive, creditWallet, getPlatformSettings } from '../services/economy.js';
import { recordDailyTask } from '../services/daily-tasks.js';
import { syncUserLevel } from '../services/levels.js';
import {
  ApiError,
  clampInt,
  h,
  isAdminRole,
  parseHashtags,
  parseMentions,
  roundMoney,
  uuid,
} from '../utils.js';

const router = Router();

// Explicit-content score (0–1) from the on-device 18+ detector that blocks an upload.
const NSFW_BLOCK_SCORE = 0.75;

router.get(
  '/feed',
  requireVerified,
  h(async (req, res) => {
    const tab = req.query.tab === 'following' ? 'following' : 'foryou';
    const kind = req.query.kind === 'reels' ? 'reels' : req.query.kind === 'posts' ? 'posts' : 'all';
    // Photo/text posts and live drops ride the Home feed; the reels swiper stays reel-only.
    const types = kind === 'reels' ? ['reel'] : kind === 'posts' ? ['post', 'live'] : ['reel', 'post', 'live'];
    const page = clampInt(req.query.page, 1, 500, 1);
    const limit = clampInt(req.query.limit, 1, 20, 6);
    const rawSeed = String(req.query.seed || '').trim();
    const seed = /^[a-zA-Z0-9_-]{1,64}$/.test(rawSeed) ? rawSeed : null;
    const allowAdult = await viewerAdultVisibility(req.user);
    let { items, hasMore } = await listPosts({
      viewerId: req.user.id,
      allowAdult,
      followingOf: tab === 'following' ? req.user.id : null,
      excludeStaff: true,
      limit,
      offset: (page - 1) * limit,
      order: tab === 'following' ? 'recent' : 'foryou',
      types,
      seed,
    });
    if (page === 1 && tab === 'foryou') {
      // Only fresh official announcements ride the top; older official posts compete normally.
      const official = await listPosts({
        viewerId: req.user.id,
        allowAdult,
        officialOnly: true,
        order: 'recent',
        limit: 3,
        types,
        excludeSeenBy: req.user.id,
      });
      const cutoff = Date.now() - 48 * 3600 * 1000;
      const seen = new Set(items.map((post) => post.id));
      const fresh = official.items
        .filter((post) => !seen.has(post.id) && post.createdAt && new Date(post.createdAt).getTime() >= cutoff)
        .slice(0, 1);
      if (fresh.length) items = items.length ? [items[0], ...fresh, ...items.slice(1)] : fresh;
    }
    if (tab === 'foryou') {
      // Active paid boosts: where the boosted author's older content would rank,
      // the boosted upload takes its place.
      const { rows: cfgRows } = await query(
        'SELECT boost_enabled, boost_per_feed FROM platform_settings WHERE id = 1',
      );
      const cfg = cfgRows[0] || {};
      if (cfg.boost_enabled !== false && items.length) {
        const perFeed = Math.min(5, Math.max(1, Number(cfg.boost_per_feed) || 2));
        const { rows: boostRows } = await query(
          `SELECT b.post_id, b.user_id FROM post_boosts b
           JOIN posts p ON p.id = b.post_id
           WHERE b.status = 'active' AND b.ends_at > now() AND p.status = 'published'
           ORDER BY random() LIMIT $1`,
          [perFeed],
        );
        if (boostRows.length) {
          const boostedIds = new Set(boostRows.map((row) => row.post_id));
          const boostedAuthors = new Set(boostRows.map((row) => row.user_id));
          const filtered = items.filter(
            (post) => !boostedIds.has(post.id) && !boostedAuthors.has(post.author.id),
          );
          const boosted = [];
          for (const row of boostRows) {
            const found = await getPostById(row.post_id, req.user.id, allowAdult);
            if (found) boosted.push(found.post);
          }
          if (boosted.length) {
            const insertAt = Math.min(filtered.length, page === 1 ? 1 : 2);
            items = [...filtered.slice(0, insertAt), ...boosted, ...filtered.slice(insertAt)];
          }
        }
      }
    }
    res.setHeader('Cache-Control', 'no-store');
    res.json({ items, page, hasMore, tab, algorithm: tab === 'following' ? 'chronological' : 'engagement' });
  }),
);

router.get(
  '/explore',
  requireVerified,
  h(async (req, res) => {
    const q = String(req.query.q || '').trim().slice(0, 80);
    const category = String(req.query.category || '').trim().toLowerCase().slice(0, 40);
    const allowAdult = await viewerAdultVisibility(req.user);

    const params = [req.user.id];
    let creatorWhere = q
      ? "u.status = 'active'"
      : "u.status = 'active' AND u.id <> $1::uuid";
    if (q) {
      params.push(`%${q.toLowerCase()}%`, `%${q.toLowerCase().replace(/^@/, '')}%`);
      const raw = params.length - 1;
      const bare = params.length;
      creatorWhere += ` AND (LOWER(u.username) LIKE $${bare} OR LOWER(u.display_name) LIKE $${raw}
        OR u.user_code::text LIKE $${raw})`;
    }
    if (category) {
      params.push(`%${category}%`);
      creatorWhere += ` AND (LOWER(u.bio) LIKE $${params.length} OR LOWER(u.display_name) LIKE $${params.length})`;
    }
    const { rows: creators } = await query(
      `SELECT u.id, u.user_code, u.username, u.display_name, u.avatar_url, u.avatar_color, u.account_type,
              u.monetization_verified, u.bio, l.name AS level_name, l.badge_color AS level_color,
              (SELECT COUNT(*)::int FROM follows f WHERE f.following_id = u.id) AS followers,
              EXISTS (SELECT 1 FROM follows f2 WHERE f2.follower_id = $1::uuid AND f2.following_id = u.id) AS is_following
       FROM users u
       LEFT JOIN user_levels l ON l.id = u.level_id
       WHERE ${creatorWhere}
       ORDER BY followers DESC, u.created_at DESC
       LIMIT 8`,
      params,
    );

    const hashParams = [];
    let hashWhere = '';
    if (q) {
      hashParams.push(`%${q.toLowerCase().replace(/^#/, '')}%`);
      hashWhere = `WHERE tag LIKE $1`;
    }
    const { rows: hashtags } = await query(
      `SELECT tag, post_count FROM hashtags ${hashWhere} ORDER BY post_count DESC, tag ASC LIMIT 14`,
      hashParams,
    );

    const { items } = await listPosts({
      viewerId: req.user.id,
      allowAdult,
      search: q || null,
      category: category || null,
      types: ['reel', 'post', 'live'],
      order: 'trending',
      limit: 18,
    });

    res.json({
      creators: creators.map((c) => ({
        id: c.id,
        username: c.username,
        displayName: c.display_name,
        avatarUrl: c.avatar_url,
        avatarColor: c.avatar_color,
        accountType: c.account_type,
        monetizationVerified: c.monetization_verified,
        bio: c.bio,
        level: { name: c.level_name, badgeColor: c.level_color },
        followers: Number(c.followers),
        isFollowing: Boolean(c.is_following),
      })),
      hashtags: hashtags.map((t) => ({ tag: t.tag, postCount: Number(t.post_count) })),
      posts: items,
      query: { q, category },
    });
  }),
);

router.get(
  '/hashtags/trending',
  requireVerified,
  h(async (_req, res) => {
    const { rows } = await query(
      'SELECT tag, post_count FROM hashtags ORDER BY post_count DESC, tag ASC LIMIT 20',
    );
    res.json({ items: rows.map((r) => ({ tag: r.tag, postCount: Number(r.post_count) })) });
  }),
);

// Creator autocomplete: top hashtags matching the prefix being typed after '#'.
router.get(
  '/hashtags/suggest',
  requireAuth,
  h(async (req, res) => {
    const prefix = String(req.query.q || '')
      .toLowerCase()
      .replace(/^#/, '')
      .replace(/[^\p{L}\p{N}_]/gu, '')
      .slice(0, 40)
      .replace(/[\\%_]/g, (ch) => `\\${ch}`);
    const { rows } = await query(
      `SELECT tag, post_count FROM hashtags
       WHERE post_count > 0 AND tag LIKE $1 ESCAPE '\\'
       ORDER BY post_count DESC, tag ASC LIMIT 8`,
      [`${prefix}%`],
    );
    res.json({ items: rows.map((r) => ({ tag: r.tag, postCount: Number(r.post_count) })) });
  }),
);

// Hashtag chain: every post that used the tag, linked block-to-block by hash.
router.get(
  '/hashtags/:tag/chain',
  requireVerified,
  h(async (req, res) => {
    const tag = String(req.params.tag || '').toLowerCase().replace(/^#/, '').slice(0, 40);
    const { rows: tagRows } = await query('SELECT id, tag, post_count FROM hashtags WHERE tag = $1', [tag]);
    const hashtag = tagRows[0];
    if (!hashtag) throw new ApiError(404, 'HASHTAG_NOT_FOUND', 'No posts use this hashtag yet.');
    await ensureHashtagChainFor(hashtag.id, hashtag.tag);
    const allowAdult = await viewerAdultVisibility(req.user);
    const limit = clampInt(req.query.limit, 1, 100, 60);
    const { rows: blockRows } = await query(
      `SELECT seq, hash, prev_hash, post_id, user_id, created_at
       FROM hashtag_chain WHERE hashtag_id = $1 ORDER BY seq DESC LIMIT $2`,
      [hashtag.id, limit],
    );
    const ids = [...new Set(blockRows.map((row) => row.post_id))];
    const posts = new Map();
    if (ids.length) {
      const { rows: postRows } = await query(
        `${POST_SELECT} WHERE p.id = ANY($2::uuid[]) AND p.status = 'published' AND (p.is_adult = FALSE OR $3::boolean)`,
        [req.user.id, ids, allowAdult],
      );
      for (const row of postRows) posts.set(row.id, mapPost(row));
    }
    const { rows: aggRows } = await query(
      `SELECT COUNT(*)::int AS total,
              COUNT(*) FILTER (WHERE p.status = 'published')::int AS live_blocks,
              COUNT(DISTINCT hc.user_id) FILTER (WHERE p.status = 'published')::int AS creators
       FROM hashtag_chain hc LEFT JOIN posts p ON p.id = hc.post_id
       WHERE hc.hashtag_id = $1`,
      [hashtag.id],
    );
    const agg = aggRows[0] || {};
    const { rows: headRows } = await query(
      'SELECT seq, hash FROM hashtag_chain WHERE hashtag_id = $1 ORDER BY seq DESC LIMIT 1',
      [hashtag.id],
    );
    res.json({
      tag: hashtag.tag,
      postCount: Number(hashtag.post_count),
      chainLength: Number(agg.total || 0),
      liveBlocks: Number(agg.live_blocks || 0),
      creators: Number(agg.creators || 0),
      headHash: headRows[0]?.hash || GENESIS_HASH,
      blocks: blockRows.map((row) => ({
        seq: Number(row.seq),
        hash: row.hash,
        prevHash: row.prev_hash,
        createdAt: row.created_at,
        removed: !posts.has(row.post_id),
        post: posts.get(row.post_id) || null,
      })),
    });
  }),
);

router.get(
  '/posts/:id',
  requireVerified,
  h(async (req, res) => {
    const allowAdult = await viewerAdultVisibility(req.user);
    const found = await getPostById(req.params.id, req.user.id, allowAdult);
    if (!found) throw new ApiError(404, 'POST_NOT_FOUND', 'This video is unavailable.');
    res.json({ post: found.post });
  }),
);

router.post(
  '/posts/:id/view',
  requireVerified,
  h(async (req, res) => {
    // Real view counting: a member's play counts once, like Instagram/TikTok.
    // The same unique view pays verified creators a view-based CPM (self/live/sentinel views skipped).
    const result = await withTx(async (client) => {
      const { rows: inserted } = await client.query(
        `INSERT INTO post_views (post_id, user_id)
         SELECT p.id, $2::uuid FROM posts p WHERE p.id = $1::uuid AND p.status = 'published'
         ON CONFLICT DO NOTHING
         RETURNING post_id`,
        [req.params.id, req.user.id],
      );
      if (!inserted[0]) {
        const { rows } = await client.query('SELECT views FROM posts WHERE id = $1', [req.params.id]);
        return { views: Number(rows[0]?.views || 0) };
      }
      const { rows: updated } = await client.query(
        `UPDATE posts p SET views = p.views + 1
         FROM users author
         WHERE p.id = $1 AND author.id = p.user_id
         RETURNING p.views, p.id, p.type, p.user_id, author.monetization_verified, author.role, author.sentinel_role`,
        [req.params.id],
      );
      const post = updated[0];
      if (
        post
        && post.user_id !== req.user.id
        && post.type !== 'live'
        && !post.sentinel_role
        && !req.user.sentinel_role
        && (post.monetization_verified || isAdminRole(post.role))
      ) {
        const settings = await getPlatformSettings(client);
        const cpm = Number(settings.creator_cpm_efy ?? 1000);
        const perView = roundMoney(cpm / 1000);
        if (settings.creator_earnings_enabled && cpm > 0 && perView.gt(0)) {
          await creditWallet(client, {
            userId: post.user_id,
            amount: perView,
            type: 'creator_earning',
            counterpartyId: req.user.id,
            referenceType: 'post',
            referenceId: post.id,
            note: 'Creator earnings — unique view',
            meta: { views: Number(post.views), cpmEfy: cpm },
          });
        }
      }
      return { views: Number(post?.views || 0) };
    });
    res.json(result);
  }),
);

// A full watch teaches the feed: each completed view adds +1 affinity for that post's tags.
router.post(
  '/posts/:id/complete',
  requireVerified,
  h(async (req, res) => {
    const { rows: inserted } = await query(
      `INSERT INTO post_completions (post_id, user_id)
       SELECT p.id, $2::uuid FROM posts p WHERE p.id = $1::uuid AND p.status = 'published'
       ON CONFLICT DO NOTHING
       RETURNING post_id`,
      [req.params.id, req.user.id],
    );
    if (inserted[0]) {
      await query(
        `INSERT INTO hashtag_affinity (user_id, hashtag_id, score, updated_at)
         SELECT $2::uuid, ph.hashtag_id, 1, now() FROM post_hashtags ph WHERE ph.post_id = $1::uuid
         ON CONFLICT (user_id, hashtag_id)
         DO UPDATE SET score = LEAST(hashtag_affinity.score + 1, 20), updated_at = now()`,
        [req.params.id, req.user.id],
      );
    }
    const { rows: tagRows } = await query(
      `SELECT h.tag FROM post_hashtags ph JOIN hashtags h ON h.id = ph.hashtag_id WHERE ph.post_id = $1::uuid`,
      [req.params.id],
    );
    res.json({ ok: true, counted: Boolean(inserted[0]), hashtags: tagRows.map((row) => row.tag) });
  }),
);

async function replaceHashtags(client, postId, tags, userId = null, createdAt = new Date()) {
  const { rows: oldRows } = await client.query(
    `SELECT ph.hashtag_id, h.tag FROM post_hashtags ph JOIN hashtags h ON h.id = ph.hashtag_id WHERE ph.post_id = $1`,
    [postId],
  );
  const oldIds = new Set(oldRows.map((row) => row.hashtag_id));
  await client.query('DELETE FROM post_hashtags WHERE post_id = $1', [postId]);
  const touched = new Set(oldIds);
  for (const tag of tags) {
    const { rows } = await client.query(
      `INSERT INTO hashtags (tag) VALUES ($1)
       ON CONFLICT (tag) DO UPDATE SET tag = EXCLUDED.tag RETURNING id`,
      [tag],
    );
    const hashtagId = rows[0].id;
    await client.query(
      'INSERT INTO post_hashtags (post_id, hashtag_id) VALUES ($1,$2) ON CONFLICT DO NOTHING',
      [postId, hashtagId],
    );
    touched.add(hashtagId);
    // Editing a post to add a tag counts as a fresh chain block; existing tags keep their block.
    if (!oldIds.has(hashtagId)) {
      await appendHashtagChain(client, { hashtagId, tag, postId, userId, createdAt });
    }
  }
  for (const id of touched) {
    await client.query(
      `UPDATE hashtags SET post_count =
         (SELECT COUNT(*)::int FROM post_hashtags ph JOIN posts p ON p.id = ph.post_id
          WHERE ph.hashtag_id = $1 AND p.status = 'published') WHERE id = $1`,
      [id],
    );
  }
}

async function syncHashtags(client, postId, tags, userId = null, createdAt = new Date()) {
  const ids = [];
  for (const tag of tags) {
    const { rows } = await client.query(
      `INSERT INTO hashtags (tag) VALUES ($1)
       ON CONFLICT (tag) DO UPDATE SET tag = EXCLUDED.tag RETURNING id`,
      [tag],
    );
    const hashtagId = rows[0].id;
    ids.push(hashtagId);
    await client.query(
      'INSERT INTO post_hashtags (post_id, hashtag_id) VALUES ($1,$2) ON CONFLICT DO NOTHING',
      [postId, hashtagId],
    );
    await appendHashtagChain(client, { hashtagId, tag, postId, userId, createdAt });
  }
  for (const id of ids) {
    await client.query(
      `UPDATE hashtags SET post_count =
         (SELECT COUNT(*)::int FROM post_hashtags ph WHERE ph.hashtag_id = $1) WHERE id = $1`,
      [id],
    );
  }
}

const createSchema = z.object({
  type: z.enum(['reel', 'post', 'live']).optional(),
  caption: z.string().trim().max(2200).default(''),
  videoUrl: z.string().trim().max(2000).optional(),
  imageUrl: z.string().trim().max(2000).optional(),
  durationSeconds: z.coerce.number().int().min(0).max(600).optional(),
  aspect: z.enum(['9:16', '1:1', '16:9']).optional(),
});

router.post(
  '/posts/nsfw-report',
  requireVerified,
  h(async (req, res) => {
    const body = z
      .object({
        score: z.coerce.number().min(0).max(1),
        mediaKind: z.enum(['image', 'video']).optional(),
        fileName: z.string().trim().max(120).optional(),
      })
      .parse(req.body || {});
    const settings = await getPlatformSettings();
    if (!settings.adult_detection_enabled || body.score < NSFW_BLOCK_SCORE) {
      return res.json({ ok: true, recorded: false });
    }
    await query(
      `INSERT INTO moderation_flags (id, user_id, kind, score, media_kind, file_name)
       VALUES ($1, $2, 'nsfw_detected', $3, $4, $5)`,
      [uuid(), req.user.id, body.score, body.mediaKind || '', body.fileName || ''],
    );
    res.json({ ok: true, recorded: true });
  }),
);

router.post(
  '/posts',
  requireVerified,
  upload.fields([
    { name: 'video', maxCount: 1 },
    { name: 'image', maxCount: 1 },
    { name: 'images', maxCount: 15 },
    { name: 'thumbnail', maxCount: 1 },
  ]),
  h(async (req, res) => {
    const body = createSchema.parse(req.body || {});
    const type = body.type || 'reel';
    const isImagePost = type === 'post';
    const platformSettings = await getPlatformSettings();
    if (type === 'live') {
      if (!canGoLive(req.user, platformSettings)) {
        if (accessMode(platformSettings.live_access_mode) === 'stop') {
          throw new ApiError(403, 'LIVE_PAUSED', 'Live is temporarily paused by the Earnify admin team.');
        }
        throw new ApiError(403, 'LIVE_REQUIRES_VERIFICATION', 'Go Live is only available to verified (monetized) creators.');
      }
    } else {
      const uploadMode = accessMode(platformSettings.upload_access_mode);
      const staff = isAdminRole(req.user.role);
      if (uploadMode === 'stop' && !staff) {
        throw new ApiError(403, 'UPLOADS_PAUSED', 'Uploads are temporarily paused by the Earnify admin team.');
      }
      if (uploadMode !== 'on' && !staff) {
        const dailyLimit = Math.max(1, Number(platformSettings.daily_upload_limit ?? 2) || 2);
        const { rows: todayRows } = await query(
          `SELECT COUNT(*)::int AS c FROM posts
           WHERE user_id = $1 AND type IN ('reel', 'post')
             AND (created_at AT TIME ZONE 'UTC')::date = (now() AT TIME ZONE 'UTC')::date`,
          [req.user.id],
        );
        if (Number(todayRows[0]?.c || 0) >= dailyLimit) {
          throw new ApiError(403, 'DAILY_UPLOAD_LIMIT', `Today's ${dailyLimit} uploads are used up. Try again tomorrow — Live is still available.`);
        }
      }
    }
    const maxPhotosPerPost = Math.min(15, Math.max(1, Number(platformSettings.upload_photos_per_post ?? 15) || 15));
    const mediaFile = isImagePost ? req.files?.image?.[0] : req.files?.video?.[0];
    const imageFiles = isImagePost ? (req.files?.images || []).slice(0, maxPhotosPerPost) : [];
    const thumbFile = req.files?.thumbnail?.[0];
    const imageUrls = imageFiles.map((file) => `/uploads/${file.filename}`);
    if (!imageUrls.length && mediaFile) imageUrls.push(`/uploads/${mediaFile.filename}`);
    let mediaUrl = imageUrls[0]
      || (isImagePost ? body.imageUrl || body.videoUrl || '' : body.videoUrl || '');
    if (isImagePost && !imageUrls.length && mediaUrl) imageUrls.push(mediaUrl);
    if (!mediaUrl) {
      throw new ApiError(
        400,
        isImagePost ? 'IMAGE_REQUIRED' : 'VIDEO_REQUIRED',
        isImagePost ? 'Upload a photo or provide an image URL.' : 'Upload a video file or provide a video URL.',
      );
    }
    if (!/^(https?:\/\/|\/uploads\/)/.test(mediaUrl)) {
      throw new ApiError(400, 'INVALID_MEDIA_URL', 'Media URL must be an https URL or an uploaded file.');
    }
    const thumbnailUrl = isImagePost
      ? mediaUrl
      : thumbFile
        ? `/uploads/${thumbFile.filename}`
        : null;
    if (String(req.body.isAdult) === 'true') {
      throw new ApiError(400, 'ADULT_OPTION_REMOVED', 'Manual 18+ marking is no longer available. Content is checked automatically.');
    }
    const isAdult = false;
    const settings = await getPlatformSettings();
    const nsfwScore = Number(req.body.nsfwScore || 0);
    if (settings.adult_detection_enabled && Number.isFinite(nsfwScore) && nsfwScore >= NSFW_BLOCK_SCORE) {
      await query(
        `INSERT INTO moderation_flags (id, user_id, kind, score, media_kind, file_name)
         VALUES ($1, $2, 'nsfw_detected', $3, $4, $5)`,
        [
          uuid(),
          req.user.id,
          Math.min(nsfwScore, 1),
          isImagePost ? 'image' : 'video',
          String(mediaFile?.originalname || '').slice(0, 120),
        ],
      );
      throw new ApiError(422, 'NSFW_DETECTED', 'The 18+ detector blocked this upload. Remove the adult content and try again.');
    }
    const category = String(req.body.category || '').trim().slice(0, 40);
    const hideLikes = String(req.body.hideLikes) === 'true';
    const hideComments = String(req.body.hideComments) === 'true';
    const hideShares = String(req.body.hideShares) === 'true';
    const copyrightConfirmed = String(req.body.copyrightConfirmed) === 'true';
    let tags = [];
    try {
      const parsed = JSON.parse(req.body.tags || '[]');
      if (Array.isArray(parsed)) tags = parsed.map((t) => String(t).trim().slice(0, 32)).filter(Boolean);
    } catch {
      tags = String(req.body.tags || '')
        .split(',')
        .map((t) => t.trim().replace(/^#/, '').slice(0, 32))
        .filter(Boolean);
    }
    tags = [...new Set(tags)].slice(0, 5);
    const hashtags = parseHashtags(body.caption);
    const mentions = parseMentions(body.caption);
    const postId = uuid();
    const chainAt = new Date();

    await withTx(async (client) => {
      await client.query(
        `INSERT INTO posts
          (id, user_id, type, media_kind, caption, video_url, thumbnail_url, post_images, duration_seconds,
           is_adult, tags, mentions, live_viewers, views, category, hide_likes, hide_comments, hide_shares,
           copyright_confirmed, live_aspect, created_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21)`,
        [
          postId,
          req.user.id,
          type,
          isImagePost ? 'image' : 'video',
          body.caption,
          mediaUrl,
          thumbnailUrl,
          JSON.stringify(isImagePost ? imageUrls : []),
          isImagePost ? 0 : body.durationSeconds || 30,
          isAdult,
          JSON.stringify(tags),
          JSON.stringify(mentions),
          0,
          0,
          category,
          hideLikes,
          hideComments,
          hideShares,
          copyrightConfirmed,
          type === 'live' ? body.aspect || '9:16' : '9:16',
          chainAt,
        ],
      );
      await syncHashtags(client, postId, hashtags, req.user.id, chainAt);
      await client.query('UPDATE users SET xp = xp + 10 WHERE id = $1', [req.user.id]);
      await syncUserLevel(client, req.user.id);
    });

    const allowAdult = await viewerAdultVisibility(req.user);
    const found = await getPostById(postId, req.user.id, allowAdult);
    res.status(201).json({ post: found?.post });
  }),
);

router.delete(
  '/posts/:id',
  requireAuth,
  h(async (req, res) => {
    const { rows } = await query('SELECT * FROM posts WHERE id = $1', [req.params.id]);
    const post = rows[0];
    if (!post) throw new ApiError(404, 'POST_NOT_FOUND', 'Post not found.');
    if (post.user_id !== req.user.id && req.user.role !== 'SUPER_ADMIN') {
      throw new ApiError(403, 'FORBIDDEN', 'You can only delete your own posts.');
    }
    await withTx(async (client) => {
      await client.query("UPDATE posts SET status = 'removed' WHERE id = $1", [post.id]);
      const { rows: tagRows } = await client.query(
        'SELECT hashtag_id FROM post_hashtags WHERE post_id = $1',
        [post.id],
      );
      for (const row of tagRows) {
        await client.query(
          `UPDATE hashtags SET post_count =
             (SELECT COUNT(*)::int FROM post_hashtags ph JOIN posts p ON p.id = ph.post_id
              WHERE ph.hashtag_id = $1 AND p.status = 'published') WHERE id = $1`,
          [row.hashtag_id],
        );
      }
    });
    res.json({ ok: true });
  }),
);

const updateSchema = z.object({
  caption: z.string().trim().max(2200).optional(),
  tags: z.array(z.string().trim().max(32)).max(12).optional(),
});

router.patch(
  '/posts/:id',
  requireAuth,
  h(async (req, res) => {
    const body = updateSchema.parse(req.body || {});
    const { rows } = await query('SELECT * FROM posts WHERE id = $1', [req.params.id]);
    const post = rows[0];
    if (!post) throw new ApiError(404, 'POST_NOT_FOUND', 'Post not found.');
    if (post.user_id !== req.user.id && req.user.role !== 'SUPER_ADMIN') {
      throw new ApiError(403, 'FORBIDDEN', 'You can only edit your own posts.');
    }
    if (post.status !== 'published') throw new ApiError(400, 'POST_REMOVED', 'Removed posts cannot be edited.');
    const caption = body.caption ?? post.caption;
    const tags = body.tags ?? post.tags ?? [];
    const mentions = body.caption !== undefined ? parseMentions(caption) : post.mentions ?? [];
    await withTx(async (client) => {
      await client.query(
        'UPDATE posts SET caption = $2, tags = $3, mentions = $4 WHERE id = $1',
        [post.id, caption, JSON.stringify(tags), JSON.stringify(mentions)],
      );
      if (body.caption !== undefined) await replaceHashtags(client, post.id, parseHashtags(caption), post.user_id, new Date());
    });
    const allowAdult = await viewerAdultVisibility(req.user);
    const found = await getPostById(post.id, req.user.id, allowAdult);
    res.json({ post: found?.post });
  }),
);

router.get(
  '/posts/:id/media',
  requireAuth,
  h(async (req, res) => {
    const allowAdult = await viewerAdultVisibility(req.user);
    const { rows } = await query(
      "SELECT video_url, type FROM posts WHERE id = $1::uuid AND status = 'published' AND (is_adult = FALSE OR $2::boolean)",
      [req.params.id, allowAdult],
    );
    const row = rows[0];
    if (!row) throw new ApiError(404, 'POST_NOT_FOUND', 'Post not found.');
    if (row.type === 'post') throw new ApiError(400, 'NOT_A_VIDEO', 'This post has no video.');
    if (row.video_url.startsWith('/uploads/')) return res.redirect(302, row.video_url);
    if (!/^https?:\/\//.test(row.video_url)) {
      throw new ApiError(400, 'INVALID_MEDIA', 'Video source is not a URL.');
    }
    const upstream = await fetch(row.video_url, { redirect: 'follow', headers: { Accept: 'video/*' } });
    const contentType = upstream.headers.get('content-type') || 'video/mp4';
    if (!upstream.ok || !upstream.body || !contentType.startsWith('video/')) {
      throw new ApiError(502, 'MEDIA_UNAVAILABLE', 'The video source is unavailable right now.');
    }
    if (Number(upstream.headers.get('content-length') || 0) > 200 * 1024 * 1024) {
      throw new ApiError(413, 'MEDIA_TOO_LARGE', 'This video is too large to download.');
    }
    res.setHeader('Content-Type', contentType);
    res.setHeader('Cache-Control', 'private, max-age=3600');
    Readable.fromWeb(upstream.body).pipe(res);
  }),
);

router.get(
  '/posts/:id/reposters',
  requireVerified,
  h(async (req, res) => {
    const { rows: postRows } = await query("SELECT id FROM posts WHERE id = $1 AND status = 'published'", [
      req.params.id,
    ]);
    if (!postRows[0]) throw new ApiError(404, 'POST_NOT_FOUND', 'Post not found.');
    const { rows } = await query(
      `SELECT e.created_at AS reposted_at, u.id, u.username, u.display_name, u.avatar_url,
              u.avatar_color, u.account_type, u.monetization_verified,
              (SELECT COUNT(*)::int FROM follows f WHERE f.following_id = u.id) AS followers,
              EXISTS (SELECT 1 FROM follows f2 WHERE f2.follower_id = $2::uuid AND f2.following_id = u.id) AS is_following
       FROM post_engagements e JOIN users u ON u.id = e.user_id
       WHERE e.post_id = $1 AND e.kind = 'repost' AND u.status = 'active'
       ORDER BY e.created_at DESC LIMIT 60`,
      [req.params.id, req.user.id],
    );
    const { rows: countRows } = await query(
      "SELECT COUNT(*)::int AS c FROM post_engagements WHERE post_id = $1 AND kind = 'repost'",
      [req.params.id],
    );
    res.json({
      total: Number(countRows[0].c),
      items: rows.map((r) => ({
        id: r.id,
        username: r.username,
        displayName: r.display_name,
        avatarUrl: r.avatar_url,
        avatarColor: r.avatar_color,
        accountType: r.account_type,
        monetizationVerified: r.monetization_verified,
        followers: Number(r.followers),
        isFollowing: Boolean(r.is_following),
        repostedAt: r.reposted_at,
      })),
    });
  }),
);

async function toggleEngagement(req, res, kind) {
  const { rows: postRows } = await query(
    "SELECT id, user_id FROM posts WHERE id = $1 AND status = 'published'",
    [req.params.id],
  );
  if (!postRows[0]) throw new ApiError(404, 'POST_NOT_FOUND', 'Post not found.');
  const { rows: existing } = await query(
    'SELECT id FROM post_engagements WHERE post_id = $1 AND user_id = $2 AND kind = $3',
    [req.params.id, req.user.id, kind],
  );
  let active;
  if (existing[0]) {
    await query('DELETE FROM post_engagements WHERE id = $1', [existing[0].id]);
    active = false;
  } else {
    await query(
      'INSERT INTO post_engagements (id, post_id, user_id, kind) VALUES ($1,$2,$3,$4)',
      [uuid(), req.params.id, req.user.id, kind],
    );
    active = true;
  }
  if (kind === 'like' && active) {
    try {
      const settings = await getPlatformSettings();
      const selfAction = postRows[0].user_id === req.user.id;
      if (!selfAction || settings.fake_gate_enabled === false) {
        await recordDailyTask({ query }, req.user.id, 'like', req.params.id);
      }
    } catch (error) {
      console.warn('[daily-tasks] like:', error.message);
    }
  }
  const { rows: counts } = await query(
    'SELECT COUNT(*)::int AS c FROM post_engagements WHERE post_id = $1 AND kind = $2',
    [req.params.id, kind],
  );
  res.json({ active, count: Number(counts[0].c) });
}

router.post('/posts/:id/like', requireVerified, h((req, res) => toggleEngagement(req, res, 'like')));
router.post('/posts/:id/save', requireVerified, h((req, res) => toggleEngagement(req, res, 'save')));
router.post('/posts/:id/repost', requireVerified, h((req, res) => toggleEngagement(req, res, 'repost')));

router.post(
  '/posts/:id/share',
  requireVerified,
  h(async (req, res) => {
    const { rows } = await query(
      "UPDATE posts SET shares = shares + 1 WHERE id = $1 AND status = 'published' RETURNING shares",
      [req.params.id],
    );
    if (!rows[0]) throw new ApiError(404, 'POST_NOT_FOUND', 'Post not found.');
    res.json({ shares: Number(rows[0].shares) });
  }),
);

router.get(
  '/posts/:id/comments',
  requireVerified,
  h(async (req, res) => {
    const { rows } = await query(
      `SELECT c.*, u.username, u.display_name, u.avatar_url, u.avatar_color, u.monetization_verified
       FROM comments c JOIN users u ON u.id = c.user_id
       WHERE c.post_id = $1
       ORDER BY c.created_at ASC`,
      [req.params.id],
    );
    const all = rows.map(mapComment);
    const byId = new Map(all.map((c) => [c.id, c]));
    const roots = [];
    for (const comment of all) {
      if (comment.parentId && byId.has(comment.parentId)) {
        byId.get(comment.parentId).replies.push(comment);
      } else {
        roots.push(comment);
      }
    }
    roots.sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
    res.json({ items: roots, count: all.length });
  }),
);

router.post(
  '/posts/:id/comments',
  requireVerified,
  h(async (req, res) => {
    const body = z
      .object({ body: z.string().trim().min(1).max(800), parentId: z.string().uuid().nullable().optional() })
      .parse(req.body);
    const { rows: postRows } = await query(
      `SELECT p.id, p.user_id, COALESCE(us.who_can_comment, 'everyone') AS who_can_comment
       FROM posts p LEFT JOIN user_settings us ON us.user_id = p.user_id
       WHERE p.id = $1 AND p.status = 'published'`,
      [req.params.id],
    );
    if (!postRows[0]) throw new ApiError(404, 'POST_NOT_FOUND', 'Post not found.');
    if (postRows[0].user_id !== req.user.id && postRows[0].who_can_comment !== 'everyone') {
      if (postRows[0].who_can_comment === 'nobody') {
        throw new ApiError(403, 'COMMENTS_CLOSED', 'Comments are turned off for this post.');
      }
      const { rows: follows } = await query(
        'SELECT 1 FROM follows WHERE follower_id = $1 AND following_id = $2',
        [req.user.id, postRows[0].user_id],
      );
      if (!follows[0]) throw new ApiError(403, 'COMMENTS_FOLLOWERS_ONLY', 'Only followers can comment on this post.');
    }
    if (body.parentId) {
      const { rows: parent } = await query('SELECT id FROM comments WHERE id = $1 AND post_id = $2', [
        body.parentId,
        req.params.id,
      ]);
      if (!parent[0]) throw new ApiError(400, 'INVALID_PARENT', 'The comment you replied to no longer exists.');
    }
    const id = uuid();
    await query(
      `INSERT INTO comments (id, post_id, user_id, parent_id, body) VALUES ($1,$2,$3,$4,$5)`,
      [id, req.params.id, req.user.id, body.parentId || null, body.body],
    );
    const { rows } = await query(
      `SELECT c.*, u.username, u.display_name, u.avatar_url, u.avatar_color, u.monetization_verified
       FROM comments c JOIN users u ON u.id = c.user_id WHERE c.id = $1`,
      [id],
    );
    const { rows: countRows } = await query('SELECT COUNT(*)::int AS c FROM comments WHERE post_id = $1', [
      req.params.id,
    ]);
    try {
      const settings = await getPlatformSettings();
      const selfComment = postRows[0].user_id === req.user.id;
      if (!selfComment || settings.fake_gate_enabled === false) {
        await recordDailyTask({ query }, req.user.id, 'comment', id);
      }
    } catch (error) {
      console.warn('[daily-tasks] comment:', error.message);
    }
    res.status(201).json({ comment: mapComment(rows[0]), count: Number(countRows[0].c) });
  }),
);

router.post(
  '/posts/:id/thumbnail',
  requireVerified,
  uploadImage.single('image'),
  h(async (req, res) => {
    if (!req.file) throw new ApiError(400, 'NO_FILE', 'A thumbnail image is required.');
    const url = `/uploads/${req.file.filename}`;
    const { rows: owned } = await query(
      'SELECT id, thumbnail_url FROM posts WHERE id = $1 AND user_id = $2',
      [req.params.id, req.user.id],
    );
    if (!owned[0]) throw new ApiError(404, 'POST_NOT_FOUND', 'Post not found.');
    if (owned[0].thumbnail_url) {
      res.json({ thumbnailUrl: owned[0].thumbnail_url });
      return;
    }
    await query('UPDATE posts SET thumbnail_url = $2 WHERE id = $1', [req.params.id, url]);
    res.status(201).json({ thumbnailUrl: url });
  }),
);

export default router;
