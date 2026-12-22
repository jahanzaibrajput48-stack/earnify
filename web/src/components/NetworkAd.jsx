import { useEffect, useRef, useState } from 'react';
import {
  loadAdSense, loadNetworkAdScripts, useAdConsent, useNetworkAdsConfig,
} from '../lib/networkAds.js';

function AdsterraBanner({ adKey, adSrc, size, className = '' }) {
  const [w, h] = String(size || '300x250').split('x').map(Number);
  const width = Number.isFinite(w) && w > 0 ? w : 300;
  const height = Number.isFinite(h) && h > 0 ? h : 250;
  const params = new URLSearchParams();
  if (adKey) params.set('key', adKey);
  if (adSrc) params.set('src', adSrc);
  params.set('size', `${width}x${height}`);
  const src = `/ads-frame.html?${params.toString()}`;
  const boxRef = useRef(null);
  const [scale, setScale] = useState(1);
  useEffect(() => {
    const box = boxRef.current;
    if (!box) return undefined;
    const update = () => {
      const available = box.clientWidth;
      setScale(available > 0 && available < width ? available / width : 1);
    };
    update();
    if (typeof ResizeObserver === 'undefined') {
      window.addEventListener('resize', update);
      return () => window.removeEventListener('resize', update);
    }
    const observer = new ResizeObserver(update);
    observer.observe(box);
    return () => observer.disconnect();
  }, [width]);
  return (
    <aside className={`network-ad network-ad-adsterra ${className}`.trim()} aria-label="Sponsored advertisement">
      <span className="network-ad-tag">Ad</span>
      <div ref={boxRef} className="network-ad-fit-box">
        <div className="network-ad-fit" style={{ width: Math.round(width * scale), height: Math.round(height * scale) }}>
          <iframe
            key={src}
            title="Advertisement"
            className="network-ad-frame"
            src={src}
            width={width}
            height={height}
            style={{ width, height, transform: scale < 1 ? `scale(${scale})` : undefined, transformOrigin: 'top left' }}
            scrolling="no"
            frameBorder="0"
          />
        </div>
      </div>
    </aside>
  );
}

export function NetworkAd({ placement = 'feed', className = '' }) {
  const config = useNetworkAdsConfig();
  const consent = useAdConsent();
  const pushed = useRef(false);
  const enabled = Boolean(config?.enabled);
  const provider = config?.provider === 'adsterra' ? 'adsterra' : 'adsense';
  const granted = consent === 'granted';
  const client = enabled && provider === 'adsense' ? String(config.client || '') : '';
  const slot = String(config?.slots?.[placement] || '');
  const adsterraBanner = provider === 'adsterra' ? config?.adsterra?.banners?.[placement] : null;

  useEffect(() => {
    if (!granted || !enabled) return undefined;
    if (provider === 'adsterra') {
      loadNetworkAdScripts(config);
      return undefined;
    }
    if (!client || !slot) return undefined;
    let cancelled = false;
    pushed.current = false;
    loadAdSense(client).then((ok) => {
      if (!ok || cancelled || pushed.current) return;
      try {
        pushed.current = true;
        window.adsbygoogle = window.adsbygoogle || [];
        window.adsbygoogle.push({});
      } catch { /* ad blocker or script blocked */ }
    });
    return () => { cancelled = true; };
  }, [granted, enabled, provider, client, slot, config]);

  if (!granted || !enabled) return null;

  if (provider === 'adsterra') {
    if (!adsterraBanner?.key && !adsterraBanner?.src) return null;
    return (
      <AdsterraBanner
        adKey={adsterraBanner.key ? String(adsterraBanner.key) : ''}
        adSrc={adsterraBanner.src ? String(adsterraBanner.src) : ''}
        size={adsterraBanner.size}
        className={className}
      />
    );
  }

  if (!client || !slot) return null;

  return (
    <aside className={`network-ad ${className}`.trim()} aria-label="Sponsored advertisement">
      <span className="network-ad-tag">Ad</span>
      <ins
        key={`${client}:${slot}`}
        className="adsbygoogle network-ad-unit"
        style={{ display: 'block' }}
        data-ad-client={client}
        data-ad-slot={slot}
        data-ad-format="auto"
        data-full-width-responsive="true"
      />
    </aside>
  );
}
