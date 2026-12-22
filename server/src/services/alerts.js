import { query } from '../db.js';
import { uuid } from '../utils.js';
import { broadcastAdminAlert } from './live-relay.js';

export const ALERT_CATEGORIES = ['error', 'glitch', 'live_security', 'algorithm'];
export const ALERT_SEVERITIES = ['info', 'warning', 'critical'];

const recentFingerprints = new Map();

function pruneFingerprints() {
  if (recentFingerprints.size < 600) return;
  const cutoff = Date.now() - 30 * 60 * 1000;
  for (const [key, at] of recentFingerprints) {
    if (at < cutoff) recentFingerprints.delete(key);
  }
}

export function alertToView(row) {
  if (!row) return null;
  return {
    id: row.id,
    category: row.category,
    severity: row.severity,
    title: row.title,
    detail: row.detail || '',
    fingerprint: row.fingerprint || '',
    sourceRole: row.source_role || '',
    status: row.status,
    referenceType: row.reference_type || '',
    referenceId: row.reference_id || '',
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    reporter: row.reporter_username
      ? {
          id: row.reported_by,
          username: row.reporter_username,
          displayName: row.reporter_display_name,
        }
      : null,
  };
}

export async function createAlert({
  category,
  severity = 'warning',
  title,
  detail = '',
  fingerprint = '',
  sourceRole = '',
  reportedBy = null,
  referenceType = '',
  referenceId = '',
  dedupeMs = 120000,
}) {
  try {
    if (!ALERT_CATEGORIES.includes(category)) return null;
    const fp = String(fingerprint || `${category}:${title}`).slice(0, 300);
    const now = Date.now();
    if (dedupeMs > 0) {
      const last = recentFingerprints.get(fp);
      if (last && now - last < dedupeMs) return null;
      recentFingerprints.set(fp, now);
      pruneFingerprints();
    }
    const { rows } = await query(
      `INSERT INTO system_alerts
         (id, category, severity, title, detail, fingerprint, source_role, reported_by, reference_type, reference_id)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
       RETURNING *`,
      [
        uuid(),
        category,
        ALERT_SEVERITIES.includes(severity) ? severity : 'warning',
        String(title).slice(0, 220),
        String(detail || '').slice(0, 2000),
        fp,
        String(sourceRole || '').slice(0, 40),
        reportedBy || null,
        String(referenceType || '').slice(0, 40),
        String(referenceId || '').slice(0, 120),
      ],
    );
    const row = rows[0];
    const { rows: reporterRows } = row.reported_by
      ? await query('SELECT username, display_name FROM users WHERE id = $1', [row.reported_by])
      : { rows: [] };
    const view = alertToView({
      ...row,
      reporter_username: reporterRows[0]?.username,
      reporter_display_name: reporterRows[0]?.display_name,
    });
    broadcastAdminAlert(view);
    return view;
  } catch (error) {
    console.error('[alerts] failed to record alert:', error?.message || error);
    return null;
  }
}
