import crypto from 'node:crypto';
import { WebSocketServer } from 'ws';
import jwt from 'jsonwebtoken';
import { config } from '../config.js';
import { query } from '../db.js';
import { isOfficialAdmin } from '../middleware/rbac.js';
import { liveLog } from './live-debug.js';
import { attachChatSocket } from './chat-realtime.js';

const rooms = new Map();
const adminSockets = new Set();
const hostGraceTimers = new Map();
const httpHostTimers = new Map();
const HOST_RECONNECT_GRACE_MS = 25000;
const HTTP_HOST_IDLE_MS = 30000;
let wssRef = null;
let shuttingDown = false;

function clearHostGrace(postId) {
  const timer = hostGraceTimers.get(postId);
  if (timer) clearTimeout(timer);
  hostGraceTimers.delete(postId);
}

function clearHttpHostTimer(postId) {
  const timer = httpHostTimers.get(postId);
  if (timer) clearTimeout(timer);
  httpHostTimers.delete(postId);
}

function totalViewers(room) {
  return room.viewers.size + room.httpViewers.size;
}

function httpHostActive(room, windowMs = 6000) {
  return Boolean(room?.httpHost && Date.now() - room.httpHost.lastChunkAt < windowMs);
}

const WEBM_CLUSTER_ID = Buffer.from('1f43b675', 'hex');
// Keep the replay window short so late joiners start near the live edge, and
// never shorter than one video keyframe so the picture starts together with sound.
const REPLAY_CLUSTER_LIMIT = 8;
const REPLAY_CLUSTER_MAX = 24;
const PRE_HEADER_LIMIT = 512 * 1024;

// MediaRecorder slices WebM at arbitrary byte offsets, so replayed chunks must be
// rebuilt as header + contiguous cluster-aligned bytes or MSE rejects them.
function clusterAt(buf, i) {
  if (i + 5 > buf.length) return false;
  if (buf[i] !== 0x1f || buf[i + 1] !== 0x43 || buf[i + 2] !== 0xb6 || buf[i + 3] !== 0x75) return false;
  const first = buf[i + 4];
  if (!first) return false;
  let mask = 0x80;
  let len = 1;
  while (len <= 8 && !(first & mask)) {
    mask >>= 1;
    len += 1;
  }
  if (len > 8) return false;
  const next = i + 4 + len;
  if (next >= buf.length) return false;
  return buf[next] === 0xe7;
}

function readVint(buf, pos, keepMarker) {
  if (pos < 0 || pos >= buf.length) return null;
  const first = buf[pos];
  if (!first) return null;
  let mask = 0x80;
  let len = 1;
  while (len <= 8 && !(first & mask)) { mask >>= 1; len += 1; }
  if (len > 8 || pos + len > buf.length) return null;
  let value = keepMarker ? first : (first & (mask - 1));
  for (let i = 1; i < len; i += 1) value = value * 256 + buf[pos + i];
  let unknown = false;
  if (!keepMarker) {
    const max = 2 ** (7 * len) - 1;
    if (value === max) unknown = true;
  }
  return { len, value, unknown };
}

function videoTrackNumberFromHeader(header) {
  if (!header) return null;
  for (let i = 0; i < header.length - 8; i += 1) {
    if (header[i] !== 0xae) continue;
    const size = readVint(header, i + 1, false);
    if (!size || size.unknown || size.len > 4 || size.value <= 0 || size.value > header.length) continue;
    const start = i + 1 + size.len;
    const end = Math.min(header.length, start + size.value);
    let trackNumber = null;
    let trackType = null;
    let p = start;
    while (p + 2 <= end) {
      const id = readVint(header, p, true);
      if (!id || id.len > 4) break;
      const sz = readVint(header, p + id.len, false);
      if (!sz || sz.unknown) break;
      const dataStart = p + id.len + sz.len;
      const dataEnd = dataStart + sz.value;
      if (dataEnd > end) break;
      if (id.value === 0xd7) trackNumber = readVint(header, dataStart, false)?.value ?? header[dataStart];
      else if (id.value === 0x83) trackType = header[dataStart];
      p = dataEnd;
    }
    if (trackNumber !== null && trackType === 1) return trackNumber;
  }
  return null;
}

