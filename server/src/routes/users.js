import fs from 'node:fs/promises';
import path from 'node:path';
import { Router } from 'express';
import bcrypt from 'bcryptjs';
import { z } from 'zod';
import { query } from '../db.js';
import { UPLOAD_DIR } from '../config.js';
import { deleteMediaByUrl } from '../services/storage.js';
import { clearAuthCache, clearAuthCookie, requireAuth, requireVerified } from '../middleware/auth.js';
import { isOfficialAdmin } from '../middleware/rbac.js';
import { uploadImage } from '../middleware/upload.js';
import { listPosts, viewerAdultVisibility } from '../services/posts.js';
import { accessMode, getPlatformSettings } from '../services/economy.js';
import { recordDailyTask } from '../services/daily-tasks.js';
import { getUserLevelStats, loadLevels, summarizeLevel } from '../services/levels.js';
import { ApiError, h, isAdminRole, isValidUsername, normalizeUsername, uuid } from '../utils.js';

const router = Router();

const mediaUrl = z
  .union([z.string().trim().max(500), z.null()])
  .refine((value) => value === null || value === '' || /^(https?:\/\/|\/uploads\/)/.test(value), {
    message: 'Use an https URL or an uploaded image.',
  });

const websiteUrl = z
  .string()
  .trim()
  .max(200)
  .refine((value) => value === '' || /^(https?:\/\/)[^\s]+$/i.test(value), {
    message: 'Links must start with http:// or https://',
  });

const USER_SUMMARY = `
  SELECT u.id, u.username, u.display_name, u.avatar_url, u.avatar_color, u.account_type,
         u.monetization_verified, u.bio,
         l.name AS level_name, l.badge_color AS level_color,
         (SELECT COUNT(*)::int FROM follows f WHERE f.following_id = u.id) AS followers,
         EXISTS (SELECT 1 FROM follows f2 WHERE f2.follower_id = $1::uuid AND f2.following_id = u.id) AS is_following
  FROM users u
  LEFT JOIN user_levels l ON l.id = u.level_id
`;

function summary(row) {
  return {
    id: row.id,
    username: row.username,
    displayName: row.display_name,
    avatarUrl: row.avatar_url,
    avatarColor: row.avatar_color,
    accountType: row.account_type,
    monetizationVerified: row.monetization_verified,
    bio: row.bio,
    level: row.level_name ? { name: row.level_name, badgeColor: row.level_color } : null,
    followers: Number(row.followers || 0),
    isFollowing: Boolean(row.is_following),
  };
}

router.get(
  '/users',
  requireVerified,
  h(async (req, res) => {
    const search = String(req.query.search || '').trim().slice(0, 50);
    const params = [req.user.id];
    let filter = "u.status = 'active' AND u.sentinel_role IS NULL AND u.id <> $1::uuid";
    if (search) {
      params.push(`%${search.toLowerCase()}%`);
      filter += ` AND (LOWER(u.username) LIKE $2 OR LOWER(u.display_name) LIKE $2 OR u.user_code::text LIKE $2)`;
    }
    params.push(Math.min(20, Math.max(1, Number(req.query.limit) || 10)));
    const { rows } = await query(
      `${USER_SUMMARY} WHERE ${filter} ORDER BY followers DESC, u.created_at DESC LIMIT $${params.length}`,
      params,
    );
    res.json({ items: rows.map(summary) });
  }),
);

router.patch(
  '/users/me',
  requireAuth,
  h(async (req, res) => {
    const body = z
      .object({
        displayName: z.string().trim().min(2).max(60).optional(),
        bio: z.string().trim().max(280).optional(),
        website: websiteUrl.optional(),
        avatarUrl: mediaUrl.optional(),
        bannerUrl: mediaUrl.optional(),
      })
      .parse(req.body);
    const sets = [];
    const params = [];
    const add = (column, value) => {
      params.push(value);
      sets.push(`${column} = $${params.length}`);
    };
    if (body.displayName !== undefined) add('display_name', body.displayName);
    if (body.bio !== undefined) add('bio', body.bio);
    if (body.website !== undefined) add('website', body.website);
    if (body.avatarUrl !== undefined) add('avatar_url', body.avatarUrl || null);
    if (body.bannerUrl !== undefined) add('banner_url', body.bannerUrl || null);
    if (!sets.length) throw new ApiError(400, 'NO_CHANGES', 'Nothing to update.');
    params.push(req.user.id);
    const { rows } = await query(
      `UPDATE users SET ${sets.join(', ')} WHERE id = $${params.length}
       RETURNING id, username, display_name, bio, website, avatar_url, banner_url`,
      params,
    );
    const row = rows[0];
    res.json({
      ok: true,
      profile: {
        id: row.id,
        username: row.username,
        displayName: row.display_name,
        bio: row.bio,
        website: row.website,
        avatarUrl: row.avatar_url,
        bannerUrl: row.banner_url,
      },
    });
  }),
);

