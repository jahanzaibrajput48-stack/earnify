import { Router } from 'express';
import { z } from 'zod';
import { query } from '../db.js';
import { requireAuth, requireVerified } from '../middleware/auth.js';
import { requireAdmin, requireAdmin2fa, requirePermission } from '../middleware/rbac.js';
import { uploadImage } from '../middleware/upload.js';
import { ApiError, h, uuid } from '../utils.js';

const router = Router();
router.use(requireAuth, requireVerified, requireAdmin, requireAdmin2fa, requirePermission('settings:phase'));

const KEY_RE = /^[a-z0-9][a-z0-9_-]{1,31}$/;
const GIFT_CODE_RE = /^[a-z0-9][a-z0-9_]{1,23}$/;
const ANIMATIONS = ['none', 'sparkle', 'burst', 'epic'];
const TIERS = ['common', 'rare', 'epic', 'legendary'];
const TARGET_TYPE = 'live_control';

async function audit(req, action, targetId, before, after) {
  await query(
    `INSERT INTO admin_audit_logs (admin_id, action, target_type, target_id, before, after, ip)
     VALUES ($1,$2,$3,$4,$5,$6,$7)`,
    [
      req.user.id,
      action,
      TARGET_TYPE,
      targetId ? String(targetId) : null,
      before ? JSON.stringify(before) : null,
      after ? JSON.stringify(after) : null,
      req.ip || null,
    ],
  ).catch(() => {});
}

function cleanImageUrl(raw) {
  const text = String(raw ?? '').trim();
  if (!text) return '';
  if (!/^\/uploads\/[A-Za-z0-9._-]+$/.test(text)) {
    throw new ApiError(400, 'INVALID_IMAGE', 'Image must be uploaded from the admin panel.');
  }
  return text;
}

function moneyValue(value, label) {
  const n = Number(value);
  if (!Number.isFinite(n) || n < 0.01 || n > 1000000) {
    throw new ApiError(400, 'INVALID_PRICE', `${label} must be between 0.01 and 1,000,000.`);
  }
  return n.toFixed(2);
}

const mapGift = (row) => ({
  id: row.id,
  code: row.code,
  name: row.name,
  emoji: row.emoji,
  priceEfy: Number(row.price_efy),
  currency: row.currency === 'diamond' ? 'diamond' : 'efy',
  tier: row.tier,
  animation: row.animation || 'sparkle',
  sortOrder: Number(row.sort_order || 0),
  active: row.active !== false,
});

const mapWallpaper = (row) => ({
  id: row.id,
  key: row.key,
  label: row.label,
  emoji: row.emoji,
  imageUrl: row.image_url || '',
  active: row.active !== false,
  sortOrder: Number(row.sort_order || 0),
});

const GIFT_SELECT = 'SELECT id, code, name, emoji, price_efy, currency, tier, animation, sort_order, active FROM gifts';
const WALLPAPER_SELECT = 'SELECT id, key, label, emoji, image_url, active, sort_order FROM live_wallpapers';

const giftSchema = z.object({
  code: z.string().trim().min(2).max(24).optional(),
  name: z.string().trim().min(1).max(40).optional(),
  emoji: z.string().trim().max(12).optional(),
  priceEfy: z.union([z.number(), z.string()]).optional(),
  currency: z.enum(['efy', 'diamond']).optional(),
  tier: z.string().trim().max(20).optional(),
  animation: z.enum(ANIMATIONS).optional(),
  sortOrder: z.coerce.number().int().min(0).max(9999).optional(),
  active: z.boolean().optional(),
});

const wallpaperSchema = z.object({
  key: z.string().trim().min(2).max(32).optional(),
  label: z.string().trim().min(1).max(40).optional(),
  emoji: z.string().trim().max(12).optional(),
  imageUrl: z.string().trim().max(260).optional(),
  sortOrder: z.coerce.number().int().min(0).max(9999).optional(),
  active: z.boolean().optional(),
});

router.post(
  '/upload',
  uploadImage.single('image'),
  h(async (req, res) => {
    if (!req.file) throw new ApiError(400, 'MEDIA_REQUIRED', 'Choose an image to upload.');
    res.status(201).json({ url: `/uploads/${req.file.filename}` });
  }),
);

router.get(
  '/gifts',
  h(async (_req, res) => {
    const { rows } = await query(`${GIFT_SELECT} ORDER BY sort_order ASC, name ASC`);
    res.json({ gifts: rows.map(mapGift), animations: ANIMATIONS });
  }),
);

