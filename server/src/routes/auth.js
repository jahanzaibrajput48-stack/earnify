import crypto from 'node:crypto';
import { Router } from 'express';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { z } from 'zod';
import { query, withTx } from '../db.js';
import { config } from '../config.js';
import { requireAuth, requireVerified, setAuthCookie, signToken, signWsTicket, clearAuthCookie } from '../middleware/auth.js';
import {
  clearAdmin2faCookie,
  isAdmin2faVerified,
  isOfficialAdmin,
  setAdmin2faCookie,
} from '../middleware/rbac.js';
import { buildMe } from '../services/me.js';
import { completeReferral } from '../services/activity.js';
import { creditWallet, getPlatformSettings } from '../services/economy.js';
import { assertDeliveryConfigured, deliverOtp, mobileProvider } from '../services/otp-delivery.js';
import {
  firebaseClientConfig,
  firebaseEnabled,
  samePhone,
  verifyPhoneIdToken,
} from '../services/firebase.js';
import {
  ApiError,
  emailKey,
  generateWalletAddress,
  h,
  hashOtp,
  isValidUsername,
  maskEmail,
  maskMobile,
  normalizeUsername,
  otpCode,
  uuid,
} from '../utils.js';

const router = Router();

const COMMON_PASSWORDS = new Set([
  'password', 'password1', 'password123', 'passw0rd', '12345678', '123456789', '1234567890',
  'qwerty123', 'qwertyui', 'abc12345', 'abcd1234', 'iloveyou1', 'welcome1', 'admin123',
  'letmein1', 'earnify123', 'earnify1234', 'earnify1', 'changeme1', '11111111', '00000000',
]);
const passwordIssue = (pw) => {
  const value = String(pw || '');
  if (value.length < 8) return 'Password must be at least 8 characters long.';
  if (value.length > 72) return 'Password is too long.';
  if (!/[A-Z]/.test(value)) return 'Password must contain at least one uppercase letter (A–Z).';
  if (!/[a-z]/.test(value)) return 'Password must contain at least one lowercase letter (a–z).';
  if (!/[0-9]/.test(value)) return 'Password must contain at least one number (0–9).';
  if (!/[^A-Za-z0-9]/.test(value)) return 'Password must contain at least one special character (#, @, ! …).';
  if (/^(.)\1+$/.test(value)) return 'Password is too simple. Avoid repeating one character.';
  if (COMMON_PASSWORDS.has(value.toLowerCase())) return 'This password is too common. Pick a stronger one.';
  return null;
};
const assertStrongPassword = (pw) => {
  const issue = passwordIssue(pw);
  if (issue) throw new ApiError(400, 'WEAK_PASSWORD', issue);
};

const loginFailures = new Map();
const LOGIN_MAX_FAILS = 5;
const LOGIN_LOCK_MS = 15 * 60 * 1000;
const ADMIN_MAX_FAILS = 5;
const ADMIN_LOCK_MS = 15 * 60 * 1000;

function pruneLoginFailures(nowMs) {
  if (loginFailures.size < 3000) return;
  for (const [k, v] of loginFailures) {
    if (v.lockedUntil <= nowMs && nowMs - v.lastFail > LOGIN_LOCK_MS) loginFailures.delete(k);
  }
}

const registerSchema = z.object({
  displayName: z.string().trim().min(2).max(60),
  age: z.coerce.number().int('Age must be a whole number.').min(18, 'Earnify is for 18+ users only.').max(120, 'Enter a valid age.'),
  agreeTerms: z.boolean().refine((value) => value === true, {
    message: 'You must accept the Terms & Conditions.',
  }),
  username: z.string().trim().min(3).max(24),
  email: z.string().trim().email().max(160),
  mobile: z.string().trim().min(7).max(20).optional().nullable(),
  password: z.string().min(8).max(72),
  accountType: z.enum(['creator', 'brand', 'user']).optional(),
  referralCode: z.string().trim().max(24).optional(),
  registrationToken: z.string().trim().max(4096).optional(),
});

const REG_TOKEN_TTL = '30m';
const REG_TOKEN_TTL_MS = 30 * 60 * 1000;

const regOtpRequestSchema = z.object({
  email: z.string().trim().email().max(160),
  username: z.string().trim().min(3).max(24),
  displayName: z.string().trim().max(60).optional(),
});

const regOtpVerifySchema = z.object({
  email: z.string().trim().email().max(160),
  code: z.string().trim().regex(/^\d{6}$/, 'Enter the 6-digit code'),
});

const otpSchema = z.object({
  username: z.string().trim().min(1),
  channel: z.enum(['mobile', 'email']),
  code: z.string().trim().regex(/^\d{6}$/, 'Enter the 6-digit code'),
});

async function storeOtp(client, user, channel) {
  const code = otpCode();
  await client.query(
    `UPDATE otp_verifications SET consumed_at = now()
     WHERE user_id = $1 AND channel = $2 AND consumed_at IS NULL`,
    [user.id, channel],
  );
  await client.query(
    `INSERT INTO otp_verifications
      (id, user_id, channel, destination, code_hash, expires_at)
     VALUES ($1, $2, $3, $4, $5, now() + interval '10 minutes')`,
    [uuid(), user.id, channel, channel === 'mobile' ? user.mobile : user.email, hashOtp(user.id, code)],
  );
  return code;
}

function mobileOtpRequired() {
  return config.otpRequireMobile && config.otpMobileEnabled;
}

function assertMobileOtpEnabled() {
  if (!config.otpMobileEnabled) {
    throw new ApiError(403, 'MOBILE_OTP_DISABLED', 'Mobile OTP is turned off. Please verify with your Gmail OTP.');
  }
}

async function finalizeDualOtp(client, user, { mobileOk, emailOk }) {
  const fullyVerified = emailOk && (mobileOk || !mobileOtpRequired());
  await client.query(
    `UPDATE users SET
       mobile_verified_at = CASE WHEN $2::boolean THEN now() ELSE mobile_verified_at END,
       email_verified_at  = CASE WHEN $3::boolean THEN now() ELSE email_verified_at END,
       dual_otp_verified  = $4
     WHERE id = $1`,
    [user.id, mobileOk, emailOk, fullyVerified],
  );
  let walletCreated = false;
  let referralPaid = null;
  if (fullyVerified) {
    const { rows: walletRows } = await client.query(
      'SELECT address FROM wallets WHERE user_id = $1 FOR UPDATE',
      [user.id],
    );
    if (!walletRows[0]) {
      await client.query('INSERT INTO wallets (user_id, address, balance) VALUES ($1,$2,0)', [
        user.id,
        generateWalletAddress(),
      ]);
      const settings = await getPlatformSettings(client);
      const welcomeBonus = Number(settings.welcome_bonus_efy ?? 2500);
      if (welcomeBonus > 0) {
        await creditWallet(client, {
          userId: user.id,
          amount: welcomeBonus,
          type: 'welcome_bonus',
          note: 'Welcome to Earnify — signup bonus',
          meta: { source: 'dual_otp_verification' },
        });
      }
      walletCreated = true;
    }
    referralPaid = await completeReferral(client, {
      referredUserId: user.id,
      referredUsername: user.username,
    });
  }
  return { walletCreated, referralPaid, fullyVerified };
}