router.post(
  '/users/me/media',
  requireAuth,
  uploadImage.single('image'),
  h(async (req, res) => {
    if (!req.file) throw new ApiError(400, 'NO_FILE', 'Choose an image to upload.');
    const kind = req.body?.kind === 'banner' ? 'banner' : 'avatar';
    const column = kind === 'banner' ? 'banner_url' : 'avatar_url';
    const url = `/uploads/${req.file.filename}`;
    await query(`UPDATE users SET ${column} = $2 WHERE id = $1`, [req.user.id, url]);
    res.status(201).json({ kind, url });
  }),
);

router.patch(
  '/users/me/username',
  requireVerified,
  h(async (req, res) => {
    const { username } = z.object({ username: z.string().trim().min(3).max(24) }).parse(req.body);
    const target = normalizeUsername(username);
    if (!isValidUsername(target)) {
      throw new ApiError(400, 'INVALID_USERNAME', 'Use 3–24 lowercase letters, numbers or underscores.');
    }
    if (target === req.user.username) return res.json({ ok: true, username: target });
    const { rows: taken } = await query('SELECT 1 FROM users WHERE username = $1 LIMIT 1', [target]);
    if (taken[0]) throw new ApiError(409, 'USERNAME_TAKEN', `“${target}” is already taken. Try another.`);
    await query('UPDATE users SET username = $2 WHERE id = $1', [req.user.id, target]);
    res.json({ ok: true, username: target });
  }),
);

router.get(
  '/users/onboarding-follows',
  requireVerified,
  h(async (req, res) => {
    const { rows } = await query(
      `${USER_SUMMARY}
       WHERE u.status = 'active' AND u.sentinel_role IS NULL AND u.id <> $1::uuid
       ORDER BY (u.username = 'earnify') DESC, followers DESC, u.created_at ASC
       LIMIT 8`,
      [req.user.id],
    );
    res.json({ items: rows.map(summary) });
  }),
);

function mapCreatorApplication(row) {
  return {
    id: row.id,
    status: row.status,
    fullName: row.full_name,
    category: row.category,
    socialLink: row.social_link,
    audience: row.audience,
    pitch: row.pitch,
    note: row.review_note,
    reviewedAt: row.reviewed_at,
    createdAt: row.created_at,
    user: {
      id: row.user_id,
      username: row.username,
      displayName: row.display_name,
      avatarUrl: row.avatar_url,
      avatarColor: row.avatar_color,
      accountType: row.account_type,
      monetizationVerified: row.monetization_verified,
    },
  };
}

const creatorApplicationSchema = z.object({
  fullName: z.string().trim().min(2).max(80),
  category: z.string().trim().min(2).max(40),
  socialLink: z
    .string()
    .trim()
    .max(220)
    .refine((value) => value === '' || /^https?:\/\/[^\s]+$/i.test(value), {
      message: 'Add a full https link to your main channel.',
    }),
  audience: z.string().trim().max(120).default(''),
  pitch: z.string().trim().min(20).max(800),
});

async function creatorTotals(userId) {
  const { rows } = await query(
    `SELECT
       COALESCE(SUM(p.views), 0)::bigint AS views,
       (SELECT COUNT(*)::int FROM post_engagements e JOIN posts p2 ON p2.id = e.post_id
         WHERE p2.user_id = $1 AND p2.status = 'published' AND e.kind = 'like') AS likes,
       (SELECT COUNT(*)::int FROM follows f WHERE f.following_id = $1) AS followers,
       (SELECT COUNT(*)::int FROM referrals r
         WHERE r.referrer_id = $1 AND r.status = 'completed') AS referrals
     FROM posts p WHERE p.user_id = $1 AND p.status = 'published'`,
    [userId],
  );
  return {
    views: Number(rows[0]?.views || 0),
    likes: Number(rows[0]?.likes || 0),
    followers: Number(rows[0]?.followers || 0),
    referrals: Number(rows[0]?.referrals || 0),
  };
}