router.post(
  '/gifts',
  h(async (req, res) => {
    const body = giftSchema.parse(req.body || {});
    const code = String(body.code || '').toLowerCase();
    if (!GIFT_CODE_RE.test(code)) {
      throw new ApiError(400, 'INVALID_GIFT', 'Gift code must be 2–24 lowercase letters, digits or underscores.');
    }
    if (!body.name) throw new ApiError(400, 'INVALID_GIFT', 'Gift name is required.');
    if (body.priceEfy === undefined) throw new ApiError(400, 'INVALID_GIFT', 'Gift price is required.');
    const tier = body.tier || 'common';
    if (!TIERS.includes(tier)) throw new ApiError(400, 'INVALID_GIFT', 'Tier must be common, rare, epic or legendary.');
    const exists = await query('SELECT id FROM gifts WHERE code = $1', [code]);
    if (exists.rows[0]) throw new ApiError(409, 'GIFT_EXISTS', 'A gift with this code already exists.');
    const price = moneyValue(body.priceEfy, 'Gift price');
    const { rows } = await query(
      `INSERT INTO gifts (id, code, name, emoji, price_efy, currency, tier, animation, sort_order, active)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
       RETURNING id, code, name, emoji, price_efy, currency, tier, animation, sort_order, active`,
      [
        uuid(),
        code,
        body.name,
        body.emoji || '🎁',
        price,
        body.currency || 'efy',
        tier,
        body.animation || 'sparkle',
        body.sortOrder ?? 100,
        body.active !== false,
      ],
    );
    const gift = mapGift(rows[0]);
    await audit(req, 'live.gift.create', gift.id, null, gift);
    res.status(201).json({ gift });
  }),
);

router.patch(
  '/gifts/:id',
  h(async (req, res) => {
    const before = await query('SELECT * FROM gifts WHERE id::text = $1 LIMIT 1', [String(req.params.id)]);
    if (!before.rows[0]) throw new ApiError(404, 'GIFT_NOT_FOUND', 'Gift not found.');
    const current = mapGift(before.rows[0]);
    const body = giftSchema.parse(req.body || {});
    const nextTier = body.tier ?? current.tier;
    if (!TIERS.includes(nextTier)) throw new ApiError(400, 'INVALID_GIFT', 'Tier must be common, rare, epic or legendary.');
    const next = {
      name: body.name ?? current.name,
      emoji: body.emoji ?? current.emoji,
      priceEfy: body.priceEfy !== undefined ? moneyValue(body.priceEfy, 'Gift price') : Number(current.priceEfy).toFixed(2),
      currency: body.currency ?? current.currency,
      tier: nextTier,
      animation: body.animation ?? current.animation,
      sortOrder: body.sortOrder ?? current.sortOrder,
      active: body.active ?? current.active,
    };
    const { rows } = await query(
      `UPDATE gifts SET name=$2, emoji=$3, price_efy=$4, currency=$5, tier=$6, animation=$7, sort_order=$8, active=$9
       WHERE id=$1
       RETURNING id, code, name, emoji, price_efy, currency, tier, animation, sort_order, active`,
      [current.id, next.name, next.emoji, next.priceEfy, next.currency, next.tier, next.animation, next.sortOrder, next.active],
    );
    const gift = mapGift(rows[0]);
    await audit(req, 'live.gift.update', current.id, current, gift);
    res.json({ gift });
  }),
);

router.delete(
  '/gifts/:id',
  h(async (req, res) => {
    const before = await query('SELECT * FROM gifts WHERE id::text = $1 LIMIT 1', [String(req.params.id)]);
    if (!before.rows[0]) throw new ApiError(404, 'GIFT_NOT_FOUND', 'Gift not found.');
    const current = mapGift(before.rows[0]);
    const used = await query('SELECT 1 FROM live_gifts WHERE gift_id = $1::uuid LIMIT 1', [current.id]);
    if (used.rows[0]) {
      const { rows } = await query(
        `UPDATE gifts SET active = FALSE WHERE id = $1
         RETURNING id, code, name, emoji, price_efy, currency, tier, animation, sort_order, active`,
        [current.id],
      );
      const gift = mapGift(rows[0]);
      await audit(req, 'live.gift.deactivate', current.id, current, gift);
      return res.json({ ok: true, deactivated: true, gift });
    }
    await query('DELETE FROM gifts WHERE id = $1', [current.id]);
    await audit(req, 'live.gift.delete', current.id, current, null);
    res.json({ ok: true });
  }),
);

