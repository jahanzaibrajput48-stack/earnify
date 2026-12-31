import crypto from 'node:crypto';
import Decimal from 'decimal.js';
import { config } from './config.js';

Decimal.set({ precision: 40, rounding: Decimal.ROUND_HALF_UP });

export class ApiError extends Error {
  constructor(status, code, message, details) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export const h = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

export const dec = (value) => new Decimal(value ?? 0);

export function money(value) {
  return dec(value).toFixed(8);
}

export function roundMoney(value) {
  return dec(value).toDecimalPlaces(8, Decimal.ROUND_HALF_UP);
}

export function uuid() {
  return crypto.randomUUID();
}

export function isUuid(value) {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(value || ''));
}

export function emailKey(email) {
  const value = String(email || '').trim().toLowerCase();
  const at = value.lastIndexOf('@');
  if (at <= 0) return value;
  const local = value.slice(0, at);
  const domain = value.slice(at + 1);
  if (domain === 'gmail.com' || domain === 'googlemail.com') {
    return `${local.split('+')[0].replace(/\./g, '')}@gmail.com`;
  }
  return value;
}

const ADDRESS_ALPHABET = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';

export function generateWalletAddress() {
  let out = 'EFY';
  const bytes = crypto.randomBytes(30);
  for (let i = 0; i < 30; i += 1) out += ADDRESS_ALPHABET[bytes[i] % ADDRESS_ALPHABET.length];
  return out;
}

export function otpCode() {
  return String(crypto.randomInt(0, 1_000_000)).padStart(6, '0');
}

export function hashOtp(userId, code) {
  return crypto
    .createHmac('sha256', config.jwtSecret)
    .update(`${userId}:${code}`)
    .digest('hex');
}

export function maskEmail(email) {
  const [name, domain] = String(email).split('@');
  if (!domain) return '***';
  return `${name.slice(0, 2)}${'*'.repeat(Math.max(1, name.length - 2))}@${domain}`;
}

export function maskMobile(mobile) {
  if (!mobile) return '';
  const s = String(mobile);
  return `${s.slice(0, 3)}${'*'.repeat(Math.max(2, s.length - 6))}${s.slice(-3)}`;
}

export function parseHashtags(text = '') {
  const tags = new Set();
  for (const match of String(text).matchAll(/#([\p{L}\p{N}_]{2,40})/gu)) {
    tags.add(match[1].toLowerCase());
  }
  return [...tags].slice(0, 30);
}

export function parseMentions(text = '') {
  const names = new Set();
  for (const match of String(text).matchAll(/@([a-zA-Z0-9_]{3,24})/g)) {
    names.add(match[1].toLowerCase());
  }
  return [...names].slice(0, 30);
}

export function clampInt(value, min, max, fallback) {
  const n = Number.parseInt(value, 10);
  if (Number.isNaN(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

export function normalizeUsername(value) {
  return String(value || '').trim().toLowerCase();
}

export function isValidUsername(value) {
  return /^[a-z0-9_]{3,24}$/.test(value);
}

export function isAdminRole(role) {
  return ['SUPER_ADMIN', 'AD_MANAGER_ADMIN', 'MODERATOR_ADMIN', 'FINANCE_ADMIN'].includes(role);
}

export function publicUser(user) {
  if (!user) return null;
  return {
    id: user.id,
    username: user.username,
    displayName: user.display_name,
    email: user.email,
    mobile: user.mobile,
    bio: user.bio,
    website: user.website || '',
    avatarUrl: user.avatar_url,
    bannerUrl: user.banner_url,
    avatarColor: user.avatar_color,
    accountType: user.account_type,
    role: user.role,
    xp: user.xp,
    streakDays: user.streak_days,
    monetizationVerified: Boolean(user.monetization_verified || isAdminRole(user.role)),
    dualOtpVerified: user.dual_otp_verified,
    mobileVerifiedAt: user.mobile_verified_at,
    emailVerifiedAt: user.email_verified_at,
    isAdult: user.is_adult,
    level: user.level_name
      ? {
          name: user.level_name,
          xp: user.xp,
          minXp: user.level_min_xp,
          badgeColor: user.level_color,
        }
      : null,
    createdAt: user.created_at,
  };
}

export function levelFromXp(levels, xp) {
  return [...levels].sort((a, b) => b.min_xp - a.min_xp).find((l) => xp >= l.min_xp) || levels[0];
}

export function toIso(value) {
  if (!value) return null;
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}

export function timeToMinutes(value) {
  const [hh, mm] = String(value).split(':').map(Number);
  return hh * 60 + (mm || 0);
}

export function nowMinutes(date = new Date()) {
  return date.getHours() * 60 + date.getMinutes();
}
