import fs from 'node:fs';
import { cert, getApps, initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { config } from '../config.js';
import { ApiError } from '../utils.js';

const APP_NAME = 'earnify-admin';
let app = null;

export function firebaseEnabled() {
  const f = config.firebase;
  return Boolean(f.projectId && f.apiKey && f.appId && fs.existsSync(f.serviceAccount));
}

export function firebaseClientConfig() {
  const f = config.firebase;
  return {
    apiKey: f.apiKey,
    authDomain: f.authDomain || `${f.projectId}.firebaseapp.com`,
    projectId: f.projectId,
    appId: f.appId,
    messagingSenderId: f.messagingSenderId,
  };
}

function adminApp() {
  if (app) return app;
  const existing = getApps().find((instance) => instance.name === APP_NAME);
  if (existing) {
    app = existing;
    return app;
  }
  if (!fs.existsSync(config.firebase.serviceAccount)) return null;
  const credentials = JSON.parse(fs.readFileSync(config.firebase.serviceAccount, 'utf8'));
  app = initializeApp({ credential: cert(credentials) }, APP_NAME);
  return app;
}

export function firebaseAdminApp() {
  return adminApp();
}

export async function verifyPhoneIdToken(idToken) {
  const instance = adminApp();
  if (!instance) {
    throw new ApiError(503, 'FIREBASE_UNCONFIGURED', 'Phone verification is not configured yet.');
  }
  try {
    const decoded = await getAuth(instance).verifyIdToken(idToken);
    if (!decoded.phone_number) {
      throw new ApiError(400, 'PHONE_MISSING', 'That token does not contain a verified phone number.');
    }
    return decoded;
  } catch (error) {
    if (error instanceof ApiError) throw error;
    throw new ApiError(401, 'PHONE_TOKEN_INVALID', 'Phone verification expired. Send a new code and try again.');
  }
}

export function samePhone(a, b) {
  const norm = (value) => String(value || '').replace(/\D/g, '').replace(/^0+/, '');
  const left = norm(a);
  const right = norm(b);
  if (!left || !right) return false;
  return left === right || left.endsWith(right) || right.endsWith(left);
}