function otpPayload(user, codes) {
  const payload = {
    mobile: { destination: maskMobile(user.mobile), devCode: null, disabled: !config.otpMobileEnabled },
    email: { destination: maskEmail(user.email), devCode: null },
  };
  if (config.otpDevMode) {
    if (config.otpMobileEnabled) payload.mobile.devCode = codes.mobile;
    payload.email.devCode = codes.email;
    console.log(
      `[Earnify OTP] @${user.username} ${config.otpMobileEnabled ? `mobile=${codes.mobile} ` : ''}email=${codes.email}`,
    );
  }
  return payload;
}

function referralLookup(value) {
  const raw = String(value || '').trim();
  if (!raw) return '';
  const link = raw.match(/[?&]ref=([^&\s]+)/i);
  const source = link ? decodeURIComponent(link[1]) : raw;
  return normalizeUsername(source.replace(/^@/, '').trim());
}

async function nextUserCode() {
  const { rows } = await query('SELECT COALESCE(MAX(user_code), 100000) + 1 AS next FROM users');
  return Number(rows[0].next);
}

async function usernameSuggestions(base) {
  const stem = base.slice(0, 20);
  const rand = () => Math.floor(10 + Math.random() * 990);
  const candidates = [`${stem}1`, `${stem}2`, `${stem}${rand()}`, `${stem}3`, `${stem}${rand()}`, `${stem}4`];
  const unique = [...new Set(candidates)].filter((name) => name !== base && isValidUsername(name));
  if (!unique.length) return [];
  const { rows } = await query('SELECT username FROM users WHERE username = ANY($1::text[])', [unique]);
  const taken = new Set(rows.map((row) => row.username));
  return unique.filter((name) => !taken.has(name)).slice(0, 3);
}

router.get(
  '/username-available',
  h(async (req, res) => {
    const username = normalizeUsername(req.query.username);
    if (!isValidUsername(username)) {
      return res.json({ available: false, reason: 'invalid', username });
    }
    const { rows } = await query('SELECT 1 FROM users WHERE username = $1 LIMIT 1', [username]);
    if (!rows.length) return res.json({ available: true, username });
    res.json({
      available: false,
      username,
      suggestions: await usernameSuggestions(username),
    });
  }),
);

router.get(
  '/referral',
  h(async (req, res) => {
    const username = referralLookup(req.query.code);
    if (!username || !isValidUsername(username)) return res.json({ valid: false });
    const { rows } = await query(
      `SELECT username, display_name, avatar_url, avatar_color
       FROM users WHERE username = $1 AND status = 'active'`,
      [username],
    );
    const row = rows[0];
    if (!row) return res.json({ valid: false });
    res.json({
      valid: true,
      username: row.username,
      displayName: row.display_name,
      avatarUrl: row.avatar_url,
      avatarColor: row.avatar_color,
    });
  }),
);

/* ---------- Pre-registration Gmail OTP (account is created only after OTP) ---------- */

router.post(
  '/register/otp/request',
  h(async (req, res) => {
    const body = regOtpRequestSchema.parse(req.body);
    const email = body.email.toLowerCase();
    const emailKeyValue = emailKey(email);
    const signupIp = String(req.ip || '').replace(/^::ffff:/, '').slice(0, 64) || null;
    const username = normalizeUsername(body.username);
    if (!isValidUsername(username)) {
      throw new ApiError(400, 'INVALID_USERNAME', 'Use 3–24 lowercase letters, numbers or underscores.');
    }
    const { rows: existing } = await query(
      `SELECT username, email FROM users
       WHERE username = $1 OR LOWER(email) = $2 OR email_key = $3 LIMIT 1`,
      [username, email, emailKeyValue],
    );
    if (existing[0]) {
      const field = existing[0].username === username ? 'username' : 'email';
      const message = field === 'email'
        ? 'This email is already registered (Gmail dots and +aliases are treated as the same address).'
        : 'This username is already registered.';
      throw new ApiError(409, 'ACCOUNT_EXISTS', message);
    }
    const { rows: recent } = await query(
      `SELECT created_at FROM pending_registrations
       WHERE email_key = $1 OR LOWER(email) = $2 ORDER BY created_at DESC LIMIT 1`,
      [emailKeyValue, email],
    );
    if (recent[0]) {
      const elapsed = Date.now() - new Date(recent[0].created_at).getTime();
      if (elapsed < 30_000) {
        throw new ApiError(429, 'OTP_COOLDOWN', `Wait ${Math.ceil((30_000 - elapsed) / 1000)}s before requesting another code.`);
      }
    }
    assertDeliveryConfigured(['email']);
    const id = uuid();
    const code = otpCode();
    await withTx(async (client) => {
      await client.query(
        `UPDATE pending_registrations SET consumed_at = now()
         WHERE (email_key = $1 OR LOWER(email) = $2) AND consumed_at IS NULL`,
        [emailKeyValue, email],
      );
      await client.query(
        `INSERT INTO pending_registrations
           (id, email, email_key, signup_ip, username, display_name, code_hash, expires_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, now() + interval '10 minutes')`,
        [id, email, emailKeyValue, signupIp, username, body.displayName || '', hashOtp(id, code)],
      );
    });
    if (config.otpDevMode) {
      console.log(`[Earnify signup OTP] ${email} code=${code}`);
    } else {
      await deliverOtp({
        channel: 'email',
        destination: email,
        code,
        displayName: body.displayName || username,
      });
    }
    res.json({
      sent: true,
      destination: maskEmail(email),
      devMode: config.otpDevMode,
      devCode: config.otpDevMode ? code : null,
      expiresInSeconds: 600,
      cooldownSeconds: 30,
    });
  }),
);

