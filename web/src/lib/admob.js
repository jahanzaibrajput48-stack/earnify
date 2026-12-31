import { Capacitor, registerPlugin } from '@capacitor/core';

const AdMob = registerPlugin('AdMob');
const INIT_TIMEOUT_MS = 12000;
export const AD_LOAD_TIMEOUT_MS = 30000;
export const ADMOB_COOLDOWN_MS = 5 * 60 * 1000;
let initPromise = null;
let cooldownUntil = 0;

export function markAdMobCooldown(ms = ADMOB_COOLDOWN_MS) {
  cooldownUntil = Date.now() + ms;
}

export function isAdMobCoolingDown() {
  return Date.now() < cooldownUntil;
}

export function admobFailureStage(error) {
  const code = String(error?.message || error || '');
  if (code === 'AD_LOAD_TIMEOUT' || code === 'ADMOB_INIT_TIMEOUT') return 'load timeout';
  if (/could not be shown|can be shown/i.test(code)) return 'show error';
  return 'load error';
}

export function admobErrorNote(error) {
  const code = String(error?.message || error || '');
  if (code === 'AD_LOAD_TIMEOUT' || code === 'ADMOB_INIT_TIMEOUT') {
    return 'Ad is taking too long — check internet and Google Play Services, then try again.';
  }
  if (/publisher data not found/i.test(code)) {
    return 'AdMob inventory is not ready (publisher data not found). Loading a local ad instead.';
  }
  if (/no fill|NO_FILL/i.test(code)) {
    return 'No AdMob ad is available right now — loading a local ad instead.';
  }
  if (/could not be shown|can be shown/i.test(code)) {
    return 'Ad could not be shown — please try again.';
  }
  if (code) return `Ad could not load — ${code.slice(0, 90)}`;
  return 'Ad could not load — check your internet and try again.';
}

export function getAdMobPlugin() {
  if (typeof window === 'undefined' || !Capacitor.isNativePlatform()) return null;
  if (typeof Capacitor.isPluginAvailable === 'function' && !Capacitor.isPluginAvailable('AdMob')) return null;
  return AdMob;
}

export function isAdMobRewardedAvailable(config) {
  return Boolean(getAdMobPlugin() && config?.enabled && config?.unitId);
}

export function reportAdMobFailure(stage, detail = '') {
  if (typeof window === 'undefined') return;
  try {
    const message = `AdMob ${stage}${detail ? `: ${detail}` : ''}`.trim().slice(0, 280);
    const page = `${window.location.pathname}${window.location.hash || ''}`.slice(0, 200);
    fetch('/api/client-errors', {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      keepalive: true,
      body: JSON.stringify({ kind: 'error', message, page }),
    }).catch(() => {});
  } catch { /* reporting must never throw */ }
}

export function withTimeout(promise, ms, code) {
  let timer = 0;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(code)), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

export async function initializeAdMob() {
  const plugin = getAdMobPlugin();
  if (!plugin) throw new Error('AdMob is not available in this build.');
  if (!initPromise) {
    initPromise = withTimeout(plugin.initialize({}), INIT_TIMEOUT_MS, 'ADMOB_INIT_TIMEOUT')
      .catch((error) => {
        initPromise = null;
        throw error;
      });
  }
  await initPromise;
  return true;
}
