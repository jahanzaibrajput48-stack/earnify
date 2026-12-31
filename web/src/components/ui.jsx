import { useEffect, useId } from 'react';
import { createPortal } from 'react-dom';
import { useBackHandler } from '../lib/backNav.js';
import { X, Inbox, ShieldAlert } from 'lucide-react';
import { CoinMark } from './Coin.jsx';

export function Spinner({ dark = false }) {
  return <span className={`spinner ${dark ? 'dark' : ''}`} aria-hidden />;
}

const SNOW_FLAKES = [
  { x: 22, y: 34, r: 1.7, d: 0.2, dur: 7.4 },
  { x: 48, y: 22, r: 1.2, d: 2.6, dur: 8.2 },
  { x: 74, y: 44, r: 2.1, d: 1.1, dur: 9.1 },
  { x: 99, y: 26, r: 1.4, d: 4.3, dur: 7.8 },
  { x: 121, y: 40, r: 1.9, d: 0.8, dur: 8.6 },
  { x: 146, y: 24, r: 1.2, d: 3.4, dur: 9.4 },
  { x: 170, y: 46, r: 1.6, d: 5.2, dur: 7.2 },
  { x: 194, y: 28, r: 2.2, d: 1.8, dur: 8.9 },
  { x: 219, y: 40, r: 1.3, d: 4.9, dur: 7.6 },
  { x: 243, y: 22, r: 1.8, d: 0.5, dur: 9.8 },
  { x: 267, y: 44, r: 1.2, d: 3.9, dur: 8.1 },
  { x: 291, y: 30, r: 1.7, d: 2.2, dur: 7.9 },
  { x: 307, y: 48, r: 1.3, d: 5.6, dur: 9.2 },
];

function WinterScene() {
  const uid = useId().replace(/[^a-zA-Z0-9_-]/g, '');
  const glow = `winter-glow-${uid}`;
  const sky = `winter-sky-${uid}`;
  const clip = `winter-clip-${uid}`;
  return (
    <svg className="winter-scene" viewBox="0 0 320 190" role="img" aria-label="A child warming up by a campfire in the snow">
      <defs>
        <linearGradient id={sky} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#f2f6fa" />
          <stop offset="1" stopColor="#e9eef3" />
        </linearGradient>
        <radialGradient id={glow} cx="0.5" cy="0.5" r="0.5">
          <stop offset="0" stopColor="#ffb45c" stopOpacity="0.6" />
          <stop offset="0.55" stopColor="#f0a24a" stopOpacity="0.24" />
          <stop offset="1" stopColor="#f0a24a" stopOpacity="0" />
        </radialGradient>
        <clipPath id={clip}>
          <rect x="6" y="10" width="308" height="170" rx="24" />
        </clipPath>
      </defs>

      <rect x="6" y="10" width="308" height="170" rx="24" fill={`url(#${sky})`} stroke="#e0e7ee" strokeWidth="1.2" />

      <g clipPath={`url(#${clip})`}>
        <circle cx="268" cy="44" r="20" fill="#ffffff" opacity="0.55" />
        <circle cx="268" cy="44" r="11.5" fill="#fffdf5" opacity="0.95" />

        <path d="M6 134 Q 62 116 120 128 T 236 126 T 314 130 V 156 H 6 Z" fill="#e4eaf1" />
        <path d="M54 136 L61 117 L68 136 Z" fill="#d7e1ea" />
        <path d="M72 138 L80 114 L88 138 Z" fill="#dde6ee" />

        <path d="M6 154 Q 80 146 160 152 T 314 147 V 180 H 6 Z" fill="#ffffff" />
        <ellipse cx="72" cy="154" rx="16" ry="3.2" fill="#f4f8fb" />
        <ellipse cx="284" cy="150" rx="20" ry="3.6" fill="#f4f8fb" />
        <ellipse cx="213" cy="163" rx="38" ry="5.5" fill="#ffffff" />

        <circle className="fire-glow" cx="213" cy="141" r="52" fill={`url(#${glow})`} />

        <g strokeLinecap="round" strokeLinejoin="round">
          <path className="smoke" d="M212 112 C 204 102 220 95 212 84 C 206 76 219 70 214 60" fill="none" stroke="#c5c9cd" strokeWidth="3.4" opacity="0.55" />
          <path className="smoke smoke-2" d="M217 110 C 211 102 224 94 217 84 C 212 77 223 72 219 64" fill="none" stroke="#c5c9cd" strokeWidth="2.2" opacity="0.35" />
        </g>

        <g>
          <rect x="194" y="155.5" width="38" height="7.5" rx="3.75" fill="#7a4e2c" transform="rotate(9 213 159)" />
          <rect x="194" y="155.5" width="38" height="7.5" rx="3.75" fill="#8a5a33" transform="rotate(-9 213 159)" />
          <circle cx="196.5" cy="151" r="3" fill="#c69a6b" />
          <circle cx="230" cy="151.5" r="3" fill="#c69a6b" />
        </g>

        <g className="flames">
          <path className="flame flame-outer" d="M213 157 C 199 146 200 131 210 118 C 211 132 216 135 217 124 C 228 136 226 150 219 157 Z" fill="#f2a23c" />
          <path className="flame flame-mid" d="M213 157 C 204 149 205 138 211 128 C 212 139 216 141 217 133 C 223 142 220 152 217 157 Z" fill="#e2703a" />
          <path className="flame flame-core" d="M213 157 C 208 152 208 145 212 138 C 214 144 216 146 216 150 C 215 154 214 156 213 157 Z" fill="#ffd98c" />
        </g>
        <circle className="ember ember-1" cx="209" cy="128" r="1.5" fill="#ffcf7a" />
        <circle className="ember ember-2" cx="219" cy="124" r="1.2" fill="#ffcf7a" />
        <circle className="ember ember-3" cx="214" cy="116" r="1" fill="#ffcf7a" />

        <g>
          <rect x="112" y="147" width="46" height="9" rx="4.5" fill="#8a5a33" transform="rotate(-4 135 151)" />
          <circle cx="115" cy="147.5" r="3.6" fill="#c69a6b" />
        </g>

        <g transform="translate(-17.6 -18.2) scale(1.12)">
          <g className="child">
            <path d="M171 154 L 186 154 L 186 158.5 L 170 158.5 Z" fill="#2e2821" />
            <path d="M154 146 L 171 138 L 178 152 L 171 156 Z" fill="#2e2821" />
            <path d="M132 152 C 130 144 131 135 137 130 L 150 127 C 156 128 158 134 157 141 L 155 152 Z" fill="#2e2821" />
            <path d="M151 132 L 169 137 L 168 143 L 150 139 Z" fill="#2e2821" />
            <circle cx="169" cy="140" r="3.2" fill="#2e2821" />
            <circle cx="147" cy="119.5" r="9.6" fill="#2e2821" />
            <path d="M138.6 116 Q 147 104.5 155.4 116 L 155.4 119.2 Q 147 112.6 138.6 119.2 Z" fill="#b4552f" />
            <circle cx="147" cy="104.6" r="2.8" fill="#f3e6d2" />
            <path d="M139 124.5 Q 147 128 155 124.5 L 155 129.5 Q 147 132.5 139 129.5 Z" fill="#b4552f" />
          </g>
        </g>

        {SNOW_FLAKES.map((f, i) => (
          <circle
            key={i}
            className="flake"
            cx={f.x}
            cy={f.y}
            r={f.r}
            fill="#ffffff"
            stroke="rgba(120, 140, 160, 0.55)"
            strokeWidth="0.6"
            style={{ animationDelay: `${f.d}s`, animationDuration: `${f.dur}s` }}
          />
        ))}
      </g>
    </svg>
  );
}