router.get(
  '/users/me/creator-application',
  requireAuth,
  h(async (req, res) => {
    const [{ rows }, settings, totals] = await Promise.all([
      query(
        `SELECT ca.*, u.username, u.display_name, u.avatar_url, u.avatar_color, u.account_type,
                u.monetization_verified
         FROM creator_applications ca JOIN users u ON u.id = ca.user_id
         WHERE ca.user_id = $1 ORDER BY ca.created_at DESC LIMIT 1`,
        [req.user.id],
      ),
      getPlatformSettings(),
      creatorTotals(req.user.id),
    ]);
    const minViews = Number(settings.creator_min_views ?? 1000);
    const minLikes = Number(settings.creator_min_likes ?? 50);
    const minFollowers = Number(settings.creator_min_followers ?? 100);
    const minReferrals = Number(settings.creator_min_referrals ?? 5);
    const verificationMode = accessMode(settings.creator_verification_mode);
    const meetsRequirements =
      totals.views >= minViews &&
      totals.likes >= minLikes &&
      totals.followers >= minFollowers &&
      totals.referrals >= minReferrals;
    res.json({
      monetizationVerified: Boolean(req.user.monetization_verified || isAdminRole(req.user.role)),
      verificationMode,
      application: rows[0] ? mapCreatorApplication(rows[0]) : null,
      requirements: { minViews, minLikes, minFollowers, minReferrals },
      totals,
      eligible: verificationMode === 'on' ? true : verificationMode === 'stop' ? false : meetsRequirements,
    });
  }),
);

router.post(
  '/users/me/creator-application',
  requireVerified,
  h(async (req, res) => {
    const body = creatorApplicationSchema.parse(req.body);
    if (req.user.monetization_verified) {
      throw new ApiError(409, 'ALREADY_VERIFIED', 'Your creator account is already verified.');
    }
    const [settings, totals] = await Promise.all([getPlatformSettings(), creatorTotals(req.user.id)]);
    const verificationMode = accessMode(settings.creator_verification_mode);
    if (verificationMode === 'stop') {
      throw new ApiError(403, 'VERIFICATION_PAUSED', 'Creator verification is temporarily paused by the Earnify admin team.');
    }
    const { rows: pending } = await query(
      "SELECT id FROM creator_applications WHERE user_id = $1 AND status = 'pending' LIMIT 1",
      [req.user.id],
    );
    const applicationFields = {
      username: req.user.username,
      display_name: req.user.display_name,
      avatar_url: req.user.avatar_url,
      avatar_color: req.user.avatar_color,
      account_type: req.user.account_type,
      monetization_verified: true,
    };
    if (verificationMode === 'on') {
      const autoNote = 'Auto-approved: creator verification is open to all members.';
      let row;
      if (pending[0]) {
        const { rows } = await query(
          `UPDATE creator_applications SET status = 'approved', review_note = $2, reviewed_at = now()
           WHERE id = $1 RETURNING *`,
          [pending[0].id, autoNote],
        );
        row = rows[0];
      } else {
        const { rows } = await query(
          `INSERT INTO creator_applications
            (id, user_id, full_name, category, social_link, audience, pitch, status, review_note, reviewed_at)
           VALUES ($1,$2,$3,$4,$5,$6,$7,'approved',$8, now())
           RETURNING *`,
          [uuid(), req.user.id, body.fullName, body.category, body.socialLink, body.audience, body.pitch, autoNote],
        );
        row = rows[0];
      }
      await query(
        `UPDATE users SET monetization_verified = TRUE,
           account_type = CASE WHEN account_type = 'user' THEN 'creator' ELSE account_type END
         WHERE id = $1`,
        [req.user.id],
      );
      clearAuthCache(req.user.id);
      return res.status(pending[0] ? 200 : 201).json({
        application: mapCreatorApplication({ ...row, ...applicationFields }),
        monetizationVerified: true,
        autoApproved: true,
      });
    }
    if (pending[0]) {
      throw new ApiError(409, 'APPLICATION_PENDING', 'Your verification request is already under review.');
    }
    const minViews = Number(settings.creator_min_views ?? 1000);
    const minLikes = Number(settings.creator_min_likes ?? 50);
    const minFollowers = Number(settings.creator_min_followers ?? 100);
    const minReferrals = Number(settings.creator_min_referrals ?? 5);
    const missing = [];
    if (totals.views < minViews) missing.push(`${minViews.toLocaleString()} total views (you have ${totals.views.toLocaleString()})`);
    if (totals.likes < minLikes) missing.push(`${minLikes.toLocaleString()} likes (you have ${totals.likes.toLocaleString()})`);
    if (totals.followers < minFollowers) missing.push(`${minFollowers.toLocaleString()} followers (you have ${totals.followers.toLocaleString()})`);
    if (totals.referrals < minReferrals) missing.push(`${minReferrals.toLocaleString()} completed referrals (you have ${totals.referrals.toLocaleString()})`);
    if (missing.length) {
      throw new ApiError(403, 'BELOW_REQUIREMENTS', `Verification needs ${missing.join(', ')}.`);
    }
    const id = uuid();
    const { rows } = await query(
      `INSERT INTO creator_applications
        (id, user_id, full_name, category, social_link, audience, pitch)
       VALUES ($1,$2,$3,$4,$5,$6,$7)
       RETURNING *`,
      [id, req.user.id, body.fullName, body.category, body.socialLink, body.audience, body.pitch],
    );
    res.status(201).json({
      application: mapCreatorApplication({
        ...rows[0],
        username: req.user.username,
        display_name: req.user.display_name,
        avatar_url: req.user.avatar_url,
        avatar_color: req.user.avatar_color,
        account_type: req.user.account_type,
        monetization_verified: req.user.monetization_verified,
      }),
    });
  }),
);

