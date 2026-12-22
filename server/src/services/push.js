import { getMessaging } from 'firebase-admin/messaging';
import { firebaseAdminApp } from './firebase.js';
import { query } from '../db.js';

const CHANNEL_ID = 'earnify_default';
const INVALID_TOKEN_CODES = new Set([
  'messaging/registration-token-not-registered',
  'messaging/invalid-registration-token',
  'messaging/invalid-argument',
]);

let messaging = null;

function messagingClient() {
  if (messaging) return messaging;
  const app = firebaseAdminApp();
  if (!app) return null;
  messaging = getMessaging(app);
  return messaging;
}

export function pushConfigured() {
  return Boolean(firebaseAdminApp());
}

export async function sendPushToUsers(userIds, { title, body, url = '/', type = 'general', data = {} } = {}) {
  try {
    const ids = [...new Set((Array.isArray(userIds) ? userIds : [userIds]).filter(Boolean).map(String))];
    const textTitle = String(title || '').trim().slice(0, 120);
    if (!ids.length || !textTitle) return { sent: 0, failed: 0 };
    const client = messagingClient();
    if (!client) return { sent: 0, failed: 0, skipped: 'push_not_configured' };
    const { rows } = await query(
      'SELECT DISTINCT token FROM push_tokens WHERE user_id = ANY($1::uuid[])',
      [ids],
    );
    const tokens = rows.map((row) => row.token).filter(Boolean);
    if (!tokens.length) return { sent: 0, failed: 0 };

    const payloadData = {};
    for (const [key, value] of Object.entries({ ...data, type, url: url || '/' })) {
      if (value !== undefined && value !== null) payloadData[key] = String(value).slice(0, 500);
    }
    const base = {
      notification: {
        title: textTitle,
        body: String(body || '').trim().slice(0, 240),
      },
      data: payloadData,
      android: {
        priority: 'high',
        notification: {
          channelId: CHANNEL_ID,
          icon: 'ic_stat_earnify',
          color: '#B4552F',
          sound: 'default',
        },
      },
    };

    let sent = 0;
    let failed = 0;
    const deadTokens = [];
    for (let offset = 0; offset < tokens.length; offset += 500) {
      const chunk = tokens.slice(offset, offset + 500);
      const result = await client.sendEach(chunk.map((token) => ({ token, ...base })));
      result.responses.forEach((response, index) => {
        if (response.success) {
          sent += 1;
          return;
        }
        failed += 1;
        const code = response.error?.code || response.error?.errorInfo?.code || '';
        if (INVALID_TOKEN_CODES.has(code)) deadTokens.push(chunk[index]);
        else console.warn('[push] send failed:', code || response.error?.message || 'unknown');
      });
    }
    if (deadTokens.length) {
      await query('DELETE FROM push_tokens WHERE token = ANY($1::text[])', [deadTokens]).catch((error) => {
        console.warn('[push] token cleanup failed:', error.message);
      });
    }
    if (sent || failed) console.log('[push] dispatched', { type, sent, failed, users: ids.length });
    return { sent, failed };
  } catch (error) {
    console.warn('[push] dispatch error:', error?.message || 'unknown');
    return { sent: 0, failed: 0 };
  }
}

export function queuePush(userIds, payload) {
  sendPushToUsers(userIds, payload).catch(() => {});
}
