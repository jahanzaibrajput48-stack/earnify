import { Router } from 'express';
import { z } from 'zod';
import { query } from '../db.js';
import { requireAuth, requireVerified } from '../middleware/auth.js';
import { requireAdmin, requireAdmin2fa, requirePermission } from '../middleware/rbac.js';
import { ApiError, h, uuid } from '../utils.js';

const router = Router();
const adminRouter = Router();

const KEY_RE = /^[a-z0-9][a-z0-9_-]{1,31}$/;
const HEX_RE = /^#[0-9a-fA-F]{3,8}$/;
const ALLOWED_CSS_FNS = new Set([
  'sepia', 'saturate', 'hue-rotate', 'brightness', 'contrast', 'grayscale', 'blur', 'invert', 'opacity', 'drop-shadow',
]);
const ALLOWED_MODES = new Set(['source-over', 'screen', 'soft-light', 'overlay', 'multiply', 'lighten']);

function sanitizeCssFilter(raw) {
  const text = String(raw ?? '').trim();
  if (!text || text.toLowerCase() === 'none') return 'none';
  if (text.length > 300) throw new ApiError(400, 'INVALID_LENS', 'CSS filter is too long.');
  let rest = text;
  const out = [];
  for (;;) {
    rest = rest.trimStart();
    if (!rest) break;
    const match = /^([a-z-]+)\(([^()]*)\)/i.exec(rest);
    if (!match) throw new ApiError(400, 'INVALID_LENS', 'CSS filter contains unsupported syntax.');
    const fn = match[1].toLowerCase();
    if (!ALLOWED_CSS_FNS.has(fn)) throw new ApiError(400, 'INVALID_LENS', `Filter function "${fn}" is not allowed.`);
    if (!/^[a-z0-9.%#,\s-]+$/i.test(match[2])) throw new ApiError(400, 'INVALID_LENS', 'Filter value contains invalid characters.');
    out.push(`${fn}(${match[2].trim()})`);
    rest = rest.slice(match[0].length);
  }
  if (!out.length) throw new ApiError(400, 'INVALID_LENS', 'CSS filter is invalid.');
  return out.join(' ');
}

const clamp01 = (value, fallback = 0) => {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(1, Math.max(0, Math.round(n * 1000) / 1000));
};

function sanitizeColor(value, fallback) {
  const raw = String(value ?? '').trim();
  return HEX_RE.test(raw) ? raw : fallback;
}

function sanitizeOverlays(input) {
  const src = input && typeof input === 'object' && !Array.isArray(input) ? input : {};
  const out = {};
  if (src.vignette !== undefined) out.vignette = clamp01(src.vignette);
  if (src.grain !== undefined) out.grain = clamp01(src.grain);
  if (src.scanlines !== undefined) out.scanlines = clamp01(src.scanlines);
  if (src.tint && typeof src.tint === 'object') {
    out.tint = {
      color: sanitizeColor(src.tint.color, '#ffffff'),
      alpha: clamp01(src.tint.alpha, 0.15),
      mode: ALLOWED_MODES.has(src.tint.mode) ? src.tint.mode : 'soft-light',
    };
  }
  if (src.gradient && typeof src.gradient === 'object') {
    const colors = (Array.isArray(src.gradient.colors) ? src.gradient.colors : [])
      .slice(0, 3).map((c) => sanitizeColor(c, '')).filter(Boolean);
    if (colors.length) {
      out.gradient = {
        colors,
        angle: Math.min(360, Math.max(0, Number(src.gradient.angle) || 135)),
        alpha: clamp01(src.gradient.alpha, 0.3),
        mode: ALLOWED_MODES.has(src.gradient.mode) ? src.gradient.mode : 'screen',
      };
    }
  }
  if (src.glow && typeof src.glow === 'object') {
    out.glow = {
      color: sanitizeColor(src.glow.color, '#ffffff'),
      alpha: clamp01(src.glow.alpha, 0.25),
    };
  }
  if (src.frame && typeof src.frame === 'object') {
    out.frame = {
      color: sanitizeColor(src.frame.color, '#ffffff'),
      alpha: clamp01(src.frame.alpha, 0.8),
      width: Math.min(0.2, Math.max(0, Number(src.frame.width) || 0.012)),
      inset: Math.min(0.3, Math.max(0, Number(src.frame.inset) || 0.02)),
      radius: Math.min(0.5, Math.max(0, Number(src.frame.radius) || 0.04)),
    };
  }
  if (Array.isArray(src.stickers)) {
    const stickers = [];
    for (const item of src.stickers.slice(0, 8)) {
      const emoji = String(item?.emoji ?? '').trim().slice(0, 12);
      if (!emoji) continue;
      stickers.push({
        emoji,
        x: clamp01(item?.x, 0.5),
        y: clamp01(item?.y, 0.5),
        size: Math.min(0.4, Math.max(0.02, Number(item?.size) || 0.08)),
      });
    }
    if (stickers.length) out.stickers = stickers;
  }
  const json = JSON.stringify(out);
  if (json.length > 4000) throw new ApiError(400, 'INVALID_LENS', 'Lens overlays are too complex.');
  return out;
}

const viewLens = (row) => ({
  id: row.id,
  key: row.key,
  label: row.label,
  emoji: row.emoji,
  description: row.description,
  cssFilter: row.css_filter,
  overlays: row.overlays || {},
  imageUrl: row.image_url || '',
  sortOrder: row.sort_order,
  active: row.active,
});

function sanitizeLensImage(raw) {
  const text = String(raw ?? '').trim();
  if (!text) return '';
  if (!/^\/uploads\/[A-Za-z0-9._-]+$/.test(text)) {
    throw new ApiError(400, 'INVALID_LENS', 'Lens image must be an uploaded file.');
  }
  return text;
}

router.get(
  '/lenses',
  h(async (_req, res) => {
    const { rows } = await query(
      `SELECT id, key, label, emoji, description, css_filter, overlays, image_url, sort_order, active
       FROM live_lenses WHERE active = TRUE ORDER BY sort_order ASC, label ASC`,
    );
    res.setHeader('Cache-Control', 'public, max-age=30');
    res.json({ lenses: rows.map(viewLens) });
  }),
);

export async function isKnownLensKey(key) {
  const clean = String(key ?? '').trim();
  if (!clean) return true;
  const { rows } = await query(
    'SELECT 1 FROM live_lenses WHERE key = $1 AND active = TRUE LIMIT 1',
    [clean],
  );
  return rows.length > 0;
}

const lensSchema = z.object({
  key: z.string().trim().min(2).max(32),
  label: z.string().trim().min(1).max(40),
  emoji: z.string().trim().max(12).optional(),
  description: z.string().trim().max(120).optional(),
  cssFilter: z.string().max(300).optional(),
  overlays: z.any().optional(),
  imageUrl: z.string().trim().max(260).optional(),
  sortOrder: z.coerce.number().int().min(0).max(9999).optional(),
  active: z.boolean().optional(),
});

async function auditLens(req, action, targetId, before, after) {
  await query(
    `INSERT INTO admin_audit_logs (admin_id, action, target_type, target_id, before, after, ip)
     VALUES ($1,$2,$3,$4,$5,$6,$7)`,
    [req.user.id, action, 'live_lens', targetId ? String(targetId) : null, before ? JSON.stringify(before) : null, after ? JSON.stringify(after) : null, req.ip || null],
  ).catch(() => {});
}

adminRouter.use(requireAuth, requireVerified, requireAdmin, requireAdmin2fa, requirePermission('settings:phase'));

adminRouter.get(
  '/',
  h(async (_req, res) => {
    const { rows } = await query(
      `SELECT id, key, label, emoji, description, css_filter, overlays, image_url, sort_order, active
       FROM live_lenses ORDER BY sort_order ASC, label ASC`,
    );
    res.json({ lenses: rows.map(viewLens) });
  }),
);

adminRouter.post(
  '/',
  h(async (req, res) => {
    const body = lensSchema.parse(req.body || {});
    const key = body.key.toLowerCase();
    if (!KEY_RE.test(key)) {
      throw new ApiError(400, 'INVALID_LENS', 'Key must be only lowercase letters, digits, _ and - (2–32 chars).');
    }
    const cssFilter = sanitizeCssFilter(body.cssFilter ?? 'none');
    const overlays = sanitizeOverlays(body.overlays);
    const imageUrl = sanitizeLensImage(body.imageUrl);
    const existing = await query('SELECT id FROM live_lenses WHERE key = $1', [key]);
    if (existing.rows[0]) throw new ApiError(409, 'LENS_EXISTS', 'A lens with this key already exists.');
    const id = uuid();
    const { rows } = await query(
      `INSERT INTO live_lenses (id, key, label, emoji, description, css_filter, overlays, image_url, sort_order, active)
       VALUES ($1,$2,$3,$4,$5,$6,$7::jsonb,$8,$9,$10)
       RETURNING id, key, label, emoji, description, css_filter, overlays, image_url, sort_order, active`,
      [id, key, body.label, body.emoji || '✨', body.description || '', cssFilter, JSON.stringify(overlays), imageUrl, body.sortOrder ?? 200, body.active !== false],
    );
    const lens = viewLens(rows[0]);
    await auditLens(req, 'lens.create', id, null, lens);
    res.status(201).json({ lens });
  }),
);

adminRouter.patch(
  '/:id',
  h(async (req, res) => {
    const before = await query(
      `SELECT id, key, label, emoji, description, css_filter, overlays, image_url, sort_order, active
       FROM live_lenses WHERE id::text = $1 OR key = $1 LIMIT 1`,
      [String(req.params.id)],
    );
    if (!before.rows[0]) throw new ApiError(404, 'LENS_NOT_FOUND', 'Lens not found.');
    const current = viewLens(before.rows[0]);
    const body = lensSchema.partial().parse(req.body || {});
    const next = {
      label: body.label ?? current.label,
      emoji: body.emoji ?? current.emoji,
      description: body.description ?? current.description,
      cssFilter: body.cssFilter !== undefined ? sanitizeCssFilter(body.cssFilter) : current.cssFilter,
      overlays: body.overlays !== undefined ? sanitizeOverlays(body.overlays) : current.overlays,
      imageUrl: body.imageUrl !== undefined ? sanitizeLensImage(body.imageUrl) : current.imageUrl,
      sortOrder: body.sortOrder ?? current.sortOrder,
      active: body.active ?? current.active,
    };
    const { rows } = await query(
      `UPDATE live_lenses SET label=$2, emoji=$3, description=$4, css_filter=$5, overlays=$6::jsonb,
         image_url=$7, sort_order=$8, active=$9, updated_at=now()
       WHERE id=$1
       RETURNING id, key, label, emoji, description, css_filter, overlays, image_url, sort_order, active`,
      [current.id, next.label, next.emoji, next.description, next.cssFilter, JSON.stringify(next.overlays), next.imageUrl, next.sortOrder, next.active],
    );
    const lens = viewLens(rows[0]);
    await auditLens(req, 'lens.update', current.id, current, lens);
    res.json({ lens });
  }),
);

adminRouter.delete(
  '/:id',
  h(async (req, res) => {
    const before = await query(
      `SELECT id, key, label, emoji, description, css_filter, overlays, sort_order, active
       FROM live_lenses WHERE id::text = $1 OR key = $1 LIMIT 1`,
      [String(req.params.id)],
    );
    if (!before.rows[0]) throw new ApiError(404, 'LENS_NOT_FOUND', 'Lens not found.');
    const current = viewLens(before.rows[0]);
    await query('DELETE FROM live_lenses WHERE id = $1', [current.id]);
    await auditLens(req, 'lens.delete', current.id, current, null);
    res.json({ ok: true });
  }),
);

export { router as publicLensRouter, adminRouter as adminLensRouter };
export default router;
