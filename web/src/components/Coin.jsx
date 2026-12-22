import { useId } from 'react';
import { formatEfy } from '../lib/format.js';

export function CoinMark({ size = 32, className = '' }) {
  const uid = useId().replace(/[^a-zA-Z0-9_-]/g, '');
  const rim = `coin-rim-${uid}`;
  const face = `coin-face-${uid}`;
  const mono = `coin-mono-${uid}`;
  return (
    <svg
      className={`coin-mark ${className}`}
      width={size}
      height={size}
      viewBox="0 0 64 64"
      role="img"
      aria-label="EarnCoin"
    >
      <defs>
        <linearGradient id={rim} x1="10" y1="5" x2="55" y2="61" gradientUnits="userSpaceOnUse">
          <stop offset="0" stopColor="#F8D07B" />
          <stop offset="0.42" stopColor="#EBAE4E" />
          <stop offset="0.78" stopColor="#CE8833" />
          <stop offset="1" stopColor="#A96A22" />
        </linearGradient>
        <linearGradient id={face} x1="18" y1="12" x2="46" y2="54" gradientUnits="userSpaceOnUse">
          <stop offset="0" stopColor="#FFFDF7" />
          <stop offset="0.55" stopColor="#FBEFD8" />
          <stop offset="1" stopColor="#F2DEB8" />
        </linearGradient>
        <linearGradient id={mono} x1="24" y1="19" x2="43" y2="47" gradientUnits="userSpaceOnUse">
          <stop offset="0" stopColor="#C4663A" />
          <stop offset="1" stopColor="#93401F" />
        </linearGradient>
      </defs>
      <circle cx="32" cy="32" r="31" fill={`url(#${rim})`} />
      <circle cx="32" cy="32" r="29.4" fill="none" stroke="#FFF6DC" strokeOpacity="0.55" strokeWidth="1.1" />
      <circle cx="32" cy="32" r="27.2" fill="none" stroke="#8E5717" strokeOpacity="0.28" strokeWidth="0.9" strokeDasharray="1.4 4.2" />
      <circle cx="32" cy="32" r="24.2" fill={`url(#${face})`} stroke="#E5C68C" strokeWidth="1.2" />
      <path d="M22.6 18.6h19v5.5H28.4v4.6h11v5.3h-11v4.6h13.2v5.6H22.6V18.6Z" fill={`url(#${mono})`} />
      <path d="M15.3 25.6a19.4 19.4 0 0 1 11-10.4" fill="none" stroke="#FFFAE8" strokeOpacity="0.7" strokeWidth="2.2" strokeLinecap="round" />
    </svg>
  );
}

export function Efy({ value, compact = false, unit = true, className = '', plain = false }) {
  return (
    <span className={`efy ${plain ? 'plain' : 'gold'} ${className}`}>
      {formatEfy(value, { compact })}
      {unit && <span className="unit">EFY</span>}
    </span>
  );
}

export function Brand({ size = 40, showText = true, tagline = 'EARN · WATCH · SHARE' }) {
  return (
    <span className="brand" style={{ padding: 0 }}>
      <CoinMark size={size} className="brand-mark" />
      {showText && (
        <span className="brand-text">
          <span className="brand-name">
            <span>Earnify</span>
          </span>
          <span className="brand-tag">{tagline}</span>
        </span>
      )}
    </span>
  );
}