router.get(
  '/users/me/analytics',
  requireAuth,
  h(async (req, res) => {
    const days = Math.min(90, Math.max(7, Number(req.query.days) || 14));
    const uid = req.user.id;
    const since = `CURRENT_DATE - ($2::int - 1) * INTERVAL '1 day'`;
    const prevStart = `CURRENT_DATE - ($2::int * 2 - 1) * INTERVAL '1 day'`;

    const [
      postTotals, kindRows, commentTotals, reachRows, followerRows,
      prevReach, prevEngagement, viewSeries, engSeries, followerSeries, topRows,
    ] = await Promise.all([
      query(
        `SELECT COUNT(*)::int AS posts, COALESCE(SUM(views), 0)::bigint AS views,
                COALESCE(SUM(shares), 0)::bigint AS shares
         FROM posts WHERE user_id = $1 AND status = 'published'`,
        [uid],
      ),
      query(
        `SELECT e.kind, COUNT(*)::int AS c
         FROM post_engagements e JOIN posts p ON p.id = e.post_id
         WHERE p.user_id = $1 AND p.status = 'published'
         GROUP BY e.kind`,
        [uid],
      ),
      query(
        `SELECT COUNT(*)::int AS c FROM comments c JOIN posts p ON p.id = c.post_id
         WHERE p.user_id = $1 AND p.status = 'published'`,
        [uid],
      ),
      query(
        `SELECT COUNT(DISTINCT pv.user_id)::int AS reach
         FROM post_views pv JOIN posts p ON p.id = pv.post_id
         WHERE p.user_id = $1 AND p.status = 'published'`,
        [uid],
      ),
      query(
        `SELECT
           (SELECT COUNT(*)::int FROM follows WHERE following_id = $1) AS followers,
           (SELECT COUNT(*)::int FROM follows
             WHERE following_id = $1 AND created_at >= ${since}) AS new_followers`,
        [uid, days],
      ),
      query(
        `SELECT COUNT(DISTINCT pv.user_id)::int AS reach
         FROM post_views pv JOIN posts p ON p.id = pv.post_id
         WHERE p.user_id = $1 AND pv.created_at >= ${prevStart} AND pv.created_at < ${since}`,
        [uid, days],
      ),
      query(
        `SELECT
           (SELECT COUNT(*)::int FROM post_engagements e JOIN posts p ON p.id = e.post_id
             WHERE p.user_id = $1 AND p.status = 'published'
               AND e.created_at >= ${prevStart} AND e.created_at < ${since})
           + (SELECT COUNT(*)::int FROM comments c JOIN posts p ON p.id = c.post_id
             WHERE p.user_id = $1 AND p.status = 'published'
               AND c.created_at >= ${prevStart} AND c.created_at < ${since}) AS engagement`,
        [uid, days],
      ),
      query(
        `SELECT to_char(pv.created_at, 'YYYY-MM-DD') AS day, COUNT(*)::int AS c
         FROM post_views pv JOIN posts p ON p.id = pv.post_id
         WHERE p.user_id = $1 AND pv.created_at >= ${since}
         GROUP BY 1`,
        [uid, days],
      ),
      query(
        `SELECT day, SUM(c)::int AS c FROM (
           SELECT to_char(e.created_at, 'YYYY-MM-DD') AS day, COUNT(*)::int AS c
           FROM post_engagements e JOIN posts p ON p.id = e.post_id
           WHERE p.user_id = $1 AND p.status = 'published' AND e.created_at >= ${since}
           GROUP BY 1
           UNION ALL
           SELECT to_char(c.created_at, 'YYYY-MM-DD') AS day, COUNT(*)::int AS c
           FROM comments c JOIN posts p ON p.id = c.post_id
           WHERE p.user_id = $1 AND p.status = 'published' AND c.created_at >= ${since}
           GROUP BY 1
         ) x GROUP BY day`,
        [uid, days],
      ),
      query(
        `SELECT to_char(created_at, 'YYYY-MM-DD') AS day, COUNT(*)::int AS c
         FROM follows WHERE following_id = $1 AND created_at >= ${since}
         GROUP BY 1`,
        [uid, days],
      ),
      query(
        `SELECT p.id, p.type, p.caption, p.thumbnail_url, p.video_url, p.created_at,
                p.views, p.shares,
                (SELECT COUNT(*)::int FROM post_engagements e WHERE e.post_id = p.id AND e.kind = 'like') AS likes,
                (SELECT COUNT(*)::int FROM post_engagements e WHERE e.post_id = p.id AND e.kind = 'repost') AS reposts,
                (SELECT COUNT(*)::int FROM post_engagements e WHERE e.post_id = p.id AND e.kind = 'save') AS saves,
                (SELECT COUNT(*)::int FROM comments c WHERE c.post_id = p.id) AS comments
         FROM posts p WHERE p.user_id = $1 AND p.status = 'published'
         ORDER BY p.views DESC, p.created_at DESC LIMIT 8`,
        [uid],
      ),
    ]);

    const kindMap = Object.fromEntries(kindRows.rows.map((row) => [row.kind, Number(row.c)]));
    const likes = kindMap.like || 0;
    const reposts = kindMap.repost || 0;
    const saves = kindMap.save || 0;
    const comments = Number(commentTotals.rows[0]?.c || 0);
    const views = Number(postTotals.rows[0]?.views || 0);
    const shares = Number(postTotals.rows[0]?.shares || 0);
    const engagement = likes + comments + reposts + saves + shares;

    const viewMap = Object.fromEntries(viewSeries.rows.map((row) => [row.day, Number(row.c)]));
    const engMap = Object.fromEntries(engSeries.rows.map((row) => [row.day, Number(row.c)]));
    const followMap = Object.fromEntries(followerSeries.rows.map((row) => [row.day, Number(row.c)]));
    const series = [];
    const today = new Date();
    for (let offset = days - 1; offset >= 0; offset -= 1) {
      const date = new Date(today.getFullYear(), today.getMonth(), today.getDate() - offset);
      const key = [
        date.getFullYear(),
        String(date.getMonth() + 1).padStart(2, '0'),
        String(date.getDate()).padStart(2, '0'),
      ].join('-');
      series.push({
        date: key,
        views: viewMap[key] || 0,
        engagement: engMap[key] || 0,
        newFollowers: followMap[key] || 0,
      });
    }

    const engagementRate = views > 0 ? Number(((engagement / views) * 100).toFixed(2)) : 0;
    res.json({
      days,
      totals: {
        posts: Number(postTotals.rows[0]?.posts || 0),
        views,
        shares,
        reach: Number(reachRows.rows[0]?.reach || 0),
        likes,
        comments,
        reposts,
        saves,
        engagement,
        followers: Number(followerRows.rows[0]?.followers || 0),
        newFollowers: Number(followerRows.rows[0]?.new_followers || 0),
      },
      engagementRate,
      previous: {
        reach: Number(prevReach.rows[0]?.reach || 0),
        engagement: Number(prevEngagement.rows[0]?.engagement || 0),
      },
      series,
      breakdown: [
        { key: 'likes', label: 'Likes', value: likes },
        { key: 'comments', label: 'Comments', value: comments },
        { key: 'reposts', label: 'Reposts', value: reposts },
        { key: 'saves', label: 'Saves', value: saves },
        { key: 'shares', label: 'Shares', value: shares },
      ],
      topPosts: topRows.rows.map((row) => {
        const rowEngagement = Number(row.likes) + Number(row.comments) + Number(row.reposts)
          + Number(row.saves) + Number(row.shares);
        const rowViews = Number(row.views);
        return {
          id: row.id,
          type: row.type,
          caption: row.caption || '',
          thumbnailUrl: row.thumbnail_url,
          videoUrl: row.video_url,
          createdAt: row.created_at,
          views: rowViews,
          shares: Number(row.shares),
          likes: Number(row.likes),
          comments: Number(row.comments),
          reposts: Number(row.reposts),
          saves: Number(row.saves),
          engagementRate: rowViews > 0 ? Number(((rowEngagement / rowViews) * 100).toFixed(2)) : 0,
        };
      }),
    });
  }),
);

