import { Router } from 'express';
import { query } from '../db.js';
import { requireVerified } from '../middleware/auth.js';
import { h } from '../utils.js';

const router = Router();

const shape = (row) => ({
  id: row.id,
  username: row.username,
  displayName: row.display_name,
  avatarUrl: row.avatar_url,
  avatarColor: row.avatar_color,
  accountType: row.account_type,
  monetizationVerified: Boolean(row.monetization_verified),
  level: row.level_name ? { name: row.level_name, badgeColor: row.level_color } : null,
});

router.get(
  '/leaderboard',
  requireVerified,
  h(async (_req, res) => {
    const [coins, followers, referrals] = await Promise.all([
      query(
        `SELECT u.id, u.username, u.display_name, u.avatar_url, u.avatar_color, u.account_type,
                u.monetization_verified, l.name AS level_name, l.badge_color AS level_color,
                w.balance
           FROM wallets w
           JOIN users u ON u.id = w.user_id
           LEFT JOIN user_levels l ON l.id = u.level_id
          WHERE u.status = 'active' AND u.sentinel_role IS NULL AND w.balance > 0
          ORDER BY w.balance DESC, u.created_at ASC
          LIMIT 10`,
      ),
      query(
        `SELECT u.id, u.username, u.display_name, u.avatar_url, u.avatar_color, u.account_type,
                u.monetization_verified, l.name AS level_name, l.badge_color AS level_color,
                (SELECT COUNT(*)::int FROM follows f WHERE f.following_id = u.id) AS followers
           FROM users u
           LEFT JOIN user_levels l ON l.id = u.level_id
          WHERE u.status = 'active' AND u.sentinel_role IS NULL
          ORDER BY followers DESC, u.created_at ASC
          LIMIT 10`,
      ),
      query(
        `SELECT u.id, u.username, u.display_name, u.avatar_url, u.avatar_color, u.account_type,
                u.monetization_verified, l.name AS level_name, l.badge_color AS level_color,
                COUNT(r.id)::int AS referrals,
                COUNT(r.id) FILTER (WHERE r.status = 'completed')::int AS completed
           FROM referrals r
           JOIN users u ON u.id = r.referrer_id
           LEFT JOIN user_levels l ON l.id = u.level_id
          WHERE u.status = 'active' AND u.sentinel_role IS NULL
          GROUP BY u.id, l.name, l.badge_color
          ORDER BY referrals DESC, completed DESC, u.created_at ASC
          LIMIT 10`,
      ),
    ]);

    res.json({
      coins: coins.rows.map((row) => ({ ...shape(row), balance: String(row.balance) })),
      followers: followers.rows.map((row) => ({ ...shape(row), followers: Number(row.followers || 0) })),
      referrals: referrals.rows.map((row) => ({
        ...shape(row),
        referrals: Number(row.referrals || 0),
        completed: Number(row.completed || 0),
      })),
    });
  }),
);

export default router;
