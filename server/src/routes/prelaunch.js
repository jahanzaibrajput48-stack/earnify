import { Router } from 'express';
import { z } from 'zod';
import { query } from '../db.js';
import { getPlatformSettings } from '../services/economy.js';
import { ApiError, generateWalletAddress, h, isValidUsername, normalizeUsername, uuid } from '../utils.js';

const router = Router();

router.get(
  '/public/config',
  h(async (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      const settings = await getPlatformSettings();
      res.json({
        comingSoonEnabled: Boolean(settings.coming_soon_enabled ?? true),
        depositEnabled: Boolean(settings.deposit_enabled ?? true),
        welcomeBonusEfy: Number(settings.welcome_bonus_efy ?? 2500),
      });
    } catch {
      res.json({ comingSoonEnabled: true, depositEnabled: true, welcomeBonusEfy: 2500 });
    }
  }),
);

function normalizeContact(raw) {
  const value = String(raw || '').trim();
  if (value.includes('@')) {
    const email = value.toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) {
      throw new ApiError(400, 'INVALID_CONTACT', 'Enter a valid email address.');
    }
    return { contact: email, type: 'email' };
  }
  const cleaned = value.replace(/[\s\-()]/g, '');
  if (!/^\+?\d{7,15}$/.test(cleaned)) {
    throw new ApiError(400, 'INVALID_CONTACT', 'Enter a valid email or mobile number (e.g. 03xx-xxxxxxx).');
  }
  return { contact: cleaned, type: 'mobile' };
}

router.post(
  '/prelaunch/account',
  h(async (req, res) => {
    const body = z
      .object({
        username: z.string().trim().min(3).max(24),
        contact: z.string().trim().min(5).max(160),
      })
      .parse(req.body);
    const username = normalizeUsername(body.username);
    if (!isValidUsername(username)) {
      throw new ApiError(400, 'INVALID_USERNAME', 'Use 3–24 lowercase letters, numbers or underscores.');
    }
    const { contact, type } = normalizeContact(body.contact);

    const { rows: saved } = await query(
      `SELECT username, contact FROM prelaunch_accounts
       WHERE LOWER(username) = $1 OR LOWER(contact) = $2 LIMIT 1`,
      [username, contact.toLowerCase()],
    );
    if (saved[0]) {
      const takenUsername = saved[0].username.toLowerCase() === username;
      throw new ApiError(
        409,
        takenUsername ? 'USERNAME_TAKEN' : 'CONTACT_TAKEN',
        takenUsername ? 'This username is already reserved.' : 'This email/mobile already has a reserved account.',
      );
    }

    const params = type === 'email'
      ? [username, contact]
      : [username, contact, contact.replace(/^\+/, '')];
    const { rows: existing } = await query(
      type === 'email'
        ? `SELECT username FROM users WHERE username = $1 OR LOWER(email) = $2 LIMIT 1`
        : `SELECT username FROM users WHERE username = $1 OR mobile = $2 OR mobile = $3 LIMIT 1`,
      params,
    );
    if (existing[0]) {
      const takenUsername = existing[0].username === username;
      throw new ApiError(
        409,
        takenUsername ? 'USERNAME_TAKEN' : 'CONTACT_TAKEN',
        takenUsername
          ? 'This username is already taken. Try another one.'
          : 'This email/mobile is already registered. Sign in after launch.',
      );
    }

    const id = uuid();
    for (let attempt = 0; attempt < 5; attempt += 1) {
      try {
        const { rows } = await query(
          `INSERT INTO prelaunch_accounts (id, username, contact, address)
           VALUES ($1, $2, $3, $4)
           RETURNING id, username, contact, address, created_at`,
          [id, username, contact, generateWalletAddress()],
        );
        return res.status(201).json({
          account: {
            id: rows[0].id,
            username: rows[0].username,
            contact: rows[0].contact,
            address: rows[0].address,
            createdAt: rows[0].created_at,
          },
        });
      } catch (error) {
        if (error?.code !== '23505') throw error;
      }
    }
    throw new ApiError(409, 'ACCOUNT_EXISTS', 'This username or contact is already saved. Try another one.');
  }),
);

export default router;
