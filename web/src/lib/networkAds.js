import { useEffect, useState } from 'react';

// v2: no first-run consent prompt — ads are on by default; only an explicit
// opt-out from Settings stores 'denied'. Old v1 'denied' values from the removed
// popup are ignored.
const CONSENT_KEY = 'earnify.adConsent.v2';
const listeners = new Set();
let configPromise = null;
let scriptPromise = null;

export function getAdConsent() {
  try {
    return window.localStorage.getItem(CONSENT_KEY) === 'denied' ? 'denied' : 'granted';
  } catch {
    return 'granted';
  }
}

export function setAdConsent(value) {
  const next = value === 'denied' ? 'denied' : 'granted';
  try { window.localStorage.setItem(CONSENT_KEY, next); } catch { /* ignore */ }
  listeners.forEach((listener) => {
    try { listener(next); } catch { /* ignore */ }
  });
}

export function subscribeAdConsent(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useAdConsent() {
  const [consent, setConsent] = useState(getAdConsent);
  useEffect(() => subscribeAdConsent(setConsent), []);
  return consent;
}

export function fetchNetworkAdsConfig(force = false) {
  if (!configPromise || force) {
    configPromise = fetch('/api/ads/network', { credentials: 'include' })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => data?.networkAds || {
        enabled: false, provider: 'adsense', client: '', slots: {}, adsterra: { banners: {}, pushUrl: '' },
      })
      .catch(() => ({
        enabled: false, provider: 'adsense', client: '', slots: {}, adsterra: { banners: {}, pushUrl: '' },
      }));
  }
  return configPromise;
}

export function useNetworkAdsConfig() {
  const [config, setConfig] = useState(null);
  useEffect(() => {
    let cancelled = false;
    fetchNetworkAdsConfig().then((value) => { if (!cancelled) setConfig(value); });
    return () => { cancelled = true; };
  }, []);
  return config;
}

export function loadAdSense(client) {
  if (!client || typeof document === 'undefined') return Promise.resolve(false);
  if (document.getElementById('earnify-adsense-script')) return Promise.resolve(true);
  if (scriptPromise) return scriptPromise;
  scriptPromise = new Promise((resolve) => {
    const script = document.createElement('script');
    script.id = 'earnify-adsense-script';
    script.async = true;
    script.crossOrigin = 'anonymous';
    script.src = `https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=${encodeURIComponent(client)}`;
    script.onload = () => resolve(true);
    script.onerror = () => {
      scriptPromise = null;
      script.remove();
      resolve(false);
    };
    document.head.appendChild(script);
  });
  return scriptPromise;
}

export function isNetworkAdsReady(config) {
  if (!config?.enabled) return false;
  if (config.provider === 'adsterra') {
    const banners = config.adsterra?.banners || {};
    const ready = (banner) => Boolean(banner?.key || banner?.src);
    return Boolean(
      ready(banners.feed) || ready(banners.post) || ready(banners.explore)
      || ready(banners.profile) || ready(banners.messages) || config.adsterra?.pushUrl,
    );
  }
  return Boolean(config.client);
}

export function loadAdsterraPush(url) {
  if (!url || typeof document === 'undefined') return false;
  if (document.getElementById('earnify-adsterra-push')) return true;
  const script = document.createElement('script');
  script.id = 'earnify-adsterra-push';
  script.async = true;
  script.dataset.cfasync = 'false';
  script.src = String(url).startsWith('//') ? `https:${url}` : String(url);
  script.onerror = () => script.remove();
  document.body.appendChild(script);
  return true;
}

export function loadNetworkAdScripts(config) {
  if (!config?.enabled) return;
  if (config.provider === 'adsterra') {
    if (config.adsterra?.pushUrl) loadAdsterraPush(config.adsterra.pushUrl);
    return;
  }
  if (config.client) loadAdSense(config.client);
}
