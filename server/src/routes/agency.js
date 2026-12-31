import { Router } from 'express';
import { z } from 'zod';
import { query, withTx } from '../db.js';
import { requireVerified } from '../middleware/auth.js';
import { agencyConfig, effectiveRate } from '../services/agency.js';
import { ApiError, h, normalizeUsername, uuid } from '../utils.js';

const router = Router();
router.use('/agency', requireVerified);

const rateNumber = (value) => Math.round(Number(value || 0) * 100) / 100;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function requireUuid(value, code, message) {
  if (!UUID_RE.test(String(value || ''))) throw new ApiError(404, code, message);
}

function mapCommission(row) {
  return {
    id: row.id,
    host: {
      id: row.host_id,
      username: row.host_username,
      displayName: row.host_display_name,
      avatarUrl: row.host_avatar_url,
      avatarColor: row.host_avatar_color,
    },
    sourceType: row.source_type,
    postId: row.post_id,
    hostEfy: String(row.host_efy),
    ratePercent: Number(row.rate_percent),
    amount: String(row.amount),
    createdAt: row.created_at,
  };
}

function mapAgencyCard(row, maxPercent) {
  return {
    id: row.id,
    name: row.name,
    description: row.description || '',
    commissionRate: effectiveRate(row.commission_rate, maxPercent),
    joinPolicy: row.join_policy,
    status: row.status,
    createdAt: row.created_at,
    owner: {
      id: row.owner_id,
      username: row.owner_username,
      displayName: row.owner_display_name,
      avatarUrl: row.owner_avatar_url,
      avatarColor: row.owner_avatar_color,
      verified: Boolean(row.owner_verified),
    },
    members: Number(row.member_count || 0),
  };
}

async function ownerPayload(agency, maxPercent) {
  const [summaryRows, memberRows, commissionRows] = await Promise.all([
    query(
      `SELECT
         (SELECT COUNT(*)::int FROM agency_members WHERE agency_id = $1 AND status = 'active') AS active_hosts,
         (SELECT COUNT(*)::int FROM agency_members WHERE agency_id = $1 AND status = 'pending') AS pending,
         (SELECT COUNT(*)::int FROM agency_members WHERE agency_id = $1 AND status = 'invited') AS invited,
         (SELECT COALESCE(SUM(amount), 0) FROM agency_commissions WHERE agency_id = $1) AS commission_total,
         (SELECT COALESCE(SUM(amount), 0) FROM agency_commissions WHERE agency_id = $1 AND created_at >= date_trunc('month', now())) AS commission_month,
         (SELECT COALESCE(SUM(host_efy), 0) FROM agency_commissions WHERE agency_id = $1) AS host_gross`,
      [agency.id],
    ),
    query(
      `SELECT m.id AS membership_id, m.user_id, m.status, m.created_at, m.joined_at,
              u.username, u.display_name, u.avatar_url, u.avatar_color, u.monetization_verified,
              COALESCE(c.events, 0)::int AS events,
              COALESCE(c.host_efy, 0) AS host_gross,
              COALESCE(c.commission, 0) AS commission
       FROM agency_members m
       JOIN users u ON u.id = m.user_id
       LEFT JOIN (
         SELECT host_id, COUNT(*) AS events, SUM(host_efy) AS host_efy, SUM(amount) AS commission
         FROM agency_commissions WHERE agency_id = $1 GROUP BY host_id
       ) c ON c.host_id = m.user_id
       WHERE m.agency_id = $1
       ORDER BY CASE m.status WHEN 'pending' THEN 0 WHEN 'invited' THEN 1 ELSE 2 END, m.created_at DESC`,
      [agency.id],
    ),
    query(
      `SELECT c.id, c.host_id, c.source_type, c.post_id, c.host_efy, c.rate_percent, c.amount, c.created_at,
              u.username AS host_username, u.display_name AS host_display_name,
              u.avatar_url AS host_avatar_url, u.avatar_color AS host_avatar_color
       FROM agency_commissions c JOIN users u ON u.id = c.host_id
       WHERE c.agency_id = $1
       ORDER BY c.created_at DESC LIMIT 20`,
      [agency.id],
    ),
  ]);
  const s = summaryRows.rows[0] || {};
  const memberRow = (row) => ({
    id: row.membership_id,
    userId: row.user_id,
    status: row.status,
    username: row.username,
    displayName: row.display_name,
    avatarUrl: row.avatar_url,
    avatarColor: row.avatar_color,
    verified: Boolean(row.monetization_verified),
    createdAt: row.created_at,
    joinedAt: row.joined_at,
    events: Number(row.events || 0),
    hostGross: String(row.host_gross || 0),
    commission: String(row.commission || 0),
  });
  const rows = memberRows.rows.map(memberRow);
  return {
    agency: {
      id: agency.id,
      name: agency.name,
      description: agency.description || '',
      commissionRate: rateNumber(agency.commission_rate),
      effectiveRate: effectiveRate(agency.commission_rate, maxPercent),
      joinPolicy: agency.join_policy,
      status: agency.status,
      createdAt: agency.created_at,
      updatedAt: agency.updated_at,
    },
    summary: {
      activeHosts: Number(s.active_hosts || 0),
      pending: Number(s.pending || 0),
      invited: Number(s.invited || 0),
      commissionTotal: String(s.commission_total || 0),
      commissionMonth: String(s.commission_month || 0),
      hostGross: String(s.host_gross || 0),
    },
    requests: rows.filter((row) => row.status === 'pending'),
    invites: rows.filter((row) => row.status === 'invited'),
    members: rows.filter((row) => row.status === 'active'),
    commissions: commissionRows.rows.map(mapCommission),
  };
}

