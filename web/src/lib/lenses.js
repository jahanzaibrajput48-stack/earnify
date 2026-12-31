import { api } from './api.js';

export const NO_LENS = {
  key: '',
  label: 'None',
  emoji: '🚫',
  description: 'No lens',
  cssFilter: 'none',
  overlays: {},
  imageUrl: '',
};

export const FALLBACK_LENSES = [
  { key: 'warm', label: 'Warm', emoji: '☀️', cssFilter: 'sepia(0.35) saturate(1.25) hue-rotate(-12deg) brightness(1.05)', overlays: { vignette: 0.12 } },
  { key: 'cool', label: 'Cool', emoji: '❄️', cssFilter: 'saturate(1.1) hue-rotate(14deg) brightness(1.03)', overlays: {} },
  { key: 'vivid', label: 'Vivid', emoji: '🌈', cssFilter: 'saturate(1.6) contrast(1.1)', overlays: {} },
  { key: 'mono', label: 'Mono', emoji: '🎞️', cssFilter: 'grayscale(1) contrast(1.08)', overlays: { grain: 0.18 } },
  { key: 'dream', label: 'Dream', emoji: '☁️', cssFilter: 'saturate(1.3) brightness(1.1) contrast(0.9)', overlays: { vignette: 0.1, glow: { color: '#ffd8ef', alpha: 0.22 } } },
  { key: 'vintage', label: 'Vintage', emoji: '📷', cssFilter: 'sepia(0.55) contrast(1.06) brightness(0.96)', overlays: { vignette: 0.35, grain: 0.22 } },
];

function num(value, fallback = 0) {
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

function cleanColor(value, fallback) {
  const raw = String(value ?? '').trim();
  return /^#[0-9a-fA-F]{3,8}$/.test(raw) ? raw : fallback;
}

export function normalizeLens(raw) {
  if (!raw || typeof raw !== 'object') return NO_LENS;
  const key = String(raw.key || '').trim().toLowerCase().slice(0, 32);
  if (!key) return NO_LENS;
  const src = raw.overlays && typeof raw.overlays === 'object' ? raw.overlays : {};
  const overlays = {};
  if (src.vignette !== undefined) overlays.vignette = Math.min(1, Math.max(0, num(src.vignette)));
  if (src.grain !== undefined) overlays.grain = Math.min(1, Math.max(0, num(src.grain)));
  if (src.scanlines !== undefined) overlays.scanlines = Math.min(1, Math.max(0, num(src.scanlines)));
  if (src.tint && typeof src.tint === 'object') {
    overlays.tint = {
      color: cleanColor(src.tint.color, '#ffffff'),
      alpha: Math.min(1, Math.max(0, num(src.tint.alpha, 0.15))),
      mode: typeof src.tint.mode === 'string' ? src.tint.mode : 'soft-light',
    };
  }
  if (src.gradient && typeof src.gradient === 'object') {
    const colors = (Array.isArray(src.gradient.colors) ? src.gradient.colors : [])
      .map((c) => cleanColor(c, '')).filter(Boolean).slice(0, 3);
    if (colors.length) {
      overlays.gradient = {
        colors,
        angle: num(src.gradient.angle, 135),
        alpha: Math.min(1, Math.max(0, num(src.gradient.alpha, 0.3))),
        mode: typeof src.gradient.mode === 'string' ? src.gradient.mode : 'screen',
      };
    }
  }
  if (src.glow && typeof src.glow === 'object') {
    overlays.glow = {
      color: cleanColor(src.glow.color, '#ffffff'),
      alpha: Math.min(1, Math.max(0, num(src.glow.alpha, 0.25))),
    };
  }
  if (src.frame && typeof src.frame === 'object') {
    overlays.frame = {
      color: cleanColor(src.frame.color, '#ffffff'),
      alpha: Math.min(1, Math.max(0, num(src.frame.alpha, 0.8))),
      width: Math.min(0.2, Math.max(0, num(src.frame.width, 0.012))),
      inset: Math.min(0.3, Math.max(0, num(src.frame.inset, 0.02))),
      radius: Math.min(0.5, Math.max(0, num(src.frame.radius, 0.04))),
    };
  }
  if (Array.isArray(src.stickers)) {
    const stickers = src.stickers.map((item) => ({
      emoji: String(item?.emoji ?? '').trim().slice(0, 12),
      x: Math.min(1, Math.max(0, num(item?.x, 0.5))),
      y: Math.min(1, Math.max(0, num(item?.y, 0.5))),
      size: Math.min(0.4, Math.max(0.02, num(item?.size, 0.08))),
    })).filter((item) => item.emoji).slice(0, 8);
    if (stickers.length) overlays.stickers = stickers;
  }
  const imageRaw = String(raw.imageUrl || raw.image_url || '').trim();
  return {
    key,
    label: String(raw.label || key).slice(0, 40),
    emoji: String(raw.emoji || '✨').slice(0, 12),
    description: String(raw.description || '').slice(0, 120),
    cssFilter: String(raw.cssFilter || raw.css_filter || 'none').slice(0, 300) || 'none',
    overlays,
    imageUrl: /^\/uploads\/[A-Za-z0-9._-]+$/.test(imageRaw) ? imageRaw : '',
  };
}

let cache = null;
let inflight = null;

export function getCachedLenses() {
  return cache || [NO_LENS, ...FALLBACK_LENSES];
}

export function fetchLenses({ force = false } = {}) {
  if (cache && !force) return Promise.resolve(cache);
  if (inflight && !force) return inflight;
  inflight = api.get('/lenses')
    .then((data) => {
      const list = Array.isArray(data?.lenses) ? data.lenses.map(normalizeLens).filter((item) => item.key) : [];
      const next = [NO_LENS, ...(list.length ? list : FALLBACK_LENSES)];
      cache = next;
      return next;
    })
    .catch(() => {
      if (!cache) cache = [NO_LENS, ...FALLBACK_LENSES];
      return cache;
    })
    .finally(() => { inflight = null; });
  return inflight;
}

export function findLens(lenses, key) {
  const list = Array.isArray(lenses) && lenses.length ? lenses : getCachedLenses();
  return list.find((item) => item.key === (key || '')) || NO_LENS;
}
