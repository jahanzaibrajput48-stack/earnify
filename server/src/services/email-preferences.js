import crypto from 'node:crypto';
import { config } from '../config.js';
import { query } from '../db.js';

export function normalizeEmail(email) {
  return String(email || '').trim().toLowerCase();
}

function sign(email) {
  return crypto
    .createHmac('sha256', config.jwtSecret)
    .update(`email-unsubscribe:${email}`)
    .digest('base64url');
}

export function unsubscribeToken(email) {
  const normalized = normalizeEmail(email);
  return `${Buffer.from(normalized, 'utf8').toString('base64url')}.${sign(normalized)}`;
}

export function verifyUnsubscribeToken(token) {
  const parts = String(token || '').trim().split('.');
  if (parts.length !== 2) return null;
  let email;
  try {
    email = normalizeEmail(Buffer.from(parts[0], 'base64url').toString('utf8'));
  } catch {
    return null;
  }
  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return null;
  const expected = sign(email);
  const givenBuf = Buffer.from(parts[1]);
  const expectedBuf = Buffer.from(expected);
  if (givenBuf.length !== expectedBuf.length) return null;
  if (!crypto.timingSafeEqual(givenBuf, expectedBuf)) return null;
  return email;
}

export function unsubscribeUrl(email) {
  return `${config.siteUrl}/api/email/unsubscribe?token=${encodeURIComponent(unsubscribeToken(email))}`;
}

export function resubscribeUrl(email) {
  return `${config.siteUrl}/api/email/resubscribe?token=${encodeURIComponent(unsubscribeToken(email))}`;
}

export async function isEmailUnsubscribed(email) {
  const normalized = normalizeEmail(email);
  if (!normalized) return false;
  const { rows } = await query('SELECT 1 FROM email_unsubscribes WHERE email = $1 LIMIT 1', [normalized]);
  return Boolean(rows[0]);
}

export async function unsubscribeEmail(email) {
  const normalized = normalizeEmail(email);
  if (!normalized) return;
  await query(
    'INSERT INTO email_unsubscribes (email) VALUES ($1) ON CONFLICT (email) DO NOTHING',
    [normalized],
  );
}

export async function resubscribeEmail(email) {
  const normalized = normalizeEmail(email);
  if (!normalized) return;
  await query('DELETE FROM email_unsubscribes WHERE email = $1', [normalized]);
}