// true = cluster carries a video keyframe, false = it does not, null = bytes
// for this cluster have not fully arrived yet (retry on next chunk).
function clusterVideoKeyframe(buf, clusterStart, videoTrack) {
  if (!videoTrack) return null;
  const idSize = readVint(buf, clusterStart, true);
  if (!idSize) return null;
  const size = readVint(buf, clusterStart + idSize.len, false);
  if (!size) return null;
  const dataStart = clusterStart + idSize.len + size.len;
  const clusterEnd = size.unknown ? buf.length : dataStart + size.value;
  if (!size.unknown && clusterEnd > buf.length) return null;
  let p = dataStart;
  while (p + 2 <= clusterEnd && p + 2 <= buf.length) {
    const id = readVint(buf, p, true);
    if (!id) return null;
    const sz = readVint(buf, p + id.len, false);
    if (!sz) return null;
    const cStart = p + id.len + sz.len;
    const cEnd = cStart + sz.value;
    if (sz.unknown || cEnd > buf.length) {
      if (id.value === 0xa3 || id.value === 0xa0) return null;
      break;
    }
    if (id.value === 0xa3) {
      const track = readVint(buf, cStart, false);
      if (!track) return null;
      if (cStart + track.len + 3 > buf.length) return null;
      if (track.value === videoTrack) return Boolean(buf[cStart + track.len + 2] & 0x80);
    } else if (id.value === 0xa0) {
      let q = cStart;
      let blockTrack = null;
      let hasRef = false;
      while (q + 2 <= cEnd) {
        const cid = readVint(buf, q, true);
        if (!cid) break;
        const csz = readVint(buf, q + cid.len, false);
        if (!csz || csz.unknown) break;
        const cs = q + cid.len + csz.len;
        if (cid.value === 0xa1) blockTrack = readVint(buf, cs, false)?.value ?? null;
        else if (cid.value === 0xfb) hasRef = true;
        q = cs + csz.value;
      }
      if (blockTrack === videoTrack) return !hasRef;
    }
    p = cEnd;
  }
  return false;
}

function findCluster(buf, from = 0) {
  let i = from;
  for (;;) {
    i = buf.indexOf(WEBM_CLUSTER_ID, i);
    if (i === -1) return -1;
    if (clusterAt(buf, i)) return i;
    i += 1;
  }
}

function resetStream(room) {
  room.webm = null;
  room.started = false;
}

function looksLikeWebmHeader(buf) {
  return buf.length >= 4 && buf[0] === 0x1a && buf[1] === 0x45 && buf[2] === 0xdf && buf[3] === 0xa3;
}

// Host recorder restarts produce a brand-new WebM init segment. WS viewers must
// reset their MSE buffer before the new header arrives, and HTTP viewers are
// closed so they reconnect and receive the new replay header cleanly.
function notifyStreamRestart(room) {
  resetStream(room);
  for (const res of room.httpViewers) {
    try { res.end(); } catch { /* ignore */ }
  }
  room.httpViewers.clear();
  for (const viewer of room.viewers) sendJson(viewer.socket, { type: 'stream-restart' });
  for (const cohost of room.cohosts.values()) sendJson(cohost.socket, { type: 'stream-restart' });
}

