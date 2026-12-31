const nf0 = new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 });
const nf2 = new Intl.NumberFormat('en-US', { minimumFractionDigits: 0, maximumFractionDigits: 2 });
const nf4 = new Intl.NumberFormat('en-US', { minimumFractionDigits: 0, maximumFractionDigits: 4 });
const compactFmt = new Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 1 });

export function formatEfy(value, { compact = false, digits } = {}) {
  const n = Number(value || 0);
  if (!Number.isFinite(n)) return '0';
  if (compact) return compactFmt.format(n);
  if (digits !== undefined) {
    return new Intl.NumberFormat('en-US', {
      minimumFractionDigits: digits,
      maximumFractionDigits: digits,
    }).format(n);
  }
  const abs = Math.abs(n);
  if (abs >= 10000) return compactFmt.format(n);
  if (abs >= 1) return nf2.format(n);
  if (abs >= 0.001) return nf4.format(n);
  return new Intl.NumberFormat('en-US', { maximumFractionDigits: 8 }).format(n);
}

export function formatNumber(value, { compact = false } = {}) {
  const n = Number(value || 0);
  if (compact) return compactFmt.format(n);
  return n > 9999 ? compactFmt.format(n) : nf0.format(n);
}

export function formatPct(value, digits = 2) {
  const n = Number(value || 0);
  return `${n > 0 ? '+' : ''}${n.toFixed(digits)}%`;
}

export function timeAgo(input) {
  if (!input) return '';
  const date = new Date(input);
  const seconds = Math.round((Date.now() - date.getTime()) / 1000);
  if (seconds < 45) return 'just now';
  if (seconds < 3600) return `${Math.max(1, Math.floor(seconds / 60))}m`;
  if (seconds < 86400) return `${Math.floor(seconds / 3600)}h`;
  if (seconds < 604800) return `${Math.floor(seconds / 86400)}d`;
  return date.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
}

export function formatDateTime(input) {
  if (!input) return '—';
  return new Date(input).toLocaleString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
}

export function formatDate(input) {
  if (!input) return '—';
  return new Date(input).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
}

export function initials(name = '') {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase())
    .join('');
}

export function truncate(text = '', length = 120) {
  if (text.length <= length) return text;
  return `${text.slice(0, length).trim()}…`;
}

export function shortId(id = '') {
  return id.slice(0, 8).toUpperCase();
}

export function gradientFor(seed = '') {
  let hash = 0;
  for (let i = 0; i < seed.length; i += 1) hash = (hash * 31 + seed.charCodeAt(i)) >>> 0;
  const hue = hash % 360;
  const hue2 = (hue + 55) % 360;
  return `linear-gradient(145deg, hsl(${hue} 70% 22%) 0%, #121622 55%, hsl(${hue2} 65% 18%) 100%)`;
}

const ACCENT_STYLE = {
  '--accent': 'var(--rose)',
  '--accent-2': 'var(--rose-bright)',
  '--accent-soft': 'var(--rose-soft)',
  '--accent-line': 'var(--rose-line)',
  '--accent-glow': 'var(--rose-glow)',
};

export function accentFor() {
  return ACCENT_STYLE;
}

export function cx(...parts) {
  return parts.filter(Boolean).join(' ');
}

export function signedAmount(type, amount) {
  const credit = ['ad_reward', 'p2p_receive', 'deposit', 'stock_sell', 'welcome_bonus', 'admin_adjustment', 'referral_bonus', 'referral_commission', 'daily_bonus', 'diamond_deposit', 'diamond_convert_in', 'diamond_gift_received', 'diamond_withdrawal_refund', 'gift_received', 'first_gift_bonus', 'super_chat_received', 'race_win', 'creator_earning', 'agency_commission'];
  return `${credit.includes(type) ? '+' : '−'}${formatEfy(amount)}`;
}

export function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
