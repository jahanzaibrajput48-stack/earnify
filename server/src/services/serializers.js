export function mapPost(row) {
  if (!row) return null;
  return {
    id: row.id,
    type: row.type,
    mediaKind: row.media_kind || (row.type === 'post' ? 'image' : 'video'),
    caption: row.caption,
    videoUrl: row.video_url,
    thumbnailUrl: row.thumbnail_url,
    images: Array.isArray(row.post_images) ? row.post_images : [],
    durationSeconds: row.duration_seconds,
    isAdult: row.is_adult,
    category: row.category || '',
    hideLikes: Boolean(row.hide_likes),
    hideComments: Boolean(row.hide_comments),
    hideShares: Boolean(row.hide_shares),
    copyrightConfirmed: Boolean(row.copyright_confirmed),
    live: row.type === 'live',
    liveViewers: Number(row.live_viewers || 0),
    liveLikes: Number(row.live_likes || 0),
    liveFilter: row.live_filter || '',
    liveAspect: row.live_aspect || '9:16',
    liveEndedAt: row.live_ended_at || null,
    views: Number(row.views || 0),
    shares: Number(row.shares || 0),
    tags: row.tags || [],
    mentions: row.mentions || [],
    hashtags: row.hashtag_list || [],
    createdAt: row.created_at,
    author: {
      id: row.user_id,
      username: row.username,
      displayName: row.display_name,
      avatarUrl: row.avatar_url,
      avatarColor: row.avatar_color,
      accountType: row.account_type,
      role: row.author_role,
      monetizationVerified: Boolean(row.monetization_verified || (row.author_role && row.author_role !== 'USER')),
      livePostId: row.author_live_id || null,
      levelName: row.level_name,
      levelColor: row.level_color,
    },
    stats: {
      likes: Number(row.like_count || 0),
      comments: Number(row.comment_count || 0),
      reposts: Number(row.repost_count || 0),
      saves: Number(row.save_count || 0),
    },
    viewer: {
      liked: Boolean(row.viewer_liked),
      saved: Boolean(row.viewer_saved),
      reposted: Boolean(row.viewer_reposted),
      following: Boolean(row.viewer_follows),
    },
  };
}

export const POST_SELECT = `
  SELECT p.*,
         u.username, u.display_name, u.avatar_url, u.avatar_color, u.account_type,
         u.role AS author_role, u.monetization_verified,
         l.name AS level_name, l.badge_color AS level_color,
         (SELECT COUNT(*)::int FROM post_engagements e WHERE e.post_id = p.id AND e.kind = 'like') AS like_count,
         (SELECT COUNT(*)::int FROM post_engagements e WHERE e.post_id = p.id AND e.kind = 'repost') AS repost_count,
         (SELECT COUNT(*)::int FROM post_engagements e WHERE e.post_id = p.id AND e.kind = 'save') AS save_count,
         (SELECT COUNT(*)::int FROM comments c WHERE c.post_id = p.id) AS comment_count,
         EXISTS (SELECT 1 FROM post_engagements e WHERE e.post_id = p.id AND e.user_id = $1::uuid AND e.kind = 'like') AS viewer_liked,
         EXISTS (SELECT 1 FROM post_engagements e WHERE e.post_id = p.id AND e.user_id = $1::uuid AND e.kind = 'save') AS viewer_saved,
         EXISTS (SELECT 1 FROM post_engagements e WHERE e.post_id = p.id AND e.user_id = $1::uuid AND e.kind = 'repost') AS viewer_reposted,
         EXISTS (SELECT 1 FROM follows f WHERE f.follower_id = $1::uuid AND f.following_id = p.user_id) AS viewer_follows,
         (SELECT lp.id FROM posts lp
           WHERE lp.user_id = p.user_id AND lp.type = 'live' AND lp.status = 'published'
             AND lp.live_ended_at IS NULL
           ORDER BY lp.created_at DESC LIMIT 1) AS author_live_id,
         COALESCE((SELECT json_agg(h.tag ORDER BY h.tag) FROM post_hashtags ph JOIN hashtags h ON h.id = ph.hashtag_id WHERE ph.post_id = p.id)::jsonb, '[]'::jsonb) AS hashtag_list
  FROM posts p
  JOIN users u ON u.id = p.user_id
  LEFT JOIN user_levels l ON l.id = u.level_id
`;

export function mapComment(row) {
  return {
    id: row.id,
    postId: row.post_id,
    parentId: row.parent_id,
    body: row.body,
    createdAt: row.created_at,
    author: {
      id: row.user_id,
      username: row.username,
      displayName: row.display_name,
      avatarUrl: row.avatar_url,
      avatarColor: row.avatar_color,
      monetizationVerified: row.monetization_verified,
    },
    replies: [],
  };
}

export function mapAd(row, engagement = null, feePercent = 0, timerSeconds = null) {
  const reward = String(row.reward_efy);
  const effectiveFee = row.platform_fee_percent ?? feePercent;
  const net = (Number(reward) * (1 - Number(effectiveFee) / 100)).toFixed(8);
  return {
    id: row.id,
    title: row.title,
    advertiser: row.advertiser,
    description: row.description,
    videoUrl: row.video_url,
    thumbnailUrl: row.thumbnail_url,
    ctaUrl: row.cta_url,
    phase: row.phase,
    placement: row.placement,
    reward,
    feePercent: Number(effectiveFee),
    netReward: net,
    timerSeconds: Number(timerSeconds) > 0 ? Number(timerSeconds) : Number(row.avg_timer_seconds),
    dailyQuotaPerUser: row.daily_quota_per_user,
    streakRule: row.streak_rule,
    views: Number(row.views || 0),
    clicks: Number(row.clicks || 0),
    budgetCap: row.budget_cap,
    spend: row.spend,
    status: row.status,
    network: row.network || null,
    engagementId: engagement?.id || null,
  };
}