const FROST_PATH = 'M2.9 20.2 A31.4 31.4 0 0 1 61.1 20.2 L59.2 25.6 L58.1 20.9 L56.4 26.3 L55.1 20.4 L53.2 23.6 L51.6 16.9 L49.4 20.5 L47.9 13.4 L45.8 17.2 L44.4 10.8 L42.3 14.6 L40.8 8.6 L38.6 12.2 L37.1 6.6 L35 9.6 L33.5 4.8 L31.4 8.3 L29.9 4.4 L28 8.9 L26.4 5.6 L24.6 10.4 L23.1 7.4 L21.3 12.6 L19.8 9.6 L18.2 15 L16.7 12.2 L15.3 18.1 L13.9 15.6 L12.6 21 L11.3 18.8 L10.2 23.7 L8.9 21.7 L7.6 26.2 L6.2 24.2 L4.9 27.2 L3.4 25.2 Z';

function FrostCap() {
  const uid = useId().replace(/[^a-zA-Z0-9_-]/g, '');
  const frost = `frost-${uid}`;
  return (
    <svg className="loading-snowcap" viewBox="0 0 64 64" aria-hidden="true">
      <defs>
        <linearGradient id={frost} x1="32" y1="0" x2="32" y2="28" gradientUnits="userSpaceOnUse">
          <stop offset="0" stopColor="#FFFFFF" />
          <stop offset="0.55" stopColor="#F3FAFE" />
          <stop offset="1" stopColor="#DCEFF9" />
        </linearGradient>
      </defs>
      <path d={FROST_PATH} fill={`url(#${frost})`} stroke="#CFE6F4" strokeWidth="0.8" strokeLinejoin="round" strokeOpacity="0.7" />
      <path d="M39.5 6.3 L40.1 8.7 L42.5 9.3 L40.1 9.9 L39.5 12.3 L38.9 9.9 L36.5 9.3 L38.9 8.7 Z" fill="#FFFFFF" />
      <path d="M25.2 6.4 L25.6 8.2 L27.4 8.6 L25.6 9 L25.2 10.8 L24.8 9 L23 8.6 L24.8 8.2 Z" fill="#FFFFFF" opacity="0.95" />
      <circle cx="47" cy="8.2" r="0.6" fill="#FFFFFF" opacity="0.9" />
      <circle cx="20" cy="13.5" r="0.55" fill="#FFFFFF" opacity="0.85" />
      <circle cx="55" cy="13" r="0.5" fill="#FFFFFF" opacity="0.8" />
      <circle cx="34" cy="13" r="0.45" fill="#FFFFFF" opacity="0.8" />
      <circle cx="12.5" cy="17.5" r="0.5" fill="#FFFFFF" opacity="0.75" />
    </svg>
  );
}