router.post(
  '/register/otp/verify',
  h(async (req, res) => {
    const body = regOtpVerifySchema.parse(req.body);
    const email = body.email.toLowerCase();
    const result = await withTx(async (client) => {
      const { rows } = await client.query(
        `SELECT * FROM pending_registrations
         WHERE LOWER(email) = $1 AND consumed_at IS NULL
         ORDER BY created_at DESC LIMIT 1 FOR UPDATE`,
        [email],
      );
      const pending = rows[0];
      if (!pending) return { error: new ApiError(400, 'OTP_NOT_FOUND', 'Request a new verification code.') };
      if (pending.verified_at) {
        if (new Date(pending.verified_at).getTime() + REG_TOKEN_TTL_MS < Date.now()) {
          return { error: new ApiError(400, 'OTP_EXPIRED', 'This verification has expired. Request a new code.') };
        }
        return { pending, alreadyVerified: true };
      }
      if (new Date(pending.expires_at).getTime() < Date.now()) {
        return { error: new ApiError(400, 'OTP_EXPIRED', 'This code has expired. Request a new one.') };
      }
      if (pending.attempts >= 5) {
        return { error: new ApiError(429, 'OTP_LOCKED', 'Too many attempts. Request a fresh code.') };
      }
      const expected = Buffer.from(hashOtp(pending.id, body.code));
      const actual = Buffer.from(pending.code_hash);
      const valid = expected.length === actual.length && crypto.timingSafeEqual(expected, actual);
      if (!valid) {
        await client.query('UPDATE pending_registrations SET attempts = attempts + 1 WHERE id = $1', [pending.id]);
        return { error: new ApiError(400, 'OTP_INVALID', 'That code is incorrect. Try again.') };
      }
      const { rows: updated } = await client.query(
        'UPDATE pending_registrations SET verified_at = now() WHERE id = $1 RETURNING *',
        [pending.id],
      );
      return { pending: updated[0], alreadyVerified: false };
    });
    if (result.error) throw result.error;
    const pending = result.pending;
    const registrationToken = jwt.sign(
      { typ: 'reg', pid: pending.id, email: pending.email },
      config.jwtSecret,
      { expiresIn: REG_TOKEN_TTL },
    );
    res.json({
      verified: true,
      alreadyVerified: result.alreadyVerified,
      registrationToken,
      destination: maskEmail(pending.email),
      expiresInSeconds: REG_TOKEN_TTL_MS / 1000,
    });
  }),
);

router.post(
  '/register',
  h(async (req, res) => {
    const body = registerSchema.parse(req.body);
    const username = normalizeUsername(body.username);
    if (!isValidUsername(username)) {
      throw new ApiError(400, 'INVALID_USERNAME', 'Use 3–24 lowercase letters, numbers or underscores.');
    }
    assertDeliveryConfigured();
    const email = body.email.toLowerCase();
    const emailKeyValue = emailKey(email);
    const signupIp = String(req.ip || '').replace(/^::ffff:/, '').slice(0, 64) || null;
    const verifiedPath = Boolean(body.registrationToken);
    const mobileRaw = typeof body.mobile === 'string' ? body.mobile.replace(/[\s-]/g, '') : '';
    if (!verifiedPath && !mobileRaw) {
      throw new ApiError(400, 'MOBILE_REQUIRED', 'Enter your mobile number.');
    }
    const mobile = mobileRaw || null;

    let pending = null;
    if (verifiedPath) {
      let payload;
      try {
        payload = jwt.verify(body.registrationToken, config.jwtSecret);
      } catch {
        throw new ApiError(400, 'REGISTRATION_TOKEN_INVALID', 'Your Gmail verification expired. Verify your Gmail again.');
      }
      if (payload?.typ !== 'reg' || !payload.pid) {
        throw new ApiError(400, 'REGISTRATION_TOKEN_INVALID', 'Your Gmail verification expired. Verify your Gmail again.');
      }
      const { rows } = await query(
        'SELECT * FROM pending_registrations WHERE id = $1 AND consumed_at IS NULL',
        [payload.pid],
      );
      pending = rows[0] || null;
      if (
        !pending
        || !pending.verified_at
        || pending.email.toLowerCase() !== email
        || new Date(pending.verified_at).getTime() + REG_TOKEN_TTL_MS < Date.now()
      ) {
        throw new ApiError(400, 'REGISTRATION_TOKEN_INVALID', 'Verify your Gmail again to continue.');
      }
    }

    const { rows: existing } = await query(
      `SELECT username, email, mobile FROM users
       WHERE username = $1 OR LOWER(email) = $2 OR email_key = $4
          OR ($3::text IS NOT NULL AND mobile = $3) LIMIT 1`,
      [username, email, mobile, emailKeyValue],
    );
    if (existing[0]) {
      const field = existing[0].username === username
        ? 'username'
        : String(existing[0].email || '').toLowerCase() === email || emailKey(existing[0].email) === emailKeyValue
          ? 'email'
          : 'mobile';
      const message = field === 'email'
        ? 'This email is already registered (Gmail dots and +aliases are treated as the same address).'
        : `This ${field} is already registered.`;
      throw new ApiError(409, 'ACCOUNT_EXISTS', message);
    }

    assertStrongPassword(body.password);
    const passwordHash = await bcrypt.hash(body.password, 10);
    const userId = uuid();
    const { rows: levelRows } = await query(
      'SELECT id FROM user_levels ORDER BY COALESCE(level_number, id) ASC, id ASC LIMIT 1',
    );
    const userCode = await nextUserCode();

    let referrerId = null;
    if (body.referralCode) {
      const code = referralLookup(body.referralCode);
      if (code && code !== username && isValidUsername(code)) {
        const { rows } = await query('SELECT id, email_key, mobile FROM users WHERE username = $1', [code]);
        const ref = rows[0];
        const sameEmail = ref && (ref.email_key === emailKeyValue || emailKey(ref.email_key || '') === emailKeyValue);
        const sameMobile = ref && mobile && ref.mobile && String(ref.mobile) === String(mobile);
        if (ref && ref.id !== userId && !sameEmail && !sameMobile) referrerId = ref.id;
      }
    }

    if (verifiedPath) {
      const finalized = await withTx(async (client) => {
        const { rows: lockedPending } = await client.query(
          'SELECT * FROM pending_registrations WHERE id = $1 AND consumed_at IS NULL FOR UPDATE',
          [pending.id],
        );
        if (!lockedPending[0] || !lockedPending[0].verified_at) {
          throw new ApiError(400, 'REGISTRATION_TOKEN_INVALID', 'Verify your Gmail again to continue.');
        }
        await client.query(
          `INSERT INTO users
            (id, username, email, email_key, signup_ip, mobile, password_hash, display_name, avatar_color,
             account_type, role, level_id, xp, user_code, age, terms_accepted_at)
           VALUES ($1,$2,$3,$12,$13,$4,$5,$6,$7,$8,'USER',$9,0,$10,$11,now())`,
          [
            userId,
            username,
            email,
            mobile,
            passwordHash,
            body.displayName,
            '#F43F5E',
            body.accountType || 'creator',
            levelRows[0]?.id || 1,
            userCode,
            body.age,
            emailKeyValue,
            signupIp,
          ],
        );
        await client.query('INSERT INTO user_settings (user_id) VALUES ($1)', [userId]);
        if (referrerId) {
          await client.query('UPDATE users SET referred_by = $2 WHERE id = $1', [userId, referrerId]);
          await client.query(
            'INSERT INTO referrals (id, referrer_id, referred_id) VALUES ($1, $2, $3)',
            [uuid(), referrerId, userId],
          );
        }
        const result = await finalizeDualOtp(
          client,
          { id: userId, username, email, mobile },
          { mobileOk: false, emailOk: true },
        );
        await client.query('UPDATE pending_registrations SET consumed_at = now() WHERE id = $1', [pending.id]);
        return result;
      });
      const me = await buildMe(userId);
      const sessionToken = me.user.dualOtpVerified ? signToken(userId, 0) : null;
      if (sessionToken) setAuthCookie(res, sessionToken);
      return res.status(201).json({
        ...me,
        ...(sessionToken ? { sessionToken } : {}),
        verified: true,
        alreadyVerified: false,
        walletCreated: finalized.walletCreated,
        referralPaid: finalized.referralPaid,
        referredBy: Boolean(referrerId),
      });
    }

    const codes = { mobile: otpCode(), email: otpCode() };

    await withTx(async (client) => {
      await client.query(
        `INSERT INTO users
          (id, username, email, email_key, signup_ip, mobile, password_hash, display_name, avatar_color,
           account_type, role, level_id, xp, user_code, age, terms_accepted_at)
         VALUES ($1,$2,$3,$12,$13,$4,$5,$6,$7,$8,'USER',$9,0,$10,$11,now())`,
        [
          userId,
          username,
          email,
          mobile,
          passwordHash,
          body.displayName,
          '#F43F5E',
          body.accountType || 'creator',
          levelRows[0]?.id || 1,
          userCode,
          body.age,
          emailKeyValue,
          signupIp,
        ],
      );
      await client.query('INSERT INTO user_settings (user_id) VALUES ($1)', [userId]);
      if (referrerId) {
        await client.query('UPDATE users SET referred_by = $2 WHERE id = $1', [userId, referrerId]);
        await client.query(
          'INSERT INTO referrals (id, referrer_id, referred_id) VALUES ($1, $2, $3)',
          [uuid(), referrerId, userId],
        );
      }
      for (const channel of config.otpMobileEnabled ? ['mobile', 'email'] : ['email']) {
        await client.query(
          `INSERT INTO otp_verifications
            (id, user_id, channel, destination, code_hash, expires_at)
           VALUES ($1,$2,$3,$4,$5, now() + interval '10 minutes')`,
          [
            uuid(),
            userId,
            channel,
            channel === 'mobile' ? mobile : email,
            hashOtp(userId, codes[channel]),
          ],
        );
      }
    });

    const user = { id: userId, username, email, mobile };
    const mobileMode = config.otpMobileEnabled ? mobileProvider() : 'disabled';
    let delivery = { mobile: 'disabled', email: 'dev' };
    if (config.otpDevMode) {
      delivery = { mobile: config.otpMobileEnabled ? 'dev' : 'disabled', email: 'dev' };
    } else {
      delivery = {
        mobile: mobileMode === 'firebase' ? 'firebase' : mobileMode === 'disabled' ? 'disabled' : 'failed',
        email: 'failed',
      };
      const sends = [
        deliverOtp({ channel: 'email', destination: email, code: codes.email, displayName: body.displayName })
          .then(() => { delivery.email = 'sent'; })
          .catch(() => {}),
      ];
      if (mobileMode === 'twilio') {
        sends.push(
          deliverOtp({ channel: 'mobile', destination: mobile, code: codes.mobile, displayName: body.displayName })
            .then(() => { delivery.mobile = 'sent'; })
            .catch(() => {}),
        );
      }
      await Promise.all(sends);
    }
    res.status(201).json({
      requiresOtp: true,
      username,
      code: userCode,
      referredBy: Boolean(referrerId),
      user: { username, displayName: body.displayName, email: maskEmail(email), mobile: maskMobile(mobile) },
      otp: otpPayload(user, codes),
      delivery,
      devMode: config.otpDevMode,
    });
  }),
);

