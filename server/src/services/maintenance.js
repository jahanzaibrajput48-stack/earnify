import { query } from '../db.js';

const STATEMENTS = [
  ['otp_verifications', "DELETE FROM otp_verifications WHERE expires_at < now() - interval '1 day'"],
  ['password_resets', "DELETE FROM password_resets WHERE expires_at < now() - interval '1 day'"],
  ['admin_otps', "DELETE FROM admin_otps WHERE expires_at < now() - interval '1 day'"],
  ['live_presence', "DELETE FROM live_presence WHERE last_seen < now() - interval '1 day'"],
  ['stale_ad_engagements', "UPDATE ad_engagements SET status = 'expired' WHERE status = 'pending' AND created_at < now() - interval '2 hours'"],
  ['pending_registrations', "DELETE FROM pending_registrations WHERE created_at < now() - interval '1 day'"],
  ['resolved_alerts', "DELETE FROM system_alerts WHERE status = 'resolved' AND updated_at < now() - interval '30 days'"],
];

export async function runMaintenance() {
  let removed = 0;
  for (const [name, sql] of STATEMENTS) {
    try {
      const result = await query(sql);
      removed += Number(result.rowCount) || 0;
    } catch (error) {
      console.warn(`[maintenance] ${name} cleanup failed:`, error.message);
    }
  }
  if (removed) console.log(`[maintenance] removed ${removed} expired rows`);
  return removed;
}