router.get(
  '/users/:username',
  requireVerified,
  h(async (req, res) => {
    const username = normalizeUsername(req.params.username);
    const { rows } = await query(
      `SELECT u.*, l.name AS level_name, l.min_xp AS level_min_xp, l.badge_color AS level_color,
              us.is_private, us.who_can_see_following, us.who_can_see_saved
       FROM users u
       LEFT JOIN user_levels l ON l.id = u.level_id
       LEFT JOIN user_settings us ON us.user_id = u.id
       WHERE u.username = $1 AND u.status = 'active' AND u.sentinel_role IS NULL`,
      [username],
    );
    const user = rows[0];
    if (!user) throw new ApiError(404, 'USER_NOT_FOUND', 'Creator not found.');
    const { rows: stats } = await query(
      `SELECT
         (SELECT COUNT(*)::int FROM follows WHERE following_id = $1) AS followers,
         (SELECT COUNT(*)::int FROM follows WHERE follower_id = $1) AS following,
         (SELECT COUNT(*)::int FROM posts WHERE user_id = $1 AND status = 'published') AS posts,
         (SELECT COUNT(*)::int FROM post_engagements e JOIN posts p ON p.id = e.post_id
           WHERE p.user_id = $1 AND e.kind = 'like') AS likes,
         (SELECT COALESCE(SUM(views), 0)::bigint FROM posts WHERE user_id = $1 AND status = 'published') AS views`,
      [user.id],
    );
    const { rows: rel } = await query(
      `SELECT
         EXISTS (SELECT 1 FROM follows WHERE follower_id = $1::uuid AND following_id = $2::uuid) AS is_following,
         EXISTS (SELECT 1 FROM follows WHERE follower_id = $2::uuid AND following_id = $1::uuid) AS follows_you`,
      [req.user.id, user.id],
    );
    const [levels, levelStats] = await Promise.all([loadLevels(), getUserLevelStats(null, user.id)]);
    const { rows: liveRows } = await query(
      `SELECT id FROM posts
       WHERE user_id = $1 AND type = 'live' AND status = 'published' AND live_ended_at IS NULL
       ORDER BY created_at DESC LIMIT 1`,
      [user.id],
    );
    const levelSummary = summarizeLevel(levels, { ...levelStats, xp: Number(user.xp) });

    const canViewFollowing = !user.is_private || user.who_can_see_following === 'everyone'
      || user.id === req.user.id || Boolean(rel[0].is_following);
    const savedVisibility = user.who_can_see_saved || 'only_me';
    const savedAllowedBySetting = savedVisibility === 'everyone'
      || (savedVisibility === 'followers' && Boolean(rel[0].is_following));
    const canViewSaved = user.id === req.user.id
      || (savedAllowedBySetting && (!user.is_private || Boolean(rel[0].is_following)));

    res.json({
      user: {
        id: user.id,
        username: user.username,
        displayName: user.display_name,
        bio: user.bio,
        website: user.website || '',
        avatarUrl: user.avatar_url,
        bannerUrl: user.banner_url,
        avatarColor: user.avatar_color,
        accountType: user.account_type,
        role: user.role,
        isPrivate: Boolean(user.is_private),
        monetizationVerified: Boolean(user.monetization_verified || isAdminRole(user.role)),
        livePostId: liveRows[0]?.id || null,
        streakDays: user.streak_days,
        createdAt: user.created_at,
        level: levelSummary,
        stats: {
          followers: Number(stats[0].followers),
          following: Number(stats[0].following),
          posts: Number(stats[0].posts),
          likes: Number(stats[0].likes),
          views: Number(stats[0].views),
        },
      },
      isSelf: user.id === req.user.id,
      isFollowing: Boolean(rel[0].is_following),
      followsYou: Boolean(rel[0].follows_you),
      canViewFollowing,
      canViewSaved,
    });
  }),
);

