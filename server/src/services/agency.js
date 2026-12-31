import { query } from '../db.js';
import { dec, money, roundMoney, uuid } from '../utils.js';

export const DEFAULT_AGENCY_MAX_PERCENT = 20;

export async function agencyConfig(client = null) {
  const runner = client || { query };
  const { rows } = await runner.query(
    'SELECT agency_enabled, agency_max_commission_percent FROM platform_settings WHERE id = 1',
  );
  const row = rows[0] || {};
  return {
    enabled: row.agency_enabled !== false,
    maxCommissionPercent: Number(row.agency_max_commission_percent ?? DEFAULT_AGENCY_MAX_PERCENT),
  };
}

export function effectiveRate(agencyRate, maxPercent) {
  const rate = Math.max(0, Number(agencyRate || 0));
  return Math.min(rate, Math.max(0, Number(maxPercent ?? DEFAULT_AGENCY_MAX_PERCENT)));
}

// Resolves the active agency of a host and the cut owed to its owner for a live income event.
export async function computeAgencyCommission(client, { hostId, hostEfy }) {
  if (!hostId || !hostEfy || dec(hostEfy).lte(0)) return null;
  const { rows } = await client.query(
    `SELECT m.agency_id, a.owner_id, a.name AS agency_name, a.commission_rate, a.status AS agency_status,
            s.agency_enabled, s.agency_max_commission_percent, u.username AS host_username
     FROM agency_members m
     JOIN agencies a ON a.id = m.agency_id
     JOIN users u ON u.id = m.user_id
     CROSS JOIN platform_settings s
     WHERE m.user_id = $1 AND m.status = 'active' AND s.id = 1
     LIMIT 1`,
    [hostId],
  );
  const row = rows[0];
  if (!row || row.agency_status !== 'active' || row.agency_enabled === false) return null;
  if (row.owner_id === hostId) return null;
  const rate = effectiveRate(row.commission_rate, row.agency_max_commission_percent);
  if (!(rate > 0)) return null;
  const commission = roundMoney(dec(hostEfy).times(rate).div(100));
  if (commission.lte(0)) return null;
  return {
    agencyId: row.agency_id,
    ownerId: row.owner_id,
    agencyName: row.agency_name,
    hostUsername: row.host_username,
    rate,
    commission,
    hostNet: roundMoney(dec(hostEfy).minus(commission)),
  };
}

export async function recordAgencyCommission(
  client,
  { agencyId, ownerId, hostId, sourceType, sourceId, postId, hostEfy, rate, amount },
) {
  await client.query(
    `INSERT INTO agency_commissions
      (id, agency_id, owner_id, host_id, source_type, source_id, post_id, host_efy, rate_percent, amount)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
    [
      uuid(),
      agencyId,
      ownerId,
      hostId,
      sourceType,
      sourceId ? String(sourceId) : null,
      postId || null,
      money(hostEfy),
      rate,
      money(amount),
    ],
  );
}