function appendWebm(room, buffer) {
  if (!room.webm) {
    room.webm = { header: null, pre: Buffer.alloc(0), body: Buffer.alloc(0), offsets: [], scanFrom: 0, videoTrack: null };
  }
  const st = room.webm;
  if (!st.header) {
    st.pre = st.pre.length ? Buffer.concat([st.pre, buffer]) : Buffer.from(buffer);
    const pos = findCluster(st.pre, 0);
    if (pos === -1) {
      if (st.pre.length > PRE_HEADER_LIMIT) st.pre = Buffer.from(st.pre.subarray(st.pre.length - PRE_HEADER_LIMIT));
      return;
    }
    st.header = Buffer.from(st.pre.subarray(0, pos));
    st.body = Buffer.from(st.pre.subarray(pos));
    st.pre = Buffer.alloc(0);
    st.videoTrack = videoTrackNumberFromHeader(st.header);
    st.offsets = [{ offset: 0, key: null }];
    st.scanFrom = 4;
  } else {
    st.body = Buffer.concat([st.body, buffer]);
  }
  let scan = Math.max(4, st.scanFrom);
  for (;;) {
    const i = st.body.indexOf(WEBM_CLUSTER_ID, scan);
    if (i === -1) {
      scan = Math.max(4, st.body.length - 3);
      break;
    }
    if (clusterAt(st.body, i)) {
      if (!st.offsets.length || st.offsets[st.offsets.length - 1].offset !== i) {
        st.offsets.push({ offset: i, key: null });
      }
      scan = i + 4;
    } else {
      scan = i + 1;
    }
  }
  st.scanFrom = scan;
  if (st.videoTrack !== null) {
    for (const entry of st.offsets) {
      if (entry.key !== null) continue;
      const key = clusterVideoKeyframe(st.body, entry.offset, st.videoTrack);
      if (key === null) break;
      entry.key = key;
    }
  }
  if (st.offsets.length > REPLAY_CLUSTER_MAX) {
    const wanted = st.offsets.length - REPLAY_CLUSTER_LIMIT;
    let chosen = -1;
    for (let k = wanted; k < st.offsets.length; k += 1) {
      if (st.offsets[k].key === true) { chosen = k; break; }
    }
    if (chosen === -1) chosen = wanted;
    const cut = st.offsets[chosen].offset;
    if (cut > 0) {
      st.body = Buffer.from(st.body.subarray(cut));
      st.offsets = st.offsets.slice(chosen).map((o) => ({ offset: o.offset - cut, key: o.key }));
      st.scanFrom = Math.max(4, st.scanFrom - cut);
    }
  }
}

function replayFor(room) {
  const st = room.webm;
  if (!st?.header || !st.body.length) return null;
  return Buffer.concat([st.header, st.body]);
}

function scheduleHostGraceEnd(postId) {
  clearHostGrace(postId);
  const timer = setTimeout(async () => {
    hostGraceTimers.delete(postId);
    const current = rooms.get(postId);
    if (current?.host) return;
    if (httpHostActive(current, HTTP_HOST_IDLE_MS - 1000)) return;
    try {
      await query(
        `UPDATE posts SET live_ended_at = now(), live_viewers = 0
         WHERE id = $1::uuid AND type = 'live' AND live_ended_at IS NULL`,
        [postId],
      );
    } catch { /* db closing */ }
    const room = rooms.get(postId);
    if (!room) return;
    clearHttpHostTimer(postId);
    room.httpHost = null;
    broadcastJson(room, { type: 'ended' });
    closeAll(room, 1000, 'ended');
    rooms.delete(postId);
  }, HOST_RECONNECT_GRACE_MS);
  if (typeof timer.unref === 'function') timer.unref();
  hostGraceTimers.set(postId, timer);
}

function scheduleHttpHostWatch(postId) {
  clearHttpHostTimer(postId);
  const timer = setTimeout(async () => {
    httpHostTimers.delete(postId);
    const room = rooms.get(postId);
    if (!room || !room.httpHost) return;
    if (Date.now() - room.httpHost.lastChunkAt < HTTP_HOST_IDLE_MS - 1000) return;
    liveLog('http-host-idle-end', { postId, userId: room.httpHost.userId });
    room.httpHost = null;
    try {
      await query(
        `UPDATE posts SET live_ended_at = now(), live_viewers = 0
         WHERE id = $1::uuid AND type = 'live' AND live_ended_at IS NULL`,
        [postId],
      );
    } catch { /* db closing */ }
    const current = rooms.get(postId);
    if (!current) return;
    broadcastJson(current, { type: 'ended' });
    closeAll(current, 1000, 'ended');
    rooms.delete(postId);
  }, HTTP_HOST_IDLE_MS);
  if (typeof timer.unref === 'function') timer.unref();
  httpHostTimers.set(postId, timer);
}

