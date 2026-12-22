import fs from 'node:fs';
import path from 'node:path';
import { Router } from 'express';
import { z } from 'zod';
import { SERVER_ROOT } from '../config.js';
import { query } from '../db.js';
import { requireVerified } from '../middleware/auth.js';
import { ApiError, h, uuid } from '../utils.js';
import { pushConfigured, sendPushToUsers } from '../services/push.js';

const router = Router();
const VERSION_FILE = path.resolve(SERVER_ROOT, '..', 'downloads', 'app-version.json');

function readLatestVersion() {
  try {
    const data = JSON.parse(fs.readFileSync(VERSION_FILE, 'utf8'));
    const code = Number(data.latestVersionCode);
    if (!Number.isFinite(code) || code < 1) return null;
    return {
      latestVersionCode: Math.floor(code),
      latestVersionName: String(data.latestVersionName || ''),
      apkUrl: String(data.apkUrl || '/downloads/Earnify.apk'),
      sha256: String(data.sha256 || ''),
      notes: String(data.notes || ''),
      mandatory: Boolean(data.mandatory),
      publishedAt: data.publishedAt || null,
    };
  } catch {
    return null;
  }
}

router.get('/app/version', (_req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const latest = readLatestVersion();
  if (!latest) {
    return res.json({
      latestVersionCode: 0,
      latestVersionName: '',
      apkUrl: '/downloads/Earnify.apk',
      sha256: '',
      notes: '',
      mandatory: false,
      publishedAt: null,
    });
  }
  res.json(latest);
});

const registerSchema = z.object({
  token: z.string().trim().min(20).max(4096),
  platform: z.enum(['android', 'ios']).default('android'),
  appVersion: z.string().trim().max(40).optional(),
  deviceName: z.string().trim().max(100).optional(),
});

router.post(
  '/push/register',
  requireVerified,
  h(async (req, res) => {
    const body = registerSchema.parse(req.body || {});
    await query(
      `INSERT INTO push_tokens (id, user_id, token, platform, app_version, device_name)
       VALUES ($1, $2, $3, $4, $5, $6)
       ON CONFLICT (token) DO UPDATE SET
         user_id = EXCLUDED.user_id,
         platform = EXCLUDED.platform,
         app_version = EXCLUDED.app_version,
         device_name = EXCLUDED.device_name,
         updated_at = now()`,
      [uuid(), req.user.id, body.token, body.platform, body.appVersion || null, body.deviceName || null],
    );
    console.log('[push] token registered', { userId: req.user.id.slice(0, 8), platform: body.platform, appVersion: body.appVersion || '' });
    res.json({ ok: true });
  }),
);

router.get(
  '/push/status',
  requireVerified,
  h(async (req, res) => {
    const { rows } = await query(
      'SELECT COUNT(*)::int AS count, MAX(updated_at) AS last_at FROM push_tokens WHERE user_id = $1::uuid',
      [req.user.id],
    );
    res.setHeader('Cache-Control', 'no-store');
    res.json({
      configured: pushConfigured(),
      tokens: rows[0]?.count || 0,
      lastRegisteredAt: rows[0]?.last_at || null,
    });
  }),
);

router.post(
  '/push/test',
  requireVerified,
  h(async (req, res) => {
    const result = await sendPushToUsers([req.user.id], {
      type: 'test',
      title: 'Earnify test notification',
      body: 'Push notifications kaam kar rahi hain.',
      url: '/',
    });
    const { rows } = await query(
      'SELECT COUNT(*)::int AS count FROM push_tokens WHERE user_id = $1::uuid',
      [req.user.id],
    );
    res.json({ ...result, tokens: rows[0]?.count || 0, configured: pushConfigured() });
  }),
);

router.post(
  '/push/unregister',
  requireVerified,
  h(async (req, res) => {
    const token = String(req.body?.token || '').trim();
    if (!token) throw new ApiError(400, 'TOKEN_REQUIRED', 'Push token is required.');
    await query('DELETE FROM push_tokens WHERE user_id = $1::uuid AND token = $2', [req.user.id, token]);
    res.json({ ok: true });
  }),
);

export default router;