async function memberPayload(membership, maxPercent) {
  const [statsRows, commissionRows] = await Promise.all([
    query(
      `SELECT COUNT(*)::int AS events, COALESCE(SUM(host_efy), 0) AS host_gross, COALESCE(SUM(amount), 0) AS commission
       FROM agency_commissions WHERE agency_id = $1 AND host_id = $2`,
      [membership.agency_id, membership.user_id],
    ),
    query(
      `SELECT c.id, c.host_id, c.source_type, c.post_id, c.host_efy, c.rate_percent, c.amount, c.created_at,
              u.username AS host_username, u.display_name AS host_display_name,
              u.avatar_url AS host_avatar_url, u.avatar_color AS host_avatar_color
       FROM agency_commissions c JOIN users u ON u.id = c.host_id
       WHERE c.agency_id = $1 AND c.host_id = $2
       ORDER BY c.created_at DESC LIMIT 20`,
      [membership.agency_id, membership.user_id],
    ),
  ]);
  const st = statsRows.rows[0] || {};
  const hostGross = Number(st.host_gross || 0);
  const commissionPaid = Number(st.commission || 0);
  return {
    membership: {
      id: membership.id,
      status: membership.status,
      createdAt: membership.created_at,
      joinedAt: membership.joined_at,
    },
    agency: {
      id: membership.agency_id,
      name: membership.agency_name,
      description: membership.agency_description || '',
      commissionRate: effectiveRate(membership.commission_rate, maxPercent),
      configuredRate: rateNumber(membership.commission_rate),
      joinPolicy: membership.join_policy,
      status: membership.agency_status,
      createdAt: membership.agency_created_at,
      owner: {
        id: membership.owner_id,
        username: membership.owner_username,
        displayName: membership.owner_display_name,
        avatarUrl: membership.owner_avatar_url,
        avatarColor: membership.owner_avatar_color,
        verified: Boolean(membership.owner_verified),
      },
    },
    stats: {
      events: Number(st.events || 0),
      hostGross: hostGross.toFixed(8),
      commissionPaid: commissionPaid.toFixed(8),
      net: Math.max(0, hostGross - commissionPaid).toFixed(8),
    },
    commissions: commissionRows.rows.map(mapCommission),
  };
}

async function discoveryList(excludeOwnerId, maxPercent) {
  const { rows } = await query(
    `SELECT a.*, u.username AS owner_username, u.display_name AS owner_display_name,
            u.avatar_url AS owner_avatar_url, u.avatar_color AS owner_avatar_color,
            u.monetization_verified AS owner_verified,
            (SELECT COUNT(*)::int FROM agency_members m WHERE m.agency_id = a.id AND m.status = 'active') AS member_count
     FROM agencies a JOIN users u ON u.id = a.owner_id
     WHERE a.status = 'active' AND a.owner_id <> $1
     ORDER BY member_count DESC, a.created_at DESC LIMIT 60`,
    [excludeOwnerId],
  );
  return rows.map((row) => mapAgencyCard(row, maxPercent));
}