router.post(
  '/login',
  h(async (req, res) => {
    const body = z
      .object({ identifier: z.string().trim().min(1), password: z.string().min(1) })
      .parse(req.body);
    const identifier = body.identifier.toLowerCase();
    const { rows } = await query(
      `SELECT * FROM users WHERE LOWER(username) = $1 OR LOWER(email) = $1 LIMIT 1`,
      [identifier],
    );
    const user = rows[0];
    const nowMs = Date.now();
    pruneLoginFailures(nowMs);
    const guard = loginFailures.get(identifier);
    if (guard && guard.lockedUntil > nowMs) {
      const waitMs = guard.lockedUntil - nowMs;
      res.set('Retry-After', String(Math.ceil(waitMs / 1000)));
      throw new ApiError(
        429,
        'LOGIN_LOCKED',
        `Too many wrong attempts. Login is locked for ${Math.ceil(waitMs / 60000)} more minute(s).`,
      );
    }
    const badPassword =
      !user || user.sentinel_role || !user.password_hash
        ? true
        : !(await bcrypt.compare(body.password, user.password_hash));
    if (badPassword) {
      const rec = guard && guard.lockedUntil <= nowMs && nowMs - guard.lastFail > LOGIN_LOCK_MS
        ? { fails: 0, lockedUntil: 0, lastFail: 0 }
        : guard || { fails: 0, lockedUntil: 0, lastFail: 0 };
      rec.fails += 1;
      rec.lastFail = nowMs;
      if (rec.fails >= LOGIN_MAX_FAILS) {
        rec.fails = 0;
        rec.lockedUntil = nowMs + LOGIN_LOCK_MS;
        loginFailures.set(identifier, rec);
        res.set('Retry-After', String(Math.ceil(LOGIN_LOCK_MS / 1000)));
        throw new ApiError(429, 'LOGIN_LOCKED', 'Too many wrong attempts. Login is locked for 15 minutes.');
      }
      loginFailures.set(identifier, rec);
      throw new ApiError(401, 'INVALID_CREDENTIALS', `Incorrect username or password. ${LOGIN_MAX_FAILS - rec.fails} attempt(s) left before a 15 minute lock.`);
    }
    loginFailures.delete(identifier);
    if (user.status !== 'active') {
      const until = user.suspended_until ? new Date(user.suspended_until) : null;
      if (until && until.getTime() <= Date.now()) {
        await query("UPDATE users SET status = 'active', suspended_until = NULL, suspend_reason = '' WHERE id = $1", [user.id]);
      } else {
        const reason = user.suspend_reason ? ` Reason: ${user.suspend_reason}` : '';
        const when = until ? ` until ${until.toISOString().slice(0, 10)}` : '';
        throw new ApiError(403, 'ACCOUNT_SUSPENDED', `This account is suspended${when}.${reason}`);
      }
    }
    if (!user.dual_otp_verified) {
      throw new ApiError(
        403,
        'OTP_REQUIRED',
        config.otpMobileEnabled
          ? 'Verify your mobile and Gmail OTPs to continue.'
          : 'Verify your Gmail OTP to continue.',
        {
          username: user.username,
          mobileVerified: Boolean(user.mobile_verified_at),
          emailVerified: Boolean(user.email_verified_at),
          mobileRaw: user.mobile,
          mobileEnabled: config.otpMobileEnabled,
        },
      );
    }
    const token = signToken(user.id, user.token_version);
    setAuthCookie(res, token);
    const me = await buildMe(user.id);
    res.json({ ...me, sessionToken: token });
  }),
);

