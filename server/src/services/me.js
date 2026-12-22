import { query } from '../db.js';
import { summarizeLevel, syncUserLevel } from './levels.js';
import { permissionsFor, ROLE_LABELS, isOfficialAdmin } from '../middleware/rbac.js';
import { ApiError, isAdminRole, publicUser } from '../utils.js';

export function mapSettings(row) {
  return {
    theme: row?.theme || 'obsidian',
    reducedMotion: Boolean(row?.reduced_motion),
    dataSaver: Boolean(row?.data_saver),
    adPacing: Number(row?.ad_pacing || 1),
    allowAdultContent: Boolean(row?.allow_adult_content),
    isPrivate: Boolean(row?.is_private),
    whoCanSeeFollowing: row?.who_can_see_following || 'everyone',
    whoCanSeeSaved: row?.who_can_see_saved || 'only_me',
    whoCanMessage: row?.who_can_message || 'everyone',
    whoCanComment: row?.who_can_comment || 'everyone',
    showActivity: row?.show_activity !== false,
  };
}

export async function buildMe(userId) {
  const { rows } = await query(
    `SELECT u.*, l.name AS level_name, l.min_xp AS level_min_xp, l.badge_color AS level_color,
            w.address AS wallet_address, w.balance AS wallet_balance,
            us.theme, us.reduced_motion, us.data_saver, us.ad_pacing, us.allow_adult_content,
            us.is_private, us.who_can_see_following, us.who_can_see_saved, us.who_can_message,
            us.who_can_comment, us.show_activity
     FROM users u
     LEFT JOIN user_levels l ON l.id = u.level_id
     LEFT JOIN wallets w ON w.user_id = u.id
     LEFT JOIN user_settings us ON us.user_id = u.id
     WHERE u.id = $1`,
    [userId],
  );
  const row = rows[0];
  if (!row) throw new ApiError(404, 'USER_NOT_FOUND', 'User not found.');

  const [{ rows: countRows }, synced] = await Promise.all([
    query(
      `SELECT
         (SELECT COUNT(*)::int FROM follows WHERE following_id = $1) AS followers,
         (SELECT COUNT(*)::int FROM follows WHERE follower_id = $1) AS following,
         (SELECT COUNT(*)::int FROM posts WHERE user_id = $1 AND status = 'published') AS posts,
         (SELECT COUNT(*)::int FROM post_engagements e JOIN posts p ON p.id = e.post_id
           WHERE p.user_id = $1 AND e.kind = 'like') AS likes,
         (SELECT COUNT(*)::int FROM messages WHERE receiver_id = $1 AND read_at IS NULL) AS unread,
         (SELECT COALESCE(SUM(p.views), 0)::bigint FROM posts p WHERE p.user_id = $1) AS views`,
      [userId],
    ),
    syncUserLevel(null, userId),
  ]);
  const counts = countRows[0];
  const xp = Number(row.xp);
  const level = summarizeLevel(synced.levels, { ...synced.stats, xp });

  const user = {
    ...publicUser(row),
    roleLabel: isOfficialAdmin(row) ? ROLE_LABELS[row.role] : null,
    permissions: isOfficialAdmin(row) ? permissionsFor(row.role) : [],
    stats: {
      followers: Number(counts.followers),
      following: Number(counts.following),
      posts: Number(counts.posts),
      likes: Number(counts.likes),
      views: Number(counts.views),
    },
    wallet: row.wallet_address
      ? { address: row.wallet_address, balance: row.wallet_balance }
      : null,
    level,
    levelStats: synced.stats,
    unreadMessages: Number(counts.unread),
    warnings: Number(row.warnings_count || 0),
    lastWarning: row.last_warning || '',
    lastWarningAt: row.last_warning_at || null,
    suspendReason: row.suspend_reason || '',
  };

  return {
    user,
    settings: mapSettings(row),
    dualOtp: {
      mobileVerified: Boolean(row.mobile_verified_at),
      emailVerified: Boolean(row.email_verified_at),
      fullyVerified: Boolean(row.dual_otp_verified),
      mobile: row.mobile,
      email: row.email,
    },
  };
}
