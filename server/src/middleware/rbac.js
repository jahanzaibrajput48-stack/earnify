import jwt from 'jsonwebtoken';
import { config } from '../config.js';
import { ApiError, isAdminRole } from '../utils.js';

export function setAdmin2faCookie(res, userId, tokenVersion) {
  const token = jwt.sign(
    { sub: userId, tv: Number(tokenVersion) || 0, scope: 'admin2fa' },
    config.jwtSecret,
    { expiresIn: '8h' },
  );
  res.cookie(config.admin2faCookieName, token, {
    httpOnly: true,
    sameSite: 'lax',
    secure: config.isProd ? Boolean(res.req?.secure) : false,
    path: '/',
    maxAge: 8 * 60 * 60 * 1000,
  });
}

export function clearAdmin2faCookie(res) {
  res.clearCookie(config.admin2faCookieName, {
    httpOnly: true,
    sameSite: 'lax',
    secure: config.isProd ? Boolean(res.req?.secure) : false,
    path: '/',
  });
}

export function isAdmin2faVerified(req) {
  try {
    const token = req.cookies?.[config.admin2faCookieName];
    if (!token || !req.user) return false;
    const payload = jwt.verify(token, config.jwtSecret);
    return payload.scope === 'admin2fa'
      && payload.sub === req.user.id
      && Number(payload.tv || 0) === Number(req.user.token_version || 0);
  } catch {
    return false;
  }
}

export function requireAdmin2fa(req, _res, next) {
  if (!req.user) return next(new ApiError(401, 'UNAUTHENTICATED', 'Sign in to continue.'));
  if (!isOfficialAdmin(req.user)) {
    return next(new ApiError(403, 'FORBIDDEN', 'Admin access required.'));
  }
  if (!isAdmin2faVerified(req)) {
    return next(new ApiError(403, 'ADMIN_2FA_REQUIRED', 'Verify the admin email code to open the control room.'));
  }
  next();
}

export const ROLE_LABELS = {
  SUPER_ADMIN: 'Super Admin',
  AD_MANAGER_ADMIN: 'Ad Manager',
  MODERATOR_ADMIN: 'Moderator',
  FINANCE_ADMIN: 'Finance Admin',
};

export const ROLE_PERMISSIONS = {
  SUPER_ADMIN: [
    'admin:access',
    'ads:manage',
    'settings:ads',
    'settings:phase',
    'settings:continuous',
    'settings:adult',
    'settings:withdrawal',
    'settings:fees',
    'settings:price',
    'settings:market',
    'content:moderate',
    'member:manage',
    'staff:manage',
    'audit:read',
    'assets:manage',
  ],
  AD_MANAGER_ADMIN: [
    'admin:access',
    'ads:manage',
    'settings:ads',
    'settings:phase',
    'settings:continuous',
  ],
  MODERATOR_ADMIN: ['admin:access', 'settings:adult', 'content:moderate'],
  FINANCE_ADMIN: [
    'admin:access',
    'settings:withdrawal',
    'settings:fees',
    'settings:market',
    'assets:manage',
    'audit:read',
  ],
};

export function permissionsFor(role) {
  return ROLE_PERMISSIONS[role] || [];
}

// Admin tooling is reserved for the official platform account only, even if other
// users are later given a staff role.
const OFFICIAL_ADMIN_USERNAME = String(process.env.OFFICIAL_ADMIN_USERNAME || 'earnify').toLowerCase();

export function isOfficialAdmin(user) {
  return Boolean(
    user
    && user.role === 'SUPER_ADMIN'
    && String(user.username || '').toLowerCase() === OFFICIAL_ADMIN_USERNAME,
  );
}

export function hasPermission(user, permission) {
  if (!user) return false;
  if (user.role === 'SUPER_ADMIN') return true;
  return permissionsFor(user.role).includes(permission);
}

export function requirePermission(permission) {
  return (req, _res, next) => {
    if (!req.user) return next(new ApiError(401, 'UNAUTHENTICATED', 'Sign in to continue.'));
    if (!isOfficialAdmin(req.user) || !hasPermission(req.user, permission)) {
      return next(new ApiError(403, 'FORBIDDEN', 'You do not have permission to perform this action.'));
    }
    next();
  };
}

export function requireAdmin(req, _res, next) {
  if (!req.user) return next(new ApiError(401, 'UNAUTHENTICATED', 'Sign in to continue.'));
  if (!isOfficialAdmin(req.user)) {
    return next(new ApiError(403, 'FORBIDDEN', 'Admin access required.'));
  }
  next();
}