router.post(
  '/otp/request',
  h(async (req, res) => {
    const body = z
      .object({ username: z.string().trim().min(1), channel: z.enum(['mobile', 'email']) })
      .parse(req.body);
    if (body.channel === 'mobile') assertMobileOtpEnabled();
    const { rows } = await query('SELECT * FROM users WHERE username = $1', [
      normalizeUsername(body.username),
    ]);
    const user = rows[0];
    if (!user || user.sentinel_role) throw new ApiError(404, 'USER_NOT_FOUND', 'Account not found.');

    const alreadyVerified =
      body.channel === 'mobile' ? Boolean(user.mobile_verified_at) : Boolean(user.email_verified_at);
    if (alreadyVerified) {
      return res.json({
        sent: false,
        alreadyVerified: true,
        destination: body.channel === 'mobile' ? maskMobile(user.mobile) : maskEmail(user.email),
        devMode: config.otpDevMode,
      });
    }

    if (body.channel === 'mobile' && !config.otpDevMode && mobileProvider() === 'firebase') {
      return res.json({
        sent: false,
        useFirebase: true,
        destination: maskMobile(user.mobile),
        devMode: false,
      });
    }

    assertDeliveryConfigured([body.channel]);
    const code = await withTx((client) => storeOtp(client, user, body.channel));
    if (!config.otpDevMode) {
      await deliverOtp({
        channel: body.channel,
        destination: body.channel === 'mobile' ? user.mobile : user.email,
        code,
        displayName: user.display_name,
      });
    }
    res.json({
      sent: true,
      channel: body.channel,
      destination: body.channel === 'mobile' ? maskMobile(user.mobile) : maskEmail(user.email),
      devCode: config.otpDevMode ? code : null,
      devMode: config.otpDevMode,
      expiresInSeconds: 600,
    });
  }),
);

router.post(
  '/otp/update-destination',
  h(async (req, res) => {
    const body = z
      .object({
        username: z.string().trim().min(1),
        channel: z.enum(['mobile', 'email']),
        destination: z.string().trim().min(5).max(160),
        password: z.string().max(200).optional(),
      })
      .parse(req.body);
    const { rows } = await query('SELECT * FROM users WHERE username = $1', [
      normalizeUsername(body.username),
    ]);
    const user = rows[0];
    if (!user || user.sentinel_role) throw new ApiError(404, 'USER_NOT_FOUND', 'Account not found.');
    const passwordOk = body.password && user.password_hash ? await bcrypt.compare(body.password, user.password_hash) : false;
    if (!passwordOk) {
      throw new ApiError(401, 'INVALID_PASSWORD', 'Enter your account password to change this destination.');
    }
    if (body.channel === 'mobile') assertMobileOtpEnabled();
    const alreadyVerified =
      body.channel === 'mobile' ? Boolean(user.mobile_verified_at) : Boolean(user.email_verified_at);
    if (alreadyVerified) {
      throw new ApiError(400, 'ALREADY_VERIFIED', 'This channel is already verified and cannot be changed here.');
    }

    let destination;
    if (body.channel === 'email') {
      destination = body.destination.toLowerCase();
      if (!z.string().email().safeParse(destination).success) {
        throw new ApiError(400, 'INVALID_EMAIL', 'Enter a valid Gmail address.');
      }
      if (destination === user.email.toLowerCase()) {
        return res.json({ channel: 'email', destination: maskEmail(user.email), changed: false });
      }
      const destKey = emailKey(destination);
      const { rows: dup } = await query(
        'SELECT id FROM users WHERE (LOWER(email) = $1 OR email_key = $3) AND id <> $2',
        [destination, user.id, destKey],
      );
      if (dup[0]) throw new ApiError(409, 'EMAIL_TAKEN', 'That Gmail is already registered to another account.');
      await withTx(async (client) => {
        await client.query('UPDATE users SET email = $2, email_key = $3 WHERE id = $1', [user.id, destination, destKey]);
        await client.query(
          `UPDATE otp_verifications SET consumed_at = now()
           WHERE user_id = $1 AND channel = 'email' AND consumed_at IS NULL`,
          [user.id],
        );
      });
      return res.json({ channel: 'email', destination: maskEmail(destination), changed: true });
    }

    destination = body.destination.replace(/[\s-]/g, '');
    const digits = destination.replace(/\D/g, '');
    if (digits.length < 10 || digits.length > 15) {
      throw new ApiError(400, 'INVALID_MOBILE', 'Enter a valid mobile number (e.g. 03001234567).');
    }
    if (destination === user.mobile) {
      return res.json({ channel: 'mobile', destination: maskMobile(user.mobile), changed: false });
    }
    const { rows: dup } = await query('SELECT id FROM users WHERE mobile = $1 AND id <> $2', [
      destination,
      user.id,
    ]);
    if (dup[0]) throw new ApiError(409, 'MOBILE_TAKEN', 'That mobile number is already registered to another account.');
    await withTx(async (client) => {
      await client.query('UPDATE users SET mobile = $2 WHERE id = $1', [user.id, destination]);
      await client.query(
        `UPDATE otp_verifications SET consumed_at = now()
         WHERE user_id = $1 AND channel = 'mobile' AND consumed_at IS NULL`,
        [user.id],
      );
    });
    res.json({ channel: 'mobile', destination: maskMobile(destination), changed: true });
  }),
);