router.get(
  '/users/:username/posts',
  requireVerified,
  h(async (req, res) => {
    const username = normalizeUsername(req.params.username);
    const tab = ['posts', 'reposts', 'saved'].includes(req.query.tab) ? req.query.tab : 'posts';
    const { rows } = await query("SELECT id, username FROM users WHERE username = $1 AND status = $2 AND sentinel_role IS NULL", [
      username,
      'active',
    ]);
    const target = rows[0];
    if (!target) throw new ApiError(404, 'USER_NOT_FOUND', 'Creator not found.');
    if (tab === 'saved' && target.id !== req.user.id) {
      const { rows: privacy } = await query(
        `SELECT COALESCE(us.is_private, FALSE) AS is_private,
                COALESCE(us.who_can_see_saved, 'only_me') AS who_can_see_saved,
                EXISTS (SELECT 1 FROM follows f WHERE f.follower_id = $2::uuid AND f.following_id = $1::uuid) AS follows
         FROM users u LEFT JOIN user_settings us ON us.user_id = u.id WHERE u.id = $1`,
        [target.id, req.user.id],
      );
      const row = privacy[0] || {};
      const follows = Boolean(row.follows);
      const allowed = row.who_can_see_saved === 'everyone'
        || (row.who_can_see_saved === 'followers' && follows);
      if (!allowed || (row.is_private && !follows)) {
        throw new ApiError(403, 'FORBIDDEN', 'Saved videos are private.');
      }
    }
    if (tab !== 'saved' && target.id !== req.user.id) {
      const { rows: privacy } = await query(
        `SELECT COALESCE(us.is_private, FALSE) AS is_private,
                EXISTS (SELECT 1 FROM follows f WHERE f.follower_id = $2::uuid AND f.following_id = $1::uuid) AS follows
         FROM users u LEFT JOIN user_settings us ON us.user_id = u.id WHERE u.id = $1`,
        [target.id, req.user.id],
      );
      if (privacy[0]?.is_private && !privacy[0]?.follows) {
        throw new ApiError(403, 'PRIVATE_ACCOUNT', 'Follow this account to see their posts.');
      }
    }
    const allowAdult = await viewerAdultVisibility(req.user);
    const { items } = await listPosts({
      viewerId: req.user.id,
      allowAdult,
      userId: tab === 'posts' ? target.id : null,
      engagedBy: tab === 'reposts' || tab === 'saved' ? target.id : null,
      engagementKind: tab === 'reposts' ? 'repost' : tab === 'saved' ? 'save' : null,
      types: ['reel', 'post', 'live'],
      limit: 30,
      order: 'recent',
    });
    res.json({ items, tab });
  }),
);