function roomFor(postId) {
  let room = rooms.get(postId);
  if (!room) {
    room = {
      host: null,
      viewers: new Set(),
      httpViewers: new Set(),
      httpHost: null,
      cohosts: new Map(),
      webm: null,
      started: false,
    };
    rooms.set(postId, room);
  }
  return room;
}

function sendJson(ws, payload) {
  if (ws && ws.readyState === 1) {
    try { ws.send(JSON.stringify(payload)); } catch { /* socket closed */ }
  }
}

function broadcastJson(room, payload) {
  sendJson(room.host?.ws, payload);
  for (const viewer of room.viewers) sendJson(viewer.socket, payload);
  for (const cohost of room.cohosts.values()) sendJson(cohost.socket, payload);
}

function broadcastViewers(room) {
  const viewers = totalViewers(room);
  for (const viewer of room.viewers) sendJson(viewer.socket, { type: 'viewers', viewers });
  sendJson(room.host?.ws, { type: 'stats', viewers });
}

function closeAll(room, code, reason) {
  try { room.host?.ws.close(code, reason); } catch { /* ignore */ }
  for (const viewer of room.viewers) {
    try { viewer.socket.close(code, reason); } catch { /* ignore */ }
  }
  for (const cohost of room.cohosts.values()) {
    try { cohost.socket.close(code, reason); } catch { /* ignore */ }
  }
  for (const res of room.httpViewers) {
    try { res.end(); } catch { /* ignore */ }
  }
  room.httpViewers.clear();
}

function applyHostChunk(room, buffer) {
  if (room.webm?.header && looksLikeWebmHeader(buffer)) {
    liveLog('stream-header-auto-restart', { viewers: room.viewers.size, http: room.httpViewers.size });
    notifyStreamRestart(room);
  }
  appendWebm(room, buffer);
  for (const viewer of room.viewers) {
    if (viewer.socket.readyState === 1) {
      try { viewer.socket.send(buffer); } catch { /* ignore */ }
    }
  }
  for (const res of room.httpViewers) {
    try { res.write(buffer); } catch { /* ignore */ }
  }
  if (!room.started) {
    room.started = true;
    for (const viewer of room.viewers) sendJson(viewer.socket, { type: 'live' });
  }
}

export function ingestHostHttpChunk(postId, buffer, opts = {}) {
  if (!buffer?.length) return;
  const room = roomFor(postId);
  if (opts.restart) {
    notifyStreamRestart(room);
  }
  clearHostGrace(postId);
  room.httpHost = {
    userId: opts.userId || room.httpHost?.userId || null,
    lastChunkAt: Date.now(),
  };
  room.chunkCount = (room.chunkCount || 0) + 1;
  if (room.chunkCount === 1 || room.chunkCount % 100 === 0) {
    liveLog('http-host-chunk', {
      postId, count: room.chunkCount, size: buffer.length, viewers: totalViewers(room), restart: Boolean(opts.restart),
    });
  }
  applyHostChunk(room, buffer);
  scheduleHttpHostWatch(postId);
}

export function attachHttpViewer(postId, res, opts = {}) {
  const room = roomFor(postId);
  const userId = opts.userId || null;
  try { res.socket?.setNoDelay?.(true); } catch { /* ignore */ }
  room.httpViewers.add(res);
  liveLog('http-viewer-join', {
    postId, userId, http: room.httpViewers.size, ws: room.viewers.size, streaming: Boolean(room.webm?.header),
  });
  try {
    const replay = replayFor(room);
    if (replay) res.write(replay);
  } catch { /* ignore */ }
  query('UPDATE posts SET views = views + 1, live_viewers = $2 WHERE id = $1::uuid', [postId, totalViewers(room)]).catch(() => {});
  broadcastViewers(room);
  return () => {
    if (!room.httpViewers.has(res)) return;
    room.httpViewers.delete(res);
    liveLog('http-viewer-leave', {
      postId, userId, http: room.httpViewers.size, ws: room.viewers.size,
    });
    query('UPDATE posts SET live_viewers = $2 WHERE id = $1::uuid', [postId, totalViewers(room)]).catch(() => {});
    broadcastViewers(room);
    if (!room.host && !room.httpHost && room.viewers.size === 0 && room.httpViewers.size === 0 && room.cohosts.size === 0) {
      clearHttpHostTimer(postId);
      rooms.delete(postId);
    }
  };
}