router.post(
  '/otp/verify',
  h(async (req, res) => {
    const body = otpSchema.parse(req.body);
    if (body.channel === 'mobile') assertMobileOtpEnabled();
    const username = normalizeUsername(body.username);
    const { rows } = await query('SELECT * FROM users WHERE username = $1', [username]);
    const user = rows[0];
    if (!user || user.sentinel_role) throw new ApiError(404, 'USER_NOT_FOUND', 'Account not found.');

    const result = await withTx(async (client) => {
      const { rows: lockedRows } = await client.query('SELECT * FROM users WHERE id = $1 FOR UPDATE', [
        user.id,
      ]);
      const locked = lockedRows[0];
      const field = body.channel === 'mobile' ? 'mobile_verified_at' : 'email_verified_at';
      if (locked[field]) {
        const finalized = await finalizeDualOtp(client, locked, {
          mobileOk: Boolean(locked.mobile_verified_at),
          emailOk: Boolean(locked.email_verified_at),
        });
        return { alreadyVerified: true, ...finalized };
      }
      const { rows: otpRows } = await client.query(
        `SELECT * FROM otp_verifications
         WHERE user_id = $1 AND channel = $2 AND consumed_at IS NULL
         ORDER BY created_at DESC LIMIT 1`,
        [user.id, body.channel],
      );
      const otp = otpRows[0];
      if (!otp) return { error: new ApiError(400, 'OTP_NOT_FOUND', 'Request a new verification code.') };
      if (new Date(otp.expires_at).getTime() < Date.now()) {
        return { error: new ApiError(400, 'OTP_EXPIRED', 'This code has expired. Request a new one.') };
      }
      if (otp.attempts >= 5) {
        return { error: new ApiError(429, 'OTP_LOCKED', 'Too many attempts. Request a fresh code.') };
      }
      const expected = Buffer.from(hashOtp(user.id, body.code));
      const actual = Buffer.from(otp.code_hash);
      const valid = expected.length === actual.length && crypto.timingSafeEqual(expected, actual);
      if (!valid) {
        await client.query('UPDATE otp_verifications SET attempts = attempts + 1 WHERE id = $1', [otp.id]);
        return { error: new ApiError(400, 'OTP_INVALID', 'That code is incorrect. Try again.') };
      }

      await client.query('UPDATE otp_verifications SET consumed_at = now() WHERE id = $1', [otp.id]);
      const mobileOk = body.channel === 'mobile' || Boolean(locked.mobile_verified_at);
      const emailOk = body.channel === 'email' || Boolean(locked.email_verified_at);
      const finalized = await finalizeDualOtp(client, locked, { mobileOk, emailOk });
      return { alreadyVerified: false, ...finalized };
    });

    if (result.error) throw result.error;
    const me = await buildMe(user.id);
    let sessionToken = null;
    if (me.user.dualOtpVerified) {
      sessionToken = signToken(user.id, user.token_version);
      setAuthCookie(res, sessionToken);
    }
    res.json({
      ...me,
      ...(sessionToken ? { sessionToken } : {}),
      walletCreated: result.walletCreated,
      referralPaid: result.referralPaid,
      alreadyVerified: result.alreadyVerified,
    });
  }),
);

/* ---------- Forgot password (Gmail OTP) ---------- */

const forgotSchema = z.object({ identifier: z.string().trim().min(1).max(160) });
const resetSchema = z.object({
  identifier: z.string().trim().min(1).max(160),
  code: z.string().trim().regex(/^\d{6}$/, 'Enter the 6-digit code'),
  password: z.string().min(8).max(72),
});

async function findAccountByIdentifier(identifier) {
  const { rows } = await query(
    'SELECT * FROM users WHERE LOWER(username) = $1 OR LOWER(email) = $1 LIMIT 1',
    [identifier.toLowerCase()],
  );
  const user = rows[0];
  if (!user || user.sentinel_role) {
    throw new ApiError(404, 'USER_NOT_FOUND', 'No Earnify account matches that username or email.');
  }
  return user;
}

router.post(
  '/password/forgot',
  h(async (req, res) => {
    const body = forgotSchema.parse(req.body);
    assertDeliveryConfigured(['email']);
    const user = await findAccountByIdentifier(body.identifier);
    const { rows: recent } = await query(
      'SELECT created_at FROM password_resets WHERE user_id = $1 ORDER BY created_at DESC LIMIT 1',
      [user.id],
    );
    if (recent[0]) {
      const elapsed = Date.now() - new Date(recent[0].created_at).getTime();
      if (elapsed < 30_000) {
        throw new ApiError(429, 'OTP_COOLDOWN', `Wait ${Math.ceil((30_000 - elapsed) / 1000)}s before requesting another code.`);
      }
    }
    const code = otpCode();
    await withTx(async (client) => {
      await client.query(
        'UPDATE password_resets SET consumed_at = now() WHERE user_id = $1 AND consumed_at IS NULL',
        [user.id],
      );
      await client.query(
        `INSERT INTO password_resets (id, user_id, code_hash, expires_at)
         VALUES ($1, $2, $3, now() + interval '10 minutes')`,
        [uuid(), user.id, hashOtp(user.id, code)],
      );
    });
    if (config.otpDevMode) {
      console.log(`[Earnify reset] @${user.username} code=${code}`);
    } else {
      await deliverOtp({
        channel: 'email',
        destination: user.email,
        code,
        displayName: user.display_name,
        purpose: 'reset',
      });
    }
    res.json({
      sent: true,
      username: user.username,
      destination: maskEmail(user.email),
      devMode: config.otpDevMode,
      devCode: config.otpDevMode ? code : null,
      expiresInSeconds: 600,
    });
  }),
);

router.post(
  '/password/reset',
  h(async (req, res) => {
    const body = resetSchema.parse(req.body);
    const user = await findAccountByIdentifier(body.identifier);
    assertStrongPassword(body.password);
    const passwordHash = await bcrypt.hash(body.password, 10);
    const result = await withTx(async (client) => {
      const { rows: lockedRows } = await client.query('SELECT * FROM users WHERE id = $1 FOR UPDATE', [user.id]);
      const locked = lockedRows[0];
      if (locked.status !== 'active') {
        throw new ApiError(403, 'ACCOUNT_SUSPENDED', 'This account is suspended.');
      }
      const { rows } = await client.query(
        `SELECT * FROM password_resets
         WHERE user_id = $1 AND consumed_at IS NULL
         ORDER BY created_at DESC LIMIT 1`,
        [user.id],
      );
      const reset = rows[0];
      if (!reset) return { error: new ApiError(400, 'OTP_NOT_FOUND', 'Request a new reset code.') };
      if (new Date(reset.expires_at).getTime() < Date.now()) {
        return { error: new ApiError(400, 'OTP_EXPIRED', 'This code has expired. Request a new one.') };
      }
      if (reset.attempts >= 5) {
        return { error: new ApiError(429, 'OTP_LOCKED', 'Too many attempts. Request a fresh code.') };
      }
      const expected = Buffer.from(hashOtp(user.id, body.code));
      const actual = Buffer.from(reset.code_hash);
      const valid = expected.length === actual.length && crypto.timingSafeEqual(expected, actual);
      if (!valid) {
        await client.query('UPDATE password_resets SET attempts = attempts + 1 WHERE id = $1', [reset.id]);
        return { error: new ApiError(400, 'OTP_INVALID', 'That code is incorrect. Try again.') };
      }
      await client.query(
        'UPDATE password_resets SET consumed_at = now() WHERE user_id = $1 AND consumed_at IS NULL',
        [user.id],
      );
      await client.query(
        'UPDATE users SET password_hash = $2, token_version = token_version + 1 WHERE id = $1',
        [user.id, passwordHash],
      );
      return { ok: true };
    });
    if (result.error) throw result.error;
    clearAuthCookie(res);
    res.json({ ok: true, username: user.username });
  }),
);

