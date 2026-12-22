import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const SERVER_ROOT = path.resolve(__dirname, '..');
export const UPLOAD_DIR = path.resolve(SERVER_ROOT, process.env.UPLOAD_DIR || 'uploads');

dotenv.config({ path: path.join(SERVER_ROOT, '.env') });

const isProd = process.env.NODE_ENV === 'production';

export const config = {
  isProd,
  port: Number(process.env.PORT || 4000),
  clientOrigin: process.env.CLIENT_ORIGIN || 'http://localhost:5173',
  siteUrl: (process.env.PUBLIC_SITE_URL || 'https://earnify.dpdns.org').trim().replace(/\/+$/, ''),
  databaseUrl: (process.env.DATABASE_URL || '').trim(),
  pgliteDir: path.resolve(SERVER_ROOT, process.env.PGLITE_DIR || '.pglite'),
  pgliteRelaxedDurability: process.env.PGLITE_RELAXED_DURABILITY === 'true',
  autoSetup: process.env.AUTO_SETUP !== 'false',
  backupIntervalHours: Number(process.env.BACKUP_INTERVAL_HOURS || 6),
  jwtSecret: process.env.JWT_SECRET || 'earnify-dev-secret-change-me',
  jwtTtl: process.env.JWT_TTL || '7d',
  otpDevMode:
    process.env.OTP_DEV_MODE === 'true' || (!isProd && process.env.OTP_DEV_MODE !== 'false'),
  // While phone SMS billing is unavailable, Gmail OTP alone activates the account.
  // Set OTP_REQUIRE_MOBILE=true to require mobile + Gmail again.
  otpRequireMobile: process.env.OTP_REQUIRE_MOBILE === 'true',
  // Mobile/number OTP is switched off; only Gmail OTP runs. Set OTP_MOBILE_ENABLED=true to re-enable.
  otpMobileEnabled: process.env.OTP_MOBILE_ENABLED === 'true',
  smtp: {
    host: process.env.SMTP_HOST || '',
    port: Number(process.env.SMTP_PORT || 587),
    secure: process.env.SMTP_SECURE === 'true',
    user: process.env.SMTP_USER || '',
    pass: process.env.SMTP_PASS || '',
    from: process.env.SMTP_FROM || process.env.SMTP_USER || '',
    fromName: process.env.SMTP_FROM_NAME || 'Earnify',
  },
  twilio: {
    sid: process.env.TWILIO_ACCOUNT_SID || '',
    token: process.env.TWILIO_AUTH_TOKEN || '',
    from: process.env.TWILIO_FROM || '',
  },
  firebase: {
    projectId: process.env.FIREBASE_PROJECT_ID || '',
    apiKey: process.env.FIREBASE_API_KEY || '',
    authDomain: process.env.FIREBASE_AUTH_DOMAIN || '',
    appId: process.env.FIREBASE_APP_ID || '',
    messagingSenderId: process.env.FIREBASE_MESSAGING_SENDER_ID || '',
    serviceAccount: path.resolve(
      SERVER_ROOT,
      process.env.FIREBASE_SERVICE_ACCOUNT || 'firebase-service-account.json',
    ),
  },
  sandboxDeposits:
    process.env.SANDBOX_DEPOSITS === 'true' || (!isProd && process.env.SANDBOX_DEPOSITS !== 'false'),
  cookieName: 'earnify_token',
  admin2faCookieName: 'earnify_admin_2fa',
  adminPanelPassword: process.env.ADMIN_PANEL_PASSWORD || '',
};
