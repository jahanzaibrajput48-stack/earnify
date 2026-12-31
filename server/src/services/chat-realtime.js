import { query } from '../db.js';

const socketsByUser = new Map();

function sendJson(ws, payload) {
  if (ws?.readyState === 1) {
    try { ws.send(JSON.stringify(payload)); } catch { /* ignore */ }
  }
}

function publicUser(user) {
  return {
    id: user.id,
    username: user.username,
    displayName: user.display_name,
    avatarUrl: user.avatar_url,
    avatarColor: user.avatar_color,
  };
}

export function isUserOnline(userId) {
  const set = socketsByUser.get(userId);
  return Boolean(set && set.size > 0);
}

export function sendToUser(userId, payload) {
  const set = socketsByUser.get(userId);
  if (!set || !set.size) return false;
  for (const ws of [...set]) sendJson(ws, payload);
  return true;
}

async function getCall(callId) {
  const { rows } = await query('SELECT * FROM calls WHERE id = $1::uuid', [callId]);
  return rows[0] || null;
}

async function markAccepted(callId) {
  await query(
    "UPDATE calls SET status = 'accepted', answered_at = now() WHERE id = $1::uuid AND status = 'ringing'",
    [callId],
  );
}

async function markEnded(callId) {
  const { rows } = await query(
    `UPDATE calls SET status = 'ended', ended_at = now(),
       duration_seconds = GREATEST(0, FLOOR(EXTRACT(EPOCH FROM (now() - COALESCE(answered_at, now()))))::int)
     WHERE id = $1::uuid AND status IN ('ringing', 'accepted')
     RETURNING duration_seconds`,
    [callId],
  );
  return Number(rows[0]?.duration_seconds || 0);
}

async function markClosed(callId, status, fromStatuses = ['ringing', 'accepted']) {
  await query(
    'UPDATE calls SET status = $2, ended_at = now() WHERE id = $1::uuid AND status = ANY($3::text[])',
    [callId, status, fromStatuses],
  );
}

async function handleCallMessage(ws, user, msg) {
  const type = String(msg.type || '');
  if (type === 'ping') {
    sendJson(ws, { type: 'pong' });
    return;
  }
  const allowed = ['call:offer', 'call:answer', 'call:ice', 'call:reject', 'call:cancel', 'call:hangup'];
  if (!allowed.includes(type)) return;
  const callId = String(msg.callId || '');
  if (!/^[0-9a-f-]{36}$/i.test(callId)) return;
  const call = await getCall(callId);
  if (!call) return;
  const isCaller = call.caller_id === user.id;
  const isCallee = call.callee_id === user.id;
  if (!isCaller && !isCallee) return;
  const peerId = isCaller ? call.callee_id : call.caller_id;

  if (type === 'call:offer') {
    if (!isCaller || call.status !== 'ringing') return;
    const delivered = sendToUser(peerId, {
      type: 'call:offer',
      callId,
      kind: call.kind,
      from: publicUser(user),
      sdp: msg.sdp || null,
    });
    if (!delivered) {
      await markClosed(callId, 'missed', ['ringing']);
      sendJson(ws, { type: 'call:unavailable', callId });
    }
    return;
  }

  if (type === 'call:answer') {
    if (!isCallee || call.status !== 'ringing') return;
    await markAccepted(callId);
    sendToUser(peerId, { type: 'call:answer', callId, sdp: msg.sdp || null });
    sendToUser(call.callee_id, { type: 'call:accepted', callId });
    return;
  }

  if (type === 'call:ice') {
    if (!['ringing', 'accepted'].includes(call.status)) return;
    if (!msg.candidate) return;
    sendToUser(peerId, { type: 'call:ice', callId, candidate: msg.candidate });
    return;
  }

  if (type === 'call:reject') {
    if (!isCallee || !['ringing', 'accepted'].includes(call.status)) return;
    await markClosed(callId, 'declined');
    sendToUser(peerId, { type: 'call:reject', callId });
    sendJson(ws, { type: 'call:ended', callId, status: 'declined', durationSeconds: 0 });
    return;
  }

  if (type === 'call:cancel') {
    if (!isCaller || call.status !== 'ringing') return;
    const status = msg.reason === 'missed' ? 'missed' : 'cancelled';
    await markClosed(callId, status, ['ringing']);
    sendToUser(peerId, { type: 'call:cancel', callId, reason: msg.reason || '' });
    sendJson(ws, { type: 'call:ended', callId, status, durationSeconds: 0 });
    return;
  }

  if (type === 'call:hangup') {
    if (!['ringing', 'accepted'].includes(call.status)) return;
    let status = 'ended';
    let durationSeconds = 0;
    if (call.status === 'ringing') {
      status = isCaller ? 'cancelled' : 'declined';
      await markClosed(callId, status, ['ringing']);
    } else {
      durationSeconds = await markEnded(callId);
    }
    const payload = { type: 'call:ended', callId, status, durationSeconds };
    sendToUser(peerId, payload);
    sendJson(ws, payload);
  }
}

async function cleanupUserCalls(userId) {
  if (isUserOnline(userId)) return;
  const { rows } = await query(
    `SELECT * FROM calls
     WHERE (caller_id = $1::uuid OR callee_id = $1::uuid) AND status IN ('ringing', 'accepted')`,
    [userId],
  );
  for (const call of rows) {
    const isCaller = call.caller_id === userId;
    const peerId = isCaller ? call.callee_id : call.caller_id;
    if (call.status === 'accepted') {
      const durationSeconds = await markEnded(call.id);
      sendToUser(peerId, { type: 'call:ended', callId: call.id, status: 'ended', durationSeconds });
    } else {
      const status = isCaller ? 'cancelled' : 'missed';
      await markClosed(call.id, status, ['ringing']);
      sendToUser(peerId, { type: 'call:ended', callId: call.id, status, durationSeconds: 0 });
    }
  }
}

export function attachChatSocket(ws, user) {
  let set = socketsByUser.get(user.id);
  if (!set) {
    set = new Set();
    socketsByUser.set(user.id, set);
  }
  set.add(ws);
  ws.on('error', () => {});
  let windowStart = Date.now();
  let windowCount = 0;
  ws.on('message', async (data, isBinary) => {
    if (isBinary) return;
    const now = Date.now();
    if (now - windowStart > 10000) {
      windowStart = now;
      windowCount = 0;
    }
    windowCount += 1;
    if (windowCount > 120) return;
    if (data.length > 65536) return;
    try {
      const msg = JSON.parse(data.toString());
      if (msg?.type === 'ping') sendJson(ws, { type: 'pong' });
      else await handleCallMessage(ws, user, msg || {});
    } catch { /* ignore malformed frames */ }
  });
  ws.on('close', () => {
    set.delete(ws);
    if (!set.size) socketsByUser.delete(user.id);
    cleanupUserCalls(user.id).catch(() => {});
  });
  sendJson(ws, { type: 'ready', userId: user.id });
}