router.get('/otp/providers', (req, res) => {
  res.json({
    email: config.otpDevMode ? 'dev' : 'smtp',
    mobileEnabled: config.otpMobileEnabled,
    mobile: config.otpMobileEnabled ? mobileProvider() : 'disabled',
    firebase:
      config.otpMobileEnabled && firebaseEnabled() && !config.otpDevMode ? firebaseClientConfig() : null,
  });
});

router.post(
  '/otp/firebase',
  h(async (req, res) => {
    assertMobileOtpEnabled();
    const body = z
      .object({ username: z.string().trim().min(1), idToken: z.string().min(20) })
      .parse(req.body);
    const username = normalizeUsername(body.username);
    const { rows } = await query('SELECT * FROM users WHERE username = $1', [username]);
    const user = rows[0];
    if (!user || user.sentinel_role) throw new ApiError(404, 'USER_NOT_FOUND', 'Account not found.');
    const decoded = await verifyPhoneIdToken(body.idToken);
    if (!samePhone(decoded.phone_number, user.mobile)) {
      throw new ApiError(400, 'PHONE_MISMATCH', 'The verified number does not match this account.');
    }
    const result = await withTx(async (client) => {
      const { rows: lockedRows } = await client.query('SELECT * FROM users WHERE id = $1 FOR UPDATE', [
        user.id,
      ]);
      const locked = lockedRows[0];
      if (locked.mobile_verified_at) {
        return {
          alreadyVerified: true,
          walletCreated: false,
          referralPaid: null,
          fullyVerified: Boolean(locked.dual_otp_verified),
        };
      }
      const finalized = await finalizeDualOtp(client, locked, {
        mobileOk: true,
        emailOk: Boolean(locked.email_verified_at),
      });
      return { alreadyVerified: false, ...finalized };
    });
    const me = await buildMe(user.id);
    let sessionToken = null;
    if (me.user.dualOtpVerified) {
      sessionToken = signToken(user.id, user.token_version);
      setAuthCookie(res, sessionToken);
    }
    res.json({
      ...me,
      ...(sessionToken ? { sessionToken } : {}),
      walletCreated: result.walletCreated,
      referralPaid: result.referralPaid,
      alreadyVerified: result.alreadyVerified,
    });
  }),
);

router.get(
  '/session-token',
  requireAuth,
  h(async (req, res) => {
    res.json({ token: signToken(req.user.id, req.user.token_version) });
  }),
);

router.get(
  '/ws-ticket',
  requireAuth,
  h(async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.json({ ticket: signWsTicket(req.user.id, req.user.token_version) });
  }),
);

router.post(
  '/session',
  h(async (req, res) => {
    const { token } = z.object({ token: z.string().min(20) }).parse(req.body);
    let payload;
    try {
      payload = jwt.verify(token, config.jwtSecret);
    } catch {
      throw new ApiError(401, 'SESSION_EXPIRED', 'This saved account has expired. Sign in to it again.');
    }
    const { rows } = await query(
      "SELECT id, token_version FROM users WHERE id = $1 AND status = 'active'",
      [payload.sub],
    );
    if (!rows[0]) throw new ApiError(401, 'SESSION_EXPIRED', 'This saved account is no longer available.');
    if (Number(payload.tv || 0) !== Number(rows[0].token_version || 0)) {
      throw new ApiError(401, 'SESSION_EXPIRED', 'This saved account has expired. Sign in to it again.');
    }
    setAuthCookie(res, token);
    const me = await buildMe(rows[0].id);
    res.json({ ...me, sessionToken: token });
  }),
);

router.get(
  '/me',
  requireAuth,
  h(async (req, res) => {
    const me = await buildMe(req.user.id);
    res.json(me);
  }),
);

router.post(
  '/logout',
  h(async (req, res) => {
    if (req.user?.id) {
      await query('UPDATE users SET token_version = token_version + 1 WHERE id = $1', [req.user.id]);
    }
    clearAuthCookie(res);
    clearAdmin2faCookie(res);
    res.json({ ok: true });
  }),
);

/* ---------- Admin panel password unlock ---------- */

function sameSecret(a, b) {
  const ha = crypto.createHash('sha256').update(String(a)).digest();
  const hb = crypto.createHash('sha256').update(String(b)).digest();
  return crypto.timingSafeEqual(ha, hb);
}

async function adminUnlockState(adminId) {
  const { rows } = await query(
    `SELECT action, EXTRACT(EPOCH FROM created_at) * 1000 AS ts
       FROM admin_audit_logs
      WHERE admin_id = $1
        AND action IN ('admin.password_failed', 'admin.password_unlocked', 'admin.locked')
      ORDER BY created_at DESC, id DESC
      LIMIT 8`,
    [adminId],
  );
  const nowMs = Date.now();
  let fails = 0;
  let latestFailMs = 0;
  for (const row of rows) {
    if (row.action !== 'admin.password_failed') break;
    const ts = Number(row.ts);
    if (nowMs - ts > ADMIN_LOCK_MS) break;
    if (!latestFailMs) latestFailMs = ts;
    fails += 1;
  }
  const lockedUntil = fails >= ADMIN_MAX_FAILS ? latestFailMs + ADMIN_LOCK_MS : 0;
  return { fails, lockedUntil, nowMs };
}

router.post(
  '/admin-lock',
  requireAuth,
  requireVerified,
  h(async (req, res) => {
    assertOfficialAdmin(req);
    clearAdmin2faCookie(res);
    await query(
      `INSERT INTO admin_audit_logs (admin_id, action, target_type, target_id, ip)
       VALUES ($1, 'admin.locked', 'user', $2, $3)`,
      [req.user.id, String(req.user.id), req.ip || null],
    ).catch(() => {});
    res.json({ verified: false });
  }),
);

router.get(
  '/admin-unlock/status',
  requireAuth,
  requireVerified,
  h(async (req, res) => {
    assertOfficialAdmin(req);
    const state = await adminUnlockState(req.user.id);
    const locked = state.lockedUntil > state.nowMs;
    res.json({
      verified: isAdmin2faVerified(req),
      method: 'password',
      locked,
      retryAfterSeconds: locked ? Math.ceil((state.lockedUntil - state.nowMs) / 1000) : 0,
      attemptsLeft: locked ? 0 : Math.max(0, ADMIN_MAX_FAILS - state.fails),
    });
  }),
);