export function Loading({ label = 'Loading your Earnify…' }) {
  return (
    <div className="loading-page">
      <div className="loading-logo">
        <span className="loading-coin">
          <CoinMark size={52} />
          <FrostCap />
        </span>
        <span>{label}</span>
      </div>
      <WinterScene />
    </div>
  );
}

export function Toggle({ checked, onChange, disabled = false, gold = false, label }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={Boolean(checked)}
      aria-label={label}
      className={`switch ${gold ? 'gold' : ''} ${checked ? 'on' : ''}`}
      onClick={() => !disabled && onChange?.(!checked)}
      disabled={disabled}
    />
  );
}

export function SwitchRow({ title, description, checked, onChange, disabled = false, gold = false, lockedNote }) {
  return (
    <div className="switch-row">
      <div className="switch-copy">
        <strong>{title}</strong>
        {description && <span>{description}</span>}
        {lockedNote && <span className="locked">{lockedNote}</span>}
      </div>
      <Toggle checked={checked} onChange={onChange} disabled={disabled} gold={gold} label={title} />
    </div>
  );
}

export function Badge({ tone = 'muted', children, dot = true, className = '' }) {
  return <span className={`badge badge-${tone} ${dot ? '' : 'no-dot'} ${className}`}>{children}</span>;
}

export function PageHead({ title, sub, actions, eyebrow }) {
  return (
    <div className="page-head">
      <div>
        {eyebrow}
        <h1>{title}</h1>
        {sub && <p className="sub">{sub}</p>}
      </div>
      {actions && <div className="page-head-actions">{actions}</div>}
    </div>
  );
}

export function Modal({
  open,
  onClose,
  title,
  subtitle,
  children,
  footer,
  size = '',
  closeOnBackdrop = true,
}) {
  useEffect(() => {
    if (!open) return undefined;
    const onKey = (event) => {
      if (event.key === 'Escape') onClose?.();
    };
    document.addEventListener('keydown', onKey);
    const previous = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.removeEventListener('keydown', onKey);
      document.body.style.overflow = previous;
    };
  }, [open, onClose]);

  useBackHandler(() => onClose?.(), open);

  if (!open) return null;
  return createPortal(
    <div
      className="modal-overlay"
      role="presentation"
      onMouseDown={(event) => {
        if (closeOnBackdrop && event.target === event.currentTarget) onClose?.();
      }}
    >
      <section className={`modal ${size ? `modal-${size}` : ''}`} role="dialog" aria-modal="true" aria-label={typeof title === 'string' ? title : 'Dialog'}>
        {(title || onClose) && (
          <header className="modal-head">
            <div>
              {title && <h2>{title}</h2>}
              {subtitle && <p className="sub">{subtitle}</p>}
            </div>
            <button type="button" className="modal-close" onClick={onClose} aria-label="Close dialog">
              <X size={17} />
            </button>
          </header>
        )}
        <div className="modal-body">{children}</div>
        {footer && <footer className="modal-foot">{footer}</footer>}
      </section>
    </div>,
    document.body,
  );
}

export function EmptyState({ icon: Icon = Inbox, title, children, action }) {
  return (
    <div className="empty-state">
      <span className="empty-icon">
        <Icon size={22} />
      </span>
      {title && <h3>{title}</h3>}
      {children && <p>{children}</p>}
      {action}
    </div>
  );
}

export function NotAllowed({ title = 'Restricted area', children = 'Your staff role does not include access to this surface.' }) {
  return (
    <div className="not-allowed">
      <span className="shield-x">
        <ShieldAlert size={28} />
      </span>
      <h2>{title}</h2>
      <p>{children}</p>
    </div>
  );
}

export function Skeleton({ className = '', style }) {
  return <span className={`skeleton ${className}`} style={style} aria-hidden />;
}

export function ChartEmpty({ label = 'Not enough data yet' }) {
  return <div className="empty-state" style={{ padding: '40px 10px', minHeight: 200 }}><span className="muted fs-12">{label}</span></div>;
}