export async function buildAgencyOverview(userId) {
  const config = await agencyConfig();
  const maxPercent = config.maxCommissionPercent;
  const settings = { enabled: config.enabled, maxCommissionPercent: maxPercent };

  const { rows: ownedRows } = await query('SELECT * FROM agencies WHERE owner_id = $1', [userId]);
  if (ownedRows[0]) {
    const payload = await ownerPayload(ownedRows[0], maxPercent);
    return { settings, role: 'owner', owner: payload, member: null, agencies: [] };
  }

  const { rows: memRows } = await query(
    `SELECT m.*, a.name AS agency_name, a.description AS agency_description, a.commission_rate, a.join_policy,
            a.status AS agency_status, a.owner_id, a.created_at AS agency_created_at,
            o.username AS owner_username, o.display_name AS owner_display_name,
            o.avatar_url AS owner_avatar_url, o.avatar_color AS owner_avatar_color,
            o.monetization_verified AS owner_verified
     FROM agency_members m
     JOIN agencies a ON a.id = m.agency_id
     JOIN users o ON o.id = a.owner_id
     WHERE m.user_id = $1`,
    [userId],
  );
  if (memRows[0]) {
    const payload = await memberPayload(memRows[0], maxPercent);
    return { settings, role: 'member', owner: null, member: payload, agencies: [] };
  }

  const agencies = config.enabled ? await discoveryList(userId, maxPercent) : [];
  return { settings, role: 'none', owner: null, member: null, agencies };
}

const agencyInput = (maxPercent) =>
  z.object({
    name: z.string().trim().min(3, 'Agency name must be 3–40 characters.').max(40),
    description: z.string().trim().max(300).optional().default(''),
    commissionRate: z.coerce.number().min(0).max(maxPercent, `Commission rate must be between 0–${maxPercent}%.`),
    joinPolicy: z.enum(['open', 'approval']).optional().default('approval'),
  });

router.get(
  '/agency/overview',
  h(async (req, res) => {
    res.json(await buildAgencyOverview(req.user.id));
  }),
);

router.post(
  '/agency/agencies',
  h(async (req, res) => {
    const config = await agencyConfig();
    if (!config.enabled) throw new ApiError(403, 'AGENCY_DISABLED', 'Agency program is paused right now.');
    const body = agencyInput(config.maxCommissionPercent).parse(req.body);
    await withTx(async (client) => {
      const { rows: owned } = await client.query('SELECT 1 FROM agencies WHERE owner_id = $1', [req.user.id]);
      if (owned[0]) throw new ApiError(409, 'ALREADY_OWNER', 'You already own an agency.');
      const { rows: member } = await client.query('SELECT 1 FROM agency_members WHERE user_id = $1', [req.user.id]);
      if (member[0]) throw new ApiError(409, 'ALREADY_MEMBER', 'You are already part of an agency.');
      await client.query(
        `INSERT INTO agencies (id, owner_id, name, description, commission_rate, join_policy, status)
         VALUES ($1,$2,$3,$4,$5,$6,'active')`,
        [uuid(), req.user.id, body.name, body.description, rateNumber(body.commissionRate), body.joinPolicy],
      );
    });
    res.status(201).json(await buildAgencyOverview(req.user.id));
  }),
);