router.post(
  '/admin-unlock',
  requireAuth,
  requireVerified,
  h(async (req, res) => {
    assertOfficialAdmin(req);
    if (!config.adminPanelPassword) {
      throw new ApiError(503, 'ADMIN_PASSWORD_NOT_SET', 'Admin password is not configured.');
    }
    const { password } = z.object({ password: z.string().min(1).max(200) }).parse(req.body || {});
    const state = await adminUnlockState(req.user.id);
    if (state.lockedUntil > state.nowMs) {
      const waitSec = Math.ceil((state.lockedUntil - state.nowMs) / 1000);
      res.set('Retry-After', String(waitSec));
      throw new ApiError(
        429,
        'ADMIN_LOCKED',
        `Too many wrong attempts. Admin unlock is locked for ${Math.ceil(waitSec / 60)} more minute(s).`,
      );
    }
    if (!sameSecret(password, config.adminPanelPassword)) {
      await query(
        `INSERT INTO admin_audit_logs (admin_id, action, target_type, target_id, ip)
         VALUES ($1, 'admin.password_failed', 'user', $2, $3)`,
        [req.user.id, String(req.user.id), req.ip || null],
      ).catch(() => {});
      const left = Math.max(0, ADMIN_MAX_FAILS - (state.fails + 1));
      if (left <= 0) {
        res.set('Retry-After', String(Math.ceil(ADMIN_LOCK_MS / 1000)));
        throw new ApiError(429, 'ADMIN_LOCKED', 'Too many wrong attempts. Admin unlock is locked for 15 minutes.');
      }
      throw new ApiError(401, 'ADMIN_PASSWORD_INVALID', `Wrong admin password. ${left} attempt(s) left before a 15 minute lock.`);
    }
    await query(
      `INSERT INTO admin_audit_logs (admin_id, action, target_type, target_id, ip)
       VALUES ($1, 'admin.password_unlocked', 'user', $2, $3)`,
      [req.user.id, String(req.user.id), req.ip || null],
    );
    setAdmin2faCookie(res, req.user.id, req.user.token_version);
    res.json({ verified: true, expiresInSeconds: 8 * 60 * 60 });
  }),
);

/* ---------- Admin step-up 2FA (email OTP) ---------- */

function assertOfficialAdmin(req) {
  if (!isOfficialAdmin(req.user)) throw new ApiError(403, 'FORBIDDEN', 'Admin access required.');
}

router.get(
  '/admin-otp/status',
  requireAuth,
  requireVerified,
  h(async (req, res) => {
    assertOfficialAdmin(req);
    res.json({
      required: true,
      verified: isAdmin2faVerified(req),
      destination: maskEmail(req.user.email),
      devMode: config.otpDevMode,
    });
  }),
);

router.post(
  '/admin-otp/request',
  requireAuth,
  requireVerified,
  h(async (req, res) => {
    assertOfficialAdmin(req);
    assertDeliveryConfigured(['email']);
    const { rows: recent } = await query(
      'SELECT created_at FROM admin_otps WHERE user_id = $1 ORDER BY created_at DESC LIMIT 1',
      [req.user.id],
    );
    if (recent[0]) {
      const elapsed = Date.now() - new Date(recent[0].created_at).getTime();
      if (elapsed < 30_000) {
        throw new ApiError(429, 'OTP_COOLDOWN', `Wait ${Math.ceil((30_000 - elapsed) / 1000)}s before requesting another code.`);
      }
    }
    const code = otpCode();
    await withTx(async (client) => {
      await client.query(
        'UPDATE admin_otps SET consumed_at = now() WHERE user_id = $1 AND consumed_at IS NULL',
        [req.user.id],
      );
      await client.query(
        `INSERT INTO admin_otps (id, user_id, code_hash, expires_at)
         VALUES ($1, $2, $3, now() + interval '10 minutes')`,
        [uuid(), req.user.id, hashOtp(req.user.id, code)],
      );
    });
    if (!config.otpDevMode) {
      await deliverOtp({
        channel: 'email',
        destination: req.user.email,
        code,
        displayName: req.user.display_name,
        purpose: 'admin',
      });
    }
    res.json({
      sent: true,
      destination: maskEmail(req.user.email),
      devMode: config.otpDevMode,
      devCode: config.otpDevMode ? code : null,
      expiresInSeconds: 600,
    });
  }),
);

router.post(
  '/admin-otp/verify',
  requireAuth,
  requireVerified,
  h(async (req, res) => {
    assertOfficialAdmin(req);
    const { code } = z
      .object({ code: z.string().trim().regex(/^\d{6}$/, 'Enter the 6-digit code') })
      .parse(req.body);
    const result = await withTx(async (client) => {
      const { rows } = await client.query(
        `SELECT * FROM admin_otps
         WHERE user_id = $1 AND consumed_at IS NULL
         ORDER BY created_at DESC LIMIT 1`,
        [req.user.id],
      );
      const otp = rows[0];
      if (!otp) return { error: new ApiError(400, 'OTP_NOT_FOUND', 'Request a new admin code.') };
      if (new Date(otp.expires_at).getTime() < Date.now()) {
        return { error: new ApiError(400, 'OTP_EXPIRED', 'This code has expired. Request a new one.') };
      }
      if (otp.attempts >= 5) {
        return { error: new ApiError(429, 'OTP_LOCKED', 'Too many attempts. Request a fresh code.') };
      }
      const expected = Buffer.from(hashOtp(req.user.id, code));
      const actual = Buffer.from(otp.code_hash);
      const valid = expected.length === actual.length && crypto.timingSafeEqual(expected, actual);
      if (!valid) {
        await client.query('UPDATE admin_otps SET attempts = attempts + 1 WHERE id = $1', [otp.id]);
        return { error: new ApiError(400, 'OTP_INVALID', 'That code is incorrect. Try again.') };
      }
      await client.query('UPDATE admin_otps SET consumed_at = now() WHERE id = $1', [otp.id]);
      await client.query(
        `INSERT INTO admin_audit_logs (admin_id, action, target_type, target_id, ip)
         VALUES ($1, 'admin.2fa_verified', 'user', $2, $3)`,
        [req.user.id, String(req.user.id), req.ip || null],
      );
      return { ok: true };
    });
    if (result.error) throw result.error;
    setAdmin2faCookie(res, req.user.id, req.user.token_version);
    res.json({ verified: true, expiresInSeconds: 8 * 60 * 60 });
  }),
);

export default router;
