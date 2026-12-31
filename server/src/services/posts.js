import { query } from '../db.js';
import { POST_SELECT, mapPost } from './serializers.js';

export async function listPosts({
  viewerId,
  allowAdult = false,
  userId = null,
  followingOf = null,
  search = null,
  category = null,
  engagedBy = null,
  engagementKind = null,
  excludeId = null,
  order = 'recent',
  limit = 8,
  offset = 0,
  excludeStaff = false,
  officialOnly = false,
  types = null,
  excludeSeenBy = null,
  seed = null,
}) {
  const params = [viewerId, allowAdult];
  const conditions = [
    "p.status = 'published'",
    '(p.is_adult = FALSE OR $2::boolean)',
  ];
  const p = (value) => {
    params.push(value);
    return `$${params.length}`;
  };

  if (types && types.length) {
    params.push(types);
    conditions.push(`p.type = ANY($${params.length}::text[])`);
  } else if (!types) {
    conditions.push("p.type = 'reel'");
  }

  if (officialOnly) conditions.push("u.role <> 'USER'");
  if (excludeStaff) conditions.push("u.role = 'USER'");
  if (excludeSeenBy) {
    conditions.push(
      `NOT EXISTS (SELECT 1 FROM post_views pv WHERE pv.post_id = p.id AND pv.user_id = ${p(excludeSeenBy)}::uuid)`,
    );
  }

  if (userId) conditions.push(`p.user_id = ${p(userId)}::uuid`);
  if (followingOf) {
    conditions.push(
      `EXISTS (SELECT 1 FROM follows f WHERE f.follower_id = ${p(followingOf)}::uuid AND f.following_id = p.user_id)`,
    );
  }
  if (excludeId) conditions.push(`p.id <> ${p(excludeId)}::uuid`);
  if (search) {
    const like = p(`%${String(search).toLowerCase()}%`);
    const bareLike = p(`%${String(search).toLowerCase().replace(/^@/, '')}%`);
    conditions.push(`(
      LOWER(p.caption) LIKE ${like}
      OR LOWER(u.username) LIKE ${bareLike}
      OR LOWER(u.display_name) LIKE ${like}
      OR u.user_code::text LIKE ${like}
      OR EXISTS (
        SELECT 1 FROM post_hashtags ph JOIN hashtags h ON h.id = ph.hashtag_id
        WHERE ph.post_id = p.id AND h.tag LIKE ${like}
      )
    )`);
  }
  if (category) {
    const tag = p(String(category).toLowerCase());
    conditions.push(`EXISTS (
      SELECT 1 FROM post_hashtags ph JOIN hashtags h ON h.id = ph.hashtag_id
      WHERE ph.post_id = p.id AND h.tag = ${tag}
    )`);
  }
  if (engagedBy && engagementKind) {
    const uid = p(engagedBy);
    const kind = p(engagementKind);
    conditions.push(`EXISTS (
      SELECT 1 FROM post_engagements pe
      WHERE pe.post_id = p.id AND pe.user_id = ${uid}::uuid AND pe.kind = ${kind}
    )`);
  }

  let orderBy = 'p.created_at DESC';
  if (order === 'foryou') {
    // Short-video style ranking (Instagram/YouTube/TikTok-inspired):
    // weighted engagement * freshness decay, view velocity, cold-start exploration,
    // follow + taste affinity boosts, a seen penalty and light randomised exploration.
    // Weights are admin-adjustable in Engine controls (platform_settings.algo_*).
    const { rows: cfgRows } = await query('SELECT * FROM platform_settings WHERE id = 1');
    const cfg = cfgRows[0] || {};
    const num = (value, fallback) => {
      const n = Number(value);
      return Number.isFinite(n) ? n : fallback;
    };
    const wLike = p(num(cfg.algo_like_weight, 6));
    const wComment = p(num(cfg.algo_comment_weight, 30));
    const wRepost = p(num(cfg.algo_repost_weight, 35));
    const wShare = p(num(cfg.algo_share_weight, 40));
    const wSave = p(num(cfg.algo_save_weight, 45));
    const wView = p(num(cfg.algo_view_weight, 25));
    const freshHours = p(num(cfg.algo_freshness_hours, 48));
    const velWeight = p(num(cfg.algo_velocity_weight, 0.5));
    const velCap = p(num(cfg.algo_velocity_cap, 100000));
    const coldBoost = p(num(cfg.algo_cold_boost, 150));
    const coldHours = p(num(cfg.algo_cold_hours, 48));
    const coldViews = p(num(cfg.algo_cold_views, 300));
    const followBoost = p(num(cfg.algo_follow_boost, 2));
    const tasteBoost = p(num(cfg.algo_taste_boost, 1.4));
    const hashtagBoost = p(num(cfg.algo_hashtag_boost, 1.15));
    const seenPenalty = p(num(cfg.algo_seen_penalty, 0.3));
    const randMin = p(num(cfg.algo_random_min, 0.85));
    const randMax = p(num(cfg.algo_random_max, 1.15));
    const vipBoost = p(num(cfg.algo_vip_boost, 4));
    const hours = 'GREATEST(EXTRACT(EPOCH FROM (now() - p.created_at)) / 3600, 0)';
    orderBy = `(
      (
        (SELECT COUNT(*)::int FROM post_engagements e WHERE e.post_id = p.id AND e.kind = 'like') * ${wLike}::float
        + (SELECT COUNT(*)::int FROM comments c WHERE c.post_id = p.id) * ${wComment}::float
        + (SELECT COUNT(*)::int FROM post_engagements e WHERE e.post_id = p.id AND e.kind = 'repost') * ${wRepost}::float
        + (SELECT COUNT(*)::int FROM post_engagements e WHERE e.post_id = p.id AND e.kind = 'save') * ${wSave}::float
        + p.shares * ${wShare}::float
        + LN(1 + p.views) * ${wView}::float
      ) * (0.5 + 0.5 * EXP(-${hours} / ${freshHours}::float))
      + LEAST(p.views::float, ${velCap}::float) / GREATEST(${hours}, 1) * ${velWeight}::float
      + CASE WHEN ${hours} < ${coldHours}::float AND p.views < ${coldViews}::float
             THEN ${coldBoost}::float * (1 - ${hours} / ${coldHours}::float) ELSE 0 END
    )
    * CASE WHEN EXISTS (
        SELECT 1 FROM follows f WHERE f.follower_id = $1::uuid AND f.following_id = p.user_id
      ) THEN ${followBoost}::float ELSE 1.0 END
    * CASE WHEN $1::uuid IS NOT NULL AND EXISTS (
        SELECT 1 FROM post_engagements pa JOIN posts p2 ON p2.id = pa.post_id
        WHERE pa.user_id = $1::uuid AND p2.user_id = p.user_id
      ) THEN ${tasteBoost}::float ELSE 1.0 END
    * CASE WHEN $1::uuid IS NOT NULL AND EXISTS (
        SELECT 1 FROM post_hashtags mine
        JOIN post_hashtags theirs ON theirs.hashtag_id = mine.hashtag_id AND theirs.post_id = p.id
        JOIN post_engagements pe ON pe.post_id = mine.post_id AND pe.user_id = $1::uuid
        WHERE mine.post_id <> p.id
      ) THEN GREATEST(${hashtagBoost}::float, 1.0) ELSE 1.0 END
    * CASE WHEN $1::uuid IS NOT NULL THEN (
        1.0 + (GREATEST(${hashtagBoost}::float, 1.0) - 1.0) * LEAST(4.0, COALESCE((
          SELECT SUM(ha.score) FROM post_hashtags ph
          JOIN hashtag_affinity ha ON ha.hashtag_id = ph.hashtag_id AND ha.user_id = $1::uuid
          WHERE ph.post_id = p.id
        ), 0)::float)
      ) ELSE 1.0 END
    * CASE WHEN $1::uuid IS NOT NULL AND EXISTS (
        SELECT 1 FROM post_views pv WHERE pv.post_id = p.id AND pv.user_id = $1::uuid
      ) THEN ${seenPenalty}::float ELSE 1.0 END
    * CASE WHEN u.is_vip THEN ${vipBoost}::float ELSE 1.0 END
    * (${randMin}::float + ${
      seed
        ? `(('x' || substr(md5(p.id::text || ${p(String(seed))}), 1, 6))::bit(24)::int::float / 16777216.0)`
        : 'random()'
    } * (${randMax}::float - ${randMin}::float))
    DESC, p.created_at DESC, p.id`;
  }
  if (order === 'trending') {
    // Explore: recent engagement velocity beats all-time totals, with age decay.
    orderBy = `(
      (
        (SELECT COUNT(*)::int FROM post_engagements e WHERE e.post_id = p.id AND e.kind = 'like') * 5.0
        + (SELECT COUNT(*)::int FROM comments c WHERE c.post_id = p.id) * 25.0
        + (SELECT COUNT(*)::int FROM post_engagements e WHERE e.post_id = p.id AND e.kind = 'repost') * 30.0
        + (SELECT COUNT(*)::int FROM post_engagements e WHERE e.post_id = p.id AND e.kind = 'save') * 35.0
        + p.shares * 30.0
        + p.views * 0.25
        + (SELECT COUNT(*)::int FROM post_views pv
           WHERE pv.post_id = p.id AND pv.created_at > now() - INTERVAL '7 days') * 10.0
      ) * POWER(GREATEST(EXTRACT(EPOCH FROM (now() - p.created_at)) / 86400, 0) + 2, -0.9)
    ) DESC, p.created_at DESC, p.id`;
  }
  if (order === 'oldest') orderBy = 'p.created_at ASC';
  if (order === 'random') orderBy = 'random()';
  if (engagedBy && engagementKind) {
    orderBy = `(SELECT MAX(pe.created_at) FROM post_engagements pe
                WHERE pe.post_id = p.id AND pe.user_id = $${params.length - 1}::uuid
                AND pe.kind = $${params.length}) DESC`;
  }

  params.push(limit + 1, offset);
  const { rows } = await query(
    `${POST_SELECT}
     WHERE ${conditions.join(' AND ')}
     ORDER BY ${orderBy}
     LIMIT $${params.length - 1} OFFSET $${params.length}`,
    params,
  );
  const hasMore = rows.length > limit;
  let items = rows.slice(0, limit).map(mapPost);
  if (order === 'foryou' && items.length > 2) items = spreadAuthors(items);
  return { items, hasMore };
}

// Keep a single creator from owning adjacent slots in the ranked feed.
function spreadAuthors(items) {
  const pool = [...items];
  const out = [];
  while (pool.length) {
    const lastAuthor = out[out.length - 1]?.author.id;
    let index = pool.findIndex((post) => post.author.id !== lastAuthor);
    if (index === -1) index = 0;
    out.push(pool.splice(index, 1)[0]);
  }
  return out;
}

export async function getPostById(postId, viewerId, allowAdult = false) {
  const { rows } = await query(
    `${POST_SELECT} WHERE p.id = $2::uuid AND p.status = 'published' AND (p.is_adult = FALSE OR $3::boolean)`,
    [viewerId, postId, allowAdult],
  );
  if (!rows[0]) return null;
  return { raw: rows[0], post: mapPost(rows[0]) };
}

export async function viewerAdultVisibility(user) {
  const { rows } = await query('SELECT adult_blocker_enabled FROM platform_settings WHERE id = 1');
  const blocker = Boolean(rows[0]?.adult_blocker_enabled);
  return !blocker && Boolean(user?.allow_adult_content);
}
