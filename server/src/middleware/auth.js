import jwt from 'jsonwebtoken';
import { config } from '../config.js';
import { query } from '../db.js';
import { permissionsFor, isOfficialAdmin } from './rbac.js';
import { ApiError } from '../utils.js';

export function signToken(userId, tokenVersion = 0) {
  return jwt.sign({ sub: userId, tv: Number(tokenVersion) || 0 }, config.jwtSecret, { expiresIn: config.jwtTtl });
}

// Short-lived single-purpose ticket for WebSocket upgrades. Needed when the web
// frontend is hosted on another origin (e.g. Vercel) and the session cookie
// lives on that origin, not on the API host.
export function signWsTicket(userId, tokenVersion = 0) {
  return jwt.sign({ sub: userId, tv: Number(tokenVersion) || 0, ws: 1 }, config.jwtSecret, { expiresIn: '90s' });
}

export function setAuthCookie(res, token) {
  res.cookie(config.cookieName, token, {
    httpOnly: true,
    sameSite: 'lax',
    secure: config.isProd ? Boolean(res.req?.secure) : false,
    path: '/',
    maxAge: 7 * 24 * 60 * 60 * 1000,
  });
}

export function clearAuthCookie(res) {
  res.clearCookie(config.cookieName, {
    httpOnly: true,
    sameSite: 'lax',
    secure: config.isProd ? Boolean(res.req?.secure) : false,
    path: '/',
  });
}

// Live hot requests (state poll, like, chat, stream) arrive constantly; skip the
// heavy 4-table user join and reuse the verified user briefly so PGlite stays free.
const streamAuthCache = new Map();
const STREAM_PATH_RE = /^\/live\/[0-9a-f-]{36}\/(state|like|message|messages|superchat|gift|stream|stream-chunk|challenge|race)(\/|$)/i;
const STREAM_AUTH_TTL_MS = 8000;
const READ_AUTH_TTL_MS = 2500;
// Wallet and watch state must always read the fresh balance from the database.
const NO_AUTH_CACHE_RE = /^\/(watch|wallet)(\/|$)/i;
const STREAM_AUTH_CACHE_MAX = 20000;

function readCachedUser(sub, tv) {
  const cached = streamAuthCache.get(sub);
  if (cached && cached.tv === tv && cached.exp > Date.now()) return cached.user;
  if (cached) streamAuthCache.delete(sub);
  return null;
}

export function clearAuthCache(userId) {
  if (userId) streamAuthCache.delete(userId);
}

function cacheUser(sub, tv, user, ttlMs) {
  if (!user.dual_otp_verified) return;
  if (streamAuthCache.size >= STREAM_AUTH_CACHE_MAX) {
    const oldest = streamAuthCache.keys().next().value;
    if (oldest !== undefined) streamAuthCache.delete(oldest);
  }
  streamAuthCache.set(sub, { tv, exp: Date.now() + ttlMs, user });
}

export async function attachUser(req, _res, next) {
  try {
    const token = req.cookies?.[config.cookieName];
    if (!token) return next();
    let payload;
    try {
      payload = jwt.verify(token, config.jwtSecret);
    } catch {
      return next();
    }
    const path = req.path || '';
    const isStream = STREAM_PATH_RE.test(path);
    const cacheable = isStream || (req.method === 'GET' && !NO_AUTH_CACHE_RE.test(path));
    const tv = Number(payload.tv || 0);
    if (cacheable) {
      const cached = readCachedUser(payload.sub, tv);
      if (cached) {
        req.user = cached;
        return next();
      }
    }
    if (isStream) {
      const { rows } = await query(
        `SELECT id, username, display_name, avatar_url, avatar_color, role, dual_otp_verified, status, token_version
         FROM users WHERE id = $1 AND status = 'active'`,
        [payload.sub],
      );
      const user = rows[0];
      if (!user || tv !== Number(user.token_version || 0)) return next();
      req.user = {
        ...user,
        permissions: isOfficialAdmin(user) ? permissionsFor(user.role) : [],
      };
      cacheUser(payload.sub, tv, req.user, STREAM_AUTH_TTL_MS);
      return next();
    }
    const { rows } = await query(
      `SELECT u.*, l.name AS level_name, l.min_xp AS level_min_xp, l.badge_color AS level_color,
              l.daily_ad_limit AS level_daily_ad_limit, l.referral_bonus AS level_referral_bonus,
              w.address AS wallet_address, w.balance AS wallet_balance,
              us.theme, us.reduced_motion, us.data_saver, us.ad_pacing, us.allow_adult_content
       FROM users u
       LEFT JOIN user_levels l ON l.id = u.level_id
       LEFT JOIN wallets w ON w.user_id = u.id
       LEFT JOIN user_settings us ON us.user_id = u.id
       WHERE u.id = $1 AND u.status = 'active'`,
      [payload.sub],
    );
    const user = rows[0];
    if (!user) return next();
    if (tv !== Number(user.token_version || 0)) return next();
    req.user = {
      ...user,
      permissions: isOfficialAdmin(user) ? permissionsFor(user.role) : [],
    };
    if (cacheable) cacheUser(payload.sub, tv, req.user, READ_AUTH_TTL_MS);
    next();
  } catch (error) {
    next(error);
  }
}

export function requireAuth(req, _res, next) {
  if (!req.user) return next(new ApiError(401, 'UNAUTHENTICATED', 'Sign in to continue.'));
  next();
}

export function requireVerified(req, _res, next) {
  if (!req.user) return next(new ApiError(401, 'UNAUTHENTICATED', 'Sign in to continue.'));
  if (!req.user.dual_otp_verified) {
    return next(new ApiError(403, 'OTP_REQUIRED', 'Verify your Gmail OTP to unlock Earnify.'));
  }
  next();
}