router.get(
  '/users/:username/followers',
  requireVerified,
  h(async (req, res) => {
    const username = normalizeUsername(req.params.username);
    const { rows: targetRows } = await query(
      `SELECT u.id, u.username, COALESCE(us.is_private, FALSE) AS is_private,
              COALESCE(us.who_can_see_following, 'everyone') AS who_can_see_following
       FROM users u LEFT JOIN user_settings us ON us.user_id = u.id
       WHERE u.username = $1 AND u.status = 'active' AND u.sentinel_role IS NULL`,
      [username],
    );
    const target = targetRows[0];
    if (!target) throw new ApiError(404, 'USER_NOT_FOUND', 'Creator not found.');
    const isSelf = target.id === req.user.id;
    let allowed = isSelf || !target.is_private || target.who_can_see_following === 'everyone';
    if (!allowed && target.who_can_see_following !== 'only_me') {
      const { rows: rel } = await query(
        'SELECT 1 FROM follows WHERE follower_id = $1::uuid AND following_id = $2::uuid',
        [req.user.id, target.id],
      );
      allowed = Boolean(rel[0]);
    }
    if (!allowed) throw new ApiError(403, 'PRIVATE_FOLLOWING', 'This account keeps its connections private.');
    const { rows } = await query(
      `${USER_SUMMARY}
       JOIN follows f ON f.follower_id = u.id AND f.following_id = $2::uuid
       WHERE u.status = 'active' AND u.sentinel_role IS NULL
       ORDER BY f.created_at DESC LIMIT 100`,
      [req.user.id, target.id],
    );
    res.json({ items: rows.map(summary) });
  }),
);

router.get(
  '/users/:username/following',
  requireVerified,
  h(async (req, res) => {
    const username = normalizeUsername(req.params.username);
    const { rows: targetRows } = await query(
      `SELECT u.id, u.username, COALESCE(us.is_private, FALSE) AS is_private,
              COALESCE(us.who_can_see_following, 'everyone') AS who_can_see_following
       FROM users u LEFT JOIN user_settings us ON us.user_id = u.id
       WHERE u.username = $1 AND u.status = 'active' AND u.sentinel_role IS NULL`,
      [username],
    );
    const target = targetRows[0];
    if (!target) throw new ApiError(404, 'USER_NOT_FOUND', 'Creator not found.');
    const isSelf = target.id === req.user.id;
    let allowed = isSelf || !target.is_private || target.who_can_see_following === 'everyone';
    if (!allowed && target.who_can_see_following !== 'only_me') {
      const { rows: rel } = await query(
        'SELECT 1 FROM follows WHERE follower_id = $1::uuid AND following_id = $2::uuid',
        [req.user.id, target.id],
      );
      allowed = Boolean(rel[0]);
    }
    if (!allowed) throw new ApiError(403, 'PRIVATE_FOLLOWING', 'This account keeps its connections private.');
    const { rows } = await query(
      `${USER_SUMMARY}
       JOIN follows f ON f.following_id = u.id AND f.follower_id = $2::uuid
       WHERE u.status = 'active' AND u.sentinel_role IS NULL
       ORDER BY f.created_at DESC LIMIT 100`,
      [req.user.id, target.id],
    );
    res.json({ items: rows.map(summary) });
  }),
);