router.patch(
  '/agency/agencies/mine',
  h(async (req, res) => {
    const config = await agencyConfig();
    if (!config.enabled) throw new ApiError(403, 'AGENCY_DISABLED', 'Agency program is paused right now.');
    const body = agencyInput(config.maxCommissionPercent).partial().parse(req.body || {});
    const fields = [];
    const params = [];
    if (body.name !== undefined) {
      params.push(body.name);
      fields.push(`name = $${params.length}`);
    }
    if (body.description !== undefined) {
      params.push(body.description);
      fields.push(`description = $${params.length}`);
    }
    if (body.commissionRate !== undefined) {
      params.push(rateNumber(body.commissionRate));
      fields.push(`commission_rate = $${params.length}`);
    }
    if (body.joinPolicy !== undefined) {
      params.push(body.joinPolicy);
      fields.push(`join_policy = $${params.length}`);
    }
    if (!fields.length) throw new ApiError(400, 'NO_CHANGES', 'No changes were sent.');
    params.push(req.user.id);
    const { rowCount } = await query(
      `UPDATE agencies SET ${fields.join(', ')}, updated_at = now() WHERE owner_id = $${params.length}`,
      params,
    );
    if (!rowCount) throw new ApiError(404, 'AGENCY_NOT_FOUND', 'You do not have an agency.');
    res.json(await buildAgencyOverview(req.user.id));
  }),
);

router.delete(
  '/agency/agencies/mine',
  h(async (req, res) => {
    await withTx(async (client) => {
      const { rows } = await client.query('SELECT id FROM agencies WHERE owner_id = $1', [req.user.id]);
      if (!rows[0]) throw new ApiError(404, 'AGENCY_NOT_FOUND', 'You do not have an agency.');
      await client.query('DELETE FROM agencies WHERE id = $1', [rows[0].id]);
    });
    res.json(await buildAgencyOverview(req.user.id));
  }),
);

router.post(
  '/agency/agencies/:id/join',
  h(async (req, res) => {
    requireUuid(req.params.id, 'AGENCY_NOT_FOUND', 'This agency does not exist.');
    const config = await agencyConfig();
    if (!config.enabled) throw new ApiError(403, 'AGENCY_DISABLED', 'Agency program is paused right now.');
    await withTx(async (client) => {
      const { rows: agencyRows } = await client.query('SELECT * FROM agencies WHERE id = $1', [req.params.id]);
      const agency = agencyRows[0];
      if (!agency) throw new ApiError(404, 'AGENCY_NOT_FOUND', 'This agency does not exist.');
      if (agency.status !== 'active') throw new ApiError(409, 'AGENCY_SUSPENDED', 'This agency is currently suspended.');
      if (agency.owner_id === req.user.id) throw new ApiError(400, 'OWN_AGENCY', 'You cannot join your own agency.');
      const { rows: owned } = await client.query('SELECT 1 FROM agencies WHERE owner_id = $1', [req.user.id]);
      if (owned[0]) throw new ApiError(409, 'ALREADY_OWNER', 'Agency owners cannot join another agency.');
      const { rows: existing } = await client.query('SELECT id FROM agency_members WHERE user_id = $1', [req.user.id]);
      if (existing[0]) throw new ApiError(409, 'ALREADY_MEMBER', 'You already have an agency request or membership.');
      const active = agency.join_policy === 'open';
      await client.query(
        `INSERT INTO agency_members (id, agency_id, user_id, status, joined_at)
         VALUES ($1,$2,$3,$4,$5)`,
        [uuid(), agency.id, req.user.id, active ? 'active' : 'pending', active ? new Date() : null],
      );
    });
    res.status(201).json(await buildAgencyOverview(req.user.id));
  }),
);

router.post(
  '/agency/members/:id/respond',
  h(async (req, res) => {
    requireUuid(req.params.id, 'REQUEST_NOT_FOUND', 'This agency request no longer exists.');
    const body = z.object({ action: z.enum(['approve', 'reject', 'accept', 'decline']) }).parse(req.body || {});
    await withTx(async (client) => {
      const { rows } = await client.query(
        `SELECT m.*, a.owner_id, a.status AS agency_status
         FROM agency_members m JOIN agencies a ON a.id = m.agency_id
         WHERE m.id = $1 FOR UPDATE OF m`,
        [req.params.id],
      );
      const row = rows[0];
      if (!row) throw new ApiError(404, 'REQUEST_NOT_FOUND', 'This agency request no longer exists.');
      if (row.status === 'pending') {
        if (row.owner_id !== req.user.id) throw new ApiError(403, 'FORBIDDEN', 'Only the agency owner can respond.');
        if (body.action === 'approve') {
          await client.query("UPDATE agency_members SET status = 'active', joined_at = now() WHERE id = $1", [row.id]);
        } else if (body.action === 'reject') {
          await client.query('DELETE FROM agency_members WHERE id = $1', [row.id]);
        } else {
          throw new ApiError(400, 'INVALID_ACTION', 'Approve or reject the pending request.');
        }
        return;
      }
      if (row.status === 'invited') {
        if (row.user_id !== req.user.id) throw new ApiError(403, 'FORBIDDEN', 'This invite is not for you.');
        if (body.action === 'accept') {
          if (row.agency_status !== 'active') throw new ApiError(409, 'AGENCY_SUSPENDED', 'This agency is currently suspended.');
          await client.query("UPDATE agency_members SET status = 'active', joined_at = now() WHERE id = $1", [row.id]);
        } else if (body.action === 'decline') {
          await client.query('DELETE FROM agency_members WHERE id = $1', [row.id]);
        } else {
          throw new ApiError(400, 'INVALID_ACTION', 'Accept or decline the invite.');
        }
        return;
      }
      throw new ApiError(409, 'ALREADY_ACTIVE', 'This membership is already active.');
    });
    res.json(await buildAgencyOverview(req.user.id));
  }),
);