router.get(
  '/wallpapers',
  h(async (_req, res) => {
    const { rows } = await query(`${WALLPAPER_SELECT} ORDER BY sort_order ASC, label ASC`);
    res.json({ wallpapers: rows.map(mapWallpaper) });
  }),
);

router.post(
  '/wallpapers',
  h(async (req, res) => {
    const body = wallpaperSchema.parse(req.body || {});
    const key = String(body.key || '').toLowerCase();
    if (!KEY_RE.test(key)) {
      throw new ApiError(400, 'INVALID_WALLPAPER', 'Key must be lowercase letters, digits, _ or - (2–32 chars).');
    }
    if (!body.label) throw new ApiError(400, 'INVALID_WALLPAPER', 'Wallpaper label is required.');
    const exists = await query('SELECT id FROM live_wallpapers WHERE key = $1', [key]);
    if (exists.rows[0]) throw new ApiError(409, 'WALLPAPER_EXISTS', 'A wallpaper with this key already exists.');
    const { rows } = await query(
      `INSERT INTO live_wallpapers (id, key, label, emoji, image_url, active, sort_order)
       VALUES ($1,$2,$3,$4,$5,$6,$7)
       RETURNING id, key, label, emoji, image_url, active, sort_order`,
      [
        uuid(),
        key,
        body.label,
        body.emoji || '🖼️',
        cleanImageUrl(body.imageUrl),
        body.active !== false,
        body.sortOrder ?? 100,
      ],
    );
    const wallpaper = mapWallpaper(rows[0]);
    await audit(req, 'live.wallpaper.create', wallpaper.id, null, wallpaper);
    res.status(201).json({ wallpaper });
  }),
);

router.patch(
  '/wallpapers/:id',
  h(async (req, res) => {
    const before = await query('SELECT * FROM live_wallpapers WHERE id::text = $1 LIMIT 1', [String(req.params.id)]);
    if (!before.rows[0]) throw new ApiError(404, 'WALLPAPER_NOT_FOUND', 'Wallpaper not found.');
    const current = mapWallpaper(before.rows[0]);
    const body = wallpaperSchema.parse(req.body || {});
    if (body.active === false && current.active) {
      const active = await query('SELECT COUNT(*)::int AS c FROM live_wallpapers WHERE active = TRUE');
      if (Number(active.rows[0].c) <= 1) {
        throw new ApiError(400, 'LAST_WALLPAPER', 'At least one active wallpaper is required.');
      }
    }
    const next = {
      label: body.label ?? current.label,
      emoji: body.emoji ?? current.emoji,
      imageUrl: body.imageUrl !== undefined ? cleanImageUrl(body.imageUrl) : current.imageUrl,
      sortOrder: body.sortOrder ?? current.sortOrder,
      active: body.active ?? current.active,
    };
    const { rows } = await query(
      `UPDATE live_wallpapers SET label=$2, emoji=$3, image_url=$4, sort_order=$5, active=$6, updated_at=now()
       WHERE id=$1
       RETURNING id, key, label, emoji, image_url, active, sort_order`,
      [current.id, next.label, next.emoji, next.imageUrl, next.sortOrder, next.active],
    );
    const wallpaper = mapWallpaper(rows[0]);
    await audit(req, 'live.wallpaper.update', current.id, current, wallpaper);
    res.json({ wallpaper });
  }),
);

router.delete(
  '/wallpapers/:id',
  h(async (req, res) => {
    const before = await query('SELECT * FROM live_wallpapers WHERE id::text = $1 LIMIT 1', [String(req.params.id)]);
    if (!before.rows[0]) throw new ApiError(404, 'WALLPAPER_NOT_FOUND', 'Wallpaper not found.');
    const current = mapWallpaper(before.rows[0]);
    const count = await query('SELECT COUNT(*)::int AS c FROM live_wallpapers');
    if (Number(count.rows[0].c) <= 1) {
      throw new ApiError(400, 'LAST_WALLPAPER', 'At least one wallpaper is required.');
    }
    await query('DELETE FROM live_wallpapers WHERE id = $1', [current.id]);
    await audit(req, 'live.wallpaper.delete', current.id, current, null);
    res.json({ ok: true });
  }),
);

export default router;