router.get(
  '/users/:username/follow-back',
  requireVerified,
  h(async (req, res) => {
    const username = normalizeUsername(req.params.username);
    if (username !== req.user.username) {
      throw new ApiError(403, 'FORBIDDEN', 'Follow-back suggestions are private.');
    }
    const { rows } = await query(
      `${USER_SUMMARY}
       JOIN follows f ON f.follower_id = u.id AND f.following_id = $1::uuid
       WHERE u.sentinel_role IS NULL AND NOT EXISTS (
         SELECT 1 FROM follows mine WHERE mine.follower_id = $1::uuid AND mine.following_id = u.id
       )
       ORDER BY f.created_at DESC LIMIT 20`,
      [req.user.id],
    );
    res.json({ items: rows.map(summary) });
  }),
);

router.post(
  '/users/:id/follow',
  requireVerified,
  h(async (req, res) => {
    const targetId = z.string().uuid().parse(req.params.id);
    if (targetId === req.user.id) throw new ApiError(400, 'SELF_FOLLOW', 'You cannot follow yourself.');
    const { rows } = await query("SELECT id, username FROM users WHERE id = $1 AND status = 'active' AND sentinel_role IS NULL", [
      targetId,
    ]);
    if (!rows[0]) throw new ApiError(404, 'USER_NOT_FOUND', 'Creator not found.');
    const { rows: inserted } = await query(
      'INSERT INTO follows (follower_id, following_id) VALUES ($1,$2) ON CONFLICT DO NOTHING RETURNING follower_id',
      [req.user.id, targetId],
    );
    if (inserted[0]) {
      try {
        await recordDailyTask({ query }, req.user.id, 'follow', targetId);
      } catch (error) {
        console.warn('[daily-tasks] follow:', error.message);
      }
    }
    const { rows: count } = await query('SELECT COUNT(*)::int AS c FROM follows WHERE following_id = $1', [
      targetId,
    ]);
    res.json({ following: true, followers: Number(count[0].c) });
  }),
);

router.delete(
  '/users/:id/follow',
  requireVerified,
  h(async (req, res) => {
    const targetId = z.string().uuid().parse(req.params.id);
    await query('DELETE FROM follows WHERE follower_id = $1 AND following_id = $2', [
      req.user.id,
      targetId,
    ]);
    const { rows: count } = await query('SELECT COUNT(*)::int AS c FROM follows WHERE following_id = $1', [
      targetId,
    ]);
    res.json({ following: false, followers: Number(count[0].c) });
  }),
);

router.delete(
  '/users/me',
  requireAuth,
  requireVerified,
  h(async (req, res) => {
    const body = z
      .object({
        password: z.string().min(1, 'Enter your password.'),
        confirmation: z.literal('DELETE', {
          errorMap: () => ({ message: 'Type DELETE to confirm account deletion.' }),
        }),
      })
      .parse(req.body);
    const { rows } = await query('SELECT * FROM users WHERE id = $1', [req.user.id]);
    const user = rows[0];
    if (!user) throw new ApiError(404, 'USER_NOT_FOUND', 'Account not found.');
    if (isOfficialAdmin(user) || String(user.username).toLowerCase() === 'earnify') {
      throw new ApiError(400, 'ADMIN_PROTECTED', 'The official admin account cannot be deleted.');
    }
    if (!(await bcrypt.compare(body.password, user.password_hash))) {
      throw new ApiError(400, 'INVALID_PASSWORD', 'Password is incorrect.');
    }
    const mediaUrls = [user.avatar_url, user.banner_url]
      .filter((url) => typeof url === 'string' && url.startsWith('/uploads/'));
    const files = mediaUrls.map((url) => path.join(UPLOAD_DIR, path.basename(url)));
    await query('DELETE FROM users WHERE id = $1', [user.id]);
    clearAuthCookie(res);
    await Promise.all([
      ...files.map((file) => fs.unlink(file).catch(() => {})),
      ...mediaUrls.map((url) => deleteMediaByUrl(url)),
    ]);
    res.json({ deleted: true });
  }),
);

export default router;