export function broadcastLike(postId, likes) {
  const room = rooms.get(postId);
  if (room) broadcastJson(room, { type: 'like', likes: Number(likes) || 0 });
}

export function broadcastRoomEvent(postId, payload) {
  const room = rooms.get(postId);
  if (room) broadcastJson(room, payload);
}

export function kickCohost(postId, userId, reason = 'removed') {
  const room = rooms.get(postId);
  const cohost = room?.cohosts.get(userId);
  if (!cohost) return;
  try { cohost.socket.close(4001, reason); } catch { /* ignore */ }
}

export function isLiveStreaming(postId) {
  const room = rooms.get(postId);
  return Boolean(room && (room.host || httpHostActive(room, HTTP_HOST_IDLE_MS)));
}

export function endLiveRoom(postId) {
  clearHostGrace(postId);
  clearHttpHostTimer(postId);
  const room = rooms.get(postId);
  if (!room) return;
  room.httpHost = null;
  broadcastJson(room, { type: 'ended' });
  closeAll(room, 1000, 'ended');
  rooms.delete(postId);
}

export function broadcastAdminAlert(alert) {
  for (const ws of adminSockets) sendJson(ws, { type: 'alert', alert });
}

export function closeLiveRelay() {
  shuttingDown = true;
  for (const timer of hostGraceTimers.values()) clearTimeout(timer);
  hostGraceTimers.clear();
  for (const timer of httpHostTimers.values()) clearTimeout(timer);
  httpHostTimers.clear();
  for (const postId of [...rooms.keys()]) {
    const room = rooms.get(postId);
    sendJson(room.host?.ws, { type: 'ended' });
    closeAll(room, 1001, 'server-shutdown');
    rooms.delete(postId);
  }
  for (const ws of adminSockets) {
    try { ws.close(1001, 'server-shutdown'); } catch { /* ignore */ }
  }
  adminSockets.clear();
  try { wssRef?.close(); } catch { /* ignore */ }
  wssRef = null;
}

function parseCookies(header = '') {
  const out = {};
  for (const part of String(header).split(';')) {
    const index = part.indexOf('=');
    if (index < 0) continue;
    const key = part.slice(0, index).trim();
    if (key) out[key] = decodeURIComponent(part.slice(index + 1).trim());
  }
  return out;
}