router.delete(
  '/agency/members/:id',
  h(async (req, res) => {
    requireUuid(req.params.id, 'MEMBER_NOT_FOUND', 'This membership no longer exists.');
    await withTx(async (client) => {
      const { rows } = await client.query(
        `SELECT m.*, a.owner_id
         FROM agency_members m JOIN agencies a ON a.id = m.agency_id
         WHERE m.id = $1 FOR UPDATE OF m`,
        [req.params.id],
      );
      const row = rows[0];
      if (!row) throw new ApiError(404, 'MEMBER_NOT_FOUND', 'This membership no longer exists.');
      if (row.owner_id !== req.user.id && row.user_id !== req.user.id) {
        throw new ApiError(403, 'FORBIDDEN', 'You cannot remove this member.');
      }
      await client.query('DELETE FROM agency_members WHERE id = $1', [row.id]);
    });
    res.json(await buildAgencyOverview(req.user.id));
  }),
);

router.post(
  '/agency/agencies/mine/invite',
  h(async (req, res) => {
    const config = await agencyConfig();
    if (!config.enabled) throw new ApiError(403, 'AGENCY_DISABLED', 'Agency program is paused right now.');
    const body = z.object({ username: z.string().trim().min(1).max(40) }).parse(req.body || {});
    const username = normalizeUsername(body.username).replace(/^@+/, '');
    if (!username) throw new ApiError(400, 'INVALID_USERNAME', 'Enter a username to invite.');
    await withTx(async (client) => {
      const { rows: agencyRows } = await client.query('SELECT * FROM agencies WHERE owner_id = $1', [req.user.id]);
      const agency = agencyRows[0];
      if (!agency) throw new ApiError(404, 'AGENCY_NOT_FOUND', 'You do not have an agency.');
      if (agency.status !== 'active') throw new ApiError(409, 'AGENCY_SUSPENDED', 'A suspended agency cannot invite hosts.');
      const { rows: userRows } = await client.query('SELECT id, username FROM users WHERE username = $1', [username]);
      const target = userRows[0];
      if (!target) throw new ApiError(404, 'USER_NOT_FOUND', `@${username} was not found on Earnify.`);
      if (target.id === req.user.id) throw new ApiError(400, 'INVALID_INVITE', 'You cannot invite yourself.');
      const { rows: owned } = await client.query('SELECT 1 FROM agencies WHERE owner_id = $1', [target.id]);
      if (owned[0]) throw new ApiError(409, 'TARGET_IS_OWNER', `@${username} is already an agency owner.`);
      const { rows: existing } = await client.query('SELECT 1 FROM agency_members WHERE user_id = $1', [target.id]);
      if (existing[0]) throw new ApiError(409, 'TARGET_HAS_AGENCY', `@${username} is already in an agency or has a pending request.`);
      await client.query(
        `INSERT INTO agency_members (id, agency_id, user_id, status, invited_by)
         VALUES ($1,$2,$3,'invited',$4)`,
        [uuid(), agency.id, target.id, req.user.id],
      );
    });
    res.status(201).json(await buildAgencyOverview(req.user.id));
  }),
);

export default router;
