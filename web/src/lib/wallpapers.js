import { api } from './api.js';

export const FALLBACK_WALLPAPERS = [
  { key: 'midnight', label: 'Midnight', emoji: '🌌', imageUrl: '' },
  { key: 'sunset', label: 'Sunset', emoji: '🌅', imageUrl: '' },
  { key: 'ocean', label: 'Ocean', emoji: '🌊', imageUrl: '' },
  { key: 'aurora', label: 'Aurora', emoji: '🌠', imageUrl: '' },
  { key: 'rose', label: 'Rose', emoji: '🌹', imageUrl: '' },
  { key: 'forest', label: 'Forest', emoji: '🌲', imageUrl: '' },
  { key: 'gold', label: 'Gold', emoji: '✨', imageUrl: '' },
  { key: 'neon', label: 'Neon', emoji: '💜', imageUrl: '' },
];

function normalizeWallpaper(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const key = String(raw.key || '').trim().toLowerCase().slice(0, 32);
  if (!/^[a-z0-9][a-z0-9_-]{1,31}$/.test(key)) return null;
  const imageUrl = String(raw.imageUrl || raw.image_url || '').trim();
  return {
    key,
    label: String(raw.label || key).slice(0, 40),
    emoji: String(raw.emoji || '🖼️').slice(0, 12),
    imageUrl: /^\/uploads\/[A-Za-z0-9._-]+$/.test(imageUrl) ? imageUrl : '',
  };
}

let cache = null;
let inflight = null;

export function getCachedWallpapers() {
  return cache || FALLBACK_WALLPAPERS;
}

export function fetchWallpapers({ force = false } = {}) {
  if (cache && !force) return Promise.resolve(cache);
  if (inflight && !force) return inflight;
  inflight = api.get('/live/wallpapers')
    .then((data) => {
      const list = Array.isArray(data?.wallpapers)
        ? data.wallpapers.map(normalizeWallpaper).filter(Boolean)
        : [];
      const next = list.length ? list : FALLBACK_WALLPAPERS;
      cache = next;
      return next;
    })
    .catch(() => {
      if (!cache) cache = FALLBACK_WALLPAPERS;
      return cache;
    })
    .finally(() => { inflight = null; });
  return inflight;
}

export function findWallpaper(list, key) {
  const items = Array.isArray(list) && list.length ? list : getCachedWallpapers();
  return items.find((item) => item.key === (key || '')) || items[0] || FALLBACK_WALLPAPERS[0];
}