function reject(socket, status, message, ctx = null) {
  if (ctx) liveLog('upgrade-reject', { ...ctx, status, message });
  try {
    socket.write(`HTTP/1.1 ${status} ${message}\r\nConnection: close\r\n\r\n`);
  } catch { /* ignore */ }
  socket.destroy();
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

export function setupLiveRelay(server) {
  if (wssRef) return wssRef;
  const wss = new WebSocketServer({ noServer: true, perMessageDeflate: false, maxPayload: 1024 * 1024 });
  wssRef = wss;

  server.on('upgrade', async (req, socket, head) => {
    try {
      const url = new URL(req.url, 'http://localhost');
      const adminChannel = url.pathname === '/ws/admin';
      const chatChannel = url.pathname === '/ws/chat';
      const ctx = {
        path: url.pathname,
        post: url.searchParams.get('post') || '',
        role: url.searchParams.get('role') || '',
        ip: req.headers['cf-connecting-ip'] || req.headers['x-forwarded-for'] || req.socket.remoteAddress || '',
        ua: String(req.headers['user-agent'] || '').slice(0, 120),
      };
      if (adminChannel || url.pathname === '/ws/live') liveLog('upgrade-open', ctx);
      if (!adminChannel && !chatChannel && url.pathname !== '/ws/live') {
        reject(socket, 404, 'Not Found', ctx);
        return;
      }
      const cookieToken = parseCookies(req.headers.cookie)[config.cookieName];
      const ticket = String(url.searchParams.get('ticket') || '');
      const token = cookieToken || ticket;
      let payload;
      try {
        payload = jwt.verify(token || '', config.jwtSecret);
      } catch {
        reject(socket, 401, 'Unauthorized', ctx);
        return;
      }
      // A query-string token is only accepted when it is a short-lived ws ticket.
      if (!cookieToken && payload.ws !== 1) {
        reject(socket, 401, 'Unauthorized', ctx);
        return;
      }
      const { rows: userRows } = await query(
        `SELECT id, username, display_name, avatar_url, avatar_color, role, dual_otp_verified, status, token_version
         FROM users WHERE id = $1`,
        [payload.sub],
      );
      const user = userRows[0];
      if (!user || user.status !== 'active' || !user.dual_otp_verified) {
        reject(socket, 403, 'Forbidden', ctx);
        return;
      }
      if (Number(payload.tv || 0) !== Number(user.token_version || 0)) {
        reject(socket, 401, 'Unauthorized', ctx);
        return;
      }
      if (chatChannel) {
        wss.handleUpgrade(req, socket, head, (ws) => {
          wss.emit('connection', ws, { chat: true, user });
        });
        return;
      }
      if (adminChannel) {
        if (!isOfficialAdmin(user)) {
          reject(socket, 403, 'Forbidden', ctx);
          return;
        }
        liveLog('upgrade-ok', { ...ctx, userId: user.id });
        wss.handleUpgrade(req, socket, head, (ws) => {
          wss.emit('connection', ws, { admin: true, user });
        });
        return;
      }
      const postId = String(url.searchParams.get('post') || '');
      if (!/^[0-9a-f-]{36}$/i.test(postId)) {
        reject(socket, 404, 'Not Found', ctx);
        return;
      }
      const { rows: postRows } = await query(
        "SELECT id, user_id, type, status, live_ended_at FROM posts WHERE id = $1::uuid",
        [postId],
      );
      const post = postRows[0];
      if (!post || post.type !== 'live') {
        reject(socket, 404, 'Not Found', ctx);
        return;
      }
      if (post.status !== 'published' || post.live_ended_at) {
        reject(socket, 410, 'Gone', ctx);
        return;
      }
      const roleParam = url.searchParams.get('role');
      const role = roleParam === 'host' || roleParam === 'cohost' ? roleParam : 'viewer';
      if (role === 'host' && post.user_id !== user.id) {
        reject(socket, 403, 'Forbidden', ctx);
        return;
      }
      if (role === 'cohost') {
        const { rows: cohostRows } = await query(
          'SELECT 1 FROM live_cohosts WHERE post_id = $1::uuid AND user_id = $2::uuid',
          [postId, user.id],
        );
        if (!cohostRows[0]) {
          reject(socket, 403, 'Forbidden', ctx);
          return;
        }
      }
      liveLog('upgrade-ok', { ...ctx, role, userId: user.id, username: user.username });
      wss.handleUpgrade(req, socket, head, (ws) => {
        wss.emit('connection', ws, { postId, user, role });
      });
    } catch (err) {
      liveLog('upgrade-error', { message: String(err?.message || err).slice(0, 200) });
      reject(socket, 500, 'Server Error');
    }
  });

  wss.on('connection', (ws, ctx) => {
    try { ws._socket?.setNoDelay?.(true); } catch { /* ignore */ }
    if (ctx.chat) {
      attachChatSocket(ws, ctx.user);
      return;
    }
    if (ctx.admin) {
      adminSockets.add(ws);
      ws.on('error', () => {});
      ws.on('message', (data, isBinary) => {
        if (isBinary) return;
        try {
          const msg = JSON.parse(data.toString());
          if (msg.type === 'ping') sendJson(ws, { type: 'pong' });
        } catch { /* ignore */ }
      });
      ws.on('close', () => adminSockets.delete(ws));
      sendJson(ws, { type: 'ready' });
      return;
    }
    const { postId, user, role } = ctx;
    liveLog('ws-connected', { postId, role, userId: user.id, username: user.username });
    const room = roomFor(postId);
    ws.on('error', (err) => {
      liveLog('ws-error', { postId, role, userId: user.id, message: String(err?.message || err).slice(0, 160) });
    });

    if (role === 'host') {
      const httpActive = httpHostActive(room, HTTP_HOST_IDLE_MS - 1000);
      clearHostGrace(postId);
      if (!httpActive) {
        clearHttpHostTimer(postId);
        room.httpHost = null;
      }
      if (room.host && room.host.ws !== ws) {
        try { room.host.ws.close(4000, 'replaced'); } catch { /* ignore */ }
      }
      room.host = { ws, userId: user.id };
      if (!httpActive) {
        if (room.webm?.header) notifyStreamRestart(room);
        else resetStream(room);
      }
      sendJson(ws, {
        type: 'host-connected',
        viewers: totalViewers(room),
        viewerIds: [...room.viewers].map((v) => v.id),
        cohosts: [...room.cohosts.values()].map((c) => ({ cohostId: c.userId, user: c.user })),
      });
      if (!httpActive) {
        for (const viewer of room.viewers) sendJson(viewer.socket, { type: 'live' });
      }
      for (const cohost of room.cohosts.values()) sendJson(cohost.socket, { type: 'host-online' });

      ws.on('message', (data, isBinary) => {
        if (!isBinary) {
          try {
            const msg = JSON.parse(data.toString());
            liveLog('host-json', { postId, type: msg.type, to: msg.to || null });
            if (msg.type === 'ping') sendJson(ws, { type: 'pong' });
            if (msg.type === 'stream-restart') {
              notifyStreamRestart(room);
            }
            // WebRTC signaling: host -> viewer / cohost (offer / answer / ICE)
            if (msg.type === 'signal' && msg.to) {
              const to = String(msg.to);
              if (to.startsWith('cohost:')) {
                const cohost = room.cohosts.get(to.slice(7));
                if (cohost) sendJson(cohost.socket, { type: 'signal', from: 'host', data: msg.data });
              } else {
                for (const viewer of room.viewers) {
                  if (viewer.id === to) sendJson(viewer.socket, { type: 'signal', from: 'host', data: msg.data });
                }
              }
            }
          } catch { /* ignore */ }
          return;
        }
        const buffer = Buffer.isBuffer(data) ? data : Buffer.from(data);
        if (!buffer.length) return;
        if (room.httpHost) {
          room.httpHost = null;
          clearHttpHostTimer(postId);
        }
        room.chunkCount = (room.chunkCount || 0) + 1;
        if (room.chunkCount === 1 || room.chunkCount % 100 === 0) {
          liveLog('host-chunk', { postId, count: room.chunkCount, size: buffer.length, viewers: totalViewers(room) });
        }
        applyHostChunk(room, buffer);
      });

      ws.on('close', (code, reason) => {
        if (room.host?.ws !== ws) return;
        const httpActive = httpHostActive(room, HTTP_HOST_IDLE_MS - 1000);
        liveLog('host-close', {
          postId, userId: user.id, code, reason: reason?.toString?.().slice(0, 80) || '', chunks: room.chunkCount || 0, httpActive,
        });
        room.host = null;
        if (httpActive) {
          scheduleHttpHostWatch(postId);
          return;
        }
        room.chunkCount = 0;
        resetStream(room);
        for (const viewer of room.viewers) sendJson(viewer.socket, { type: 'host-offline' });
        for (const cohost of room.cohosts.values()) sendJson(cohost.socket, { type: 'host-offline' });
        if (!shuttingDown) scheduleHostGraceEnd(postId);
        if (!room.viewers.size && !room.httpViewers.size && !room.cohosts.size) rooms.delete(postId);
      });
      return;
    }

    if (role === 'cohost') {
      const userId = user.id;
      const summary = publicUser(user);
      const existing = room.cohosts.get(userId);
      if (existing && existing.socket !== ws) {
        try { existing.socket.close(4000, 'replaced'); } catch { /* ignore */ }
      }
      const cohost = { userId, socket: ws, user: summary };
      room.cohosts.set(userId, cohost);
      sendJson(ws, { type: 'cohost-ready', hostOnline: Boolean(room.host || httpHostActive(room, HTTP_HOST_IDLE_MS)), viewers: totalViewers(room) });
      sendJson(room.host?.ws, { type: 'cohost-joined', cohostId: userId, user: summary });
      for (const viewer of room.viewers) sendJson(viewer.socket, { type: 'cohost-joined', cohostId: userId });

      ws.on('message', (data, isBinary) => {
        if (isBinary) return;
        try {
          const msg = JSON.parse(data.toString());
          if (msg.type === 'ping') sendJson(ws, { type: 'pong' });
          // WebRTC signaling: cohost -> host (offer / answer / ICE)
          if (msg.type === 'signal' && room.host?.ws) {
            sendJson(room.host.ws, { type: 'signal', from: `cohost:${userId}`, data: msg.data });
          }
        } catch { /* ignore */ }
      });

      ws.on('close', () => {
        if (room.cohosts.get(userId)?.socket !== ws) return;
        room.cohosts.delete(userId);
        sendJson(room.host?.ws, { type: 'cohost-left', cohostId: userId });
        for (const viewer of room.viewers) sendJson(viewer.socket, { type: 'cohost-left', cohostId: userId });
        if (!room.host && !room.httpHost && room.viewers.size === 0 && room.httpViewers.size === 0 && room.cohosts.size === 0) rooms.delete(postId);
      });
      return;
    }

    const viewer = { id: crypto.randomUUID(), socket: ws, userId: user.id };
    room.viewers.add(viewer);
    const hostOnline = Boolean(room.host || httpHostActive(room, HTTP_HOST_IDLE_MS));
    liveLog('viewer-join', { postId, viewerId: viewer.id, users: totalViewers(room), live: hostOnline, streaming: Boolean(room.webm?.header) });
    sendJson(ws, { type: 'joined', viewers: totalViewers(room), live: hostOnline, viewerId: viewer.id });
    sendJson(room.host?.ws, { type: 'viewer-joined', viewerId: viewer.id, viewers: totalViewers(room) });
    const replay = replayFor(room);
    if (replay) {
      try { ws.send(replay); } catch { /* ignore */ }
      sendJson(ws, { type: 'live' });
    }
    query('UPDATE posts SET views = views + 1, live_viewers = $2 WHERE id = $1::uuid', [postId, totalViewers(room)]).catch(() => {});
    broadcastViewers(room);

    ws.on('message', (data, isBinary) => {
      if (isBinary) return;
      try {
        const msg = JSON.parse(data.toString());
        // WebRTC signaling: viewer -> host (answer / ICE)
        if (msg.type === 'signal' && room.host?.ws) {
          sendJson(room.host.ws, { type: 'signal', from: viewer.id, data: msg.data });
        }
      } catch { /* ignore */ }
    });

    ws.on('close', () => {
      room.viewers.delete(viewer);
      liveLog('viewer-leave', { postId, viewerId: viewer.id, users: totalViewers(room) });
      query('UPDATE posts SET live_viewers = $2 WHERE id = $1::uuid', [postId, totalViewers(room)]).catch(() => {});
      sendJson(room.host?.ws, { type: 'viewer-left', viewerId: viewer.id, viewers: totalViewers(room) });
      broadcastViewers(room);
      if (!room.host && !room.httpHost && room.viewers.size === 0 && room.httpViewers.size === 0 && room.cohosts.size === 0) rooms.delete(postId);
    });
  });

  return wss;
}
