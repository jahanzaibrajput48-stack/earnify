import { startLiveGuard } from './liveGuard.js';
import { openCameraStream } from './liveCapture.js';
import { buildWsUrl } from './api.js';

export const liveSession = {
  active: false,
  postId: null,
  hostAspect: null,
  ws: null,
  recorder: null,
  stream: null,
  teardown: null,
  guardStop: null,
  cohostStreams: new Map(),
};

const cohostListeners = new Set();
const raceListeners = new Set();

function cohostSnapshot() {
  return [...liveSession.cohostStreams.entries()].map(([userId, entry]) => ({
    userId,
    user: entry.user,
    stream: entry.stream,
  }));
}

function emitCohosts() {
  const snapshot = cohostSnapshot();
  for (const fn of cohostListeners) {
    try { fn(snapshot); } catch { /* listener error */ }
  }
}

export function subscribeCohostStreams(fn) {
  cohostListeners.add(fn);
  try { fn(cohostSnapshot()); } catch { /* ignore */ }
  return () => cohostListeners.delete(fn);
}

function emitRace(race) {
  for (const fn of raceListeners) {
    try { fn(race); } catch { /* listener error */ }
  }
}

export function subscribeRaceEvents(fn) {
  raceListeners.add(fn);
  return () => raceListeners.delete(fn);
}

// WebRTC ICE: STUN discovers the public address; TURN relays media when both
// sides sit behind strict NATs (mobile data <-> home WiFi).
const ICE_SERVERS = [
  { urls: ['stun:stun.l.google.com:19302', 'stun:stun1.l.google.com:19302', 'stun:stun.cloudflare.com:3478'] },
  { urls: 'turn:openrelay.metered.ca:80', username: 'openrelayproject', credential: 'openrelayproject' },
  { urls: 'turn:openrelay.metered.ca:3478?transport=udp', username: 'openrelayproject', credential: 'openrelayproject' },
  { urls: 'turn:openrelay.metered.ca:443', username: 'openrelayproject', credential: 'openrelayproject' },
  { urls: 'turn:openrelay.metered.ca:443?transport=tcp', username: 'openrelayproject', credential: 'openrelayproject' },
  { urls: 'turns:openrelay.metered.ca:443?transport=tcp', username: 'openrelayproject', credential: 'openrelayproject' },
];

// Call-style transport: bundle everything on one ICE transport and pre-gather
// candidates so the host->viewer handshake finishes in a few hundred ms.
const RTC_CONFIG = {
  iceServers: ICE_SERVERS,
  iceCandidatePoolSize: 2,
  bundlePolicy: 'max-bundle',
  rtcpMuxPolicy: 'require',
};

function tuneLowLatency(pc, videoEl) {
  try {
    for (const receiver of pc.getReceivers()) {
      try { receiver.jitterBufferTarget = 0; } catch { /* unsupported */ }
      try { receiver.playoutDelayHint = 0; } catch { /* unsupported */ }
    }
  } catch { /* ignore */ }
  try { if (videoEl) videoEl.playoutDelayHint = 0; } catch { /* ignore */ }
}

function relayUrl(postId, role) {
  return buildWsUrl(`/ws/live?post=${encodeURIComponent(postId)}&role=${encodeURIComponent(role)}`);
}

export function reportHostDiag(postId, stage, detail = {}) {
  if (!postId) return;
  try {
    let payloadDetail;
    try { payloadDetail = JSON.parse(JSON.stringify(detail)); } catch { payloadDetail = null; }
    fetch(`/api/live/${postId}/client-error`, {
      method: 'POST',
      credentials: 'include',
      keepalive: true,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        stage: String(stage).slice(0, 80),
        message: String(detail?.message || '').slice(0, 400),
        detail: {
          ...(payloadDetail && typeof payloadDetail === 'object' ? payloadDetail : {}),
          online: typeof navigator !== 'undefined' ? navigator.onLine : null,
          vis: typeof document !== 'undefined' ? document.visibilityState : null,
          ua: typeof navigator !== 'undefined' ? String(navigator.userAgent || '').slice(0, 160) : '',
        },
      }),
    }).catch(() => {});
  } catch { /* diagnostics must never break live */ }
}

export function pickWebmMime() {
  if (!window.MediaRecorder?.isTypeSupported) return '';
  return ['video/webm;codecs=vp8,opus', 'video/webm;codecs=vp9,opus', 'video/webm']
    .find((type) => window.MediaRecorder.isTypeSupported(type)) || '';
}

function looksLikeWebmHeader(chunk) {
  return Boolean(chunk && chunk.length >= 4 && chunk[0] === 0x1a && chunk[1] === 0x45 && chunk[2] === 0xdf && chunk[3] === 0xa3);
}

function trackFacing(track, fallback = 'user') {
  const settings = track?.getSettings?.() || {};
  if (settings.facingMode === 'user' || settings.facingMode === 'environment') return settings.facingMode;
  const label = (track?.label || '').toLowerCase();
  if (/front|facetime|user/.test(label)) return 'user';
  if (/back|rear|environment/.test(label)) return 'environment';
  return fallback;
}

export function pickInitialTierIndex() {
  const conn = typeof navigator !== 'undefined'
    ? (navigator.connection || navigator.mozConnection || navigator.webkitConnection)
    : null;
  if (conn?.saveData) return 5;
  const et = String(conn?.effectiveType || '').toLowerCase();
  const down = Number(conn?.downlink || 0);
  if (et === 'slow-2g' || et === '2g') return 6;
  if (et === '3g' || (down > 0 && down < 1.5)) return 4;
  if (et === '4g' || down >= 5) return 0;
  return 2;
}

export function initialCaptureShortSide() {
  return [1080, 720, 720, 480, 480, 360, 240, 180][pickInitialTierIndex()];
}

export function tierLabelForIndex(index) {
  const short = [1080, 720, 720, 480, 480, 360, 240, 180][Math.max(0, Math.min(7, Number(index) || 0))];
  return `${short}p`;
}

export function startHostBroadcast(postId, stream) {
  if (!window.MediaRecorder) {
    throw new Error('Live broadcast is not supported in this browser — try Chrome or Edge, or use Studio upload.');
  }
  const mime = pickWebmMime();
  if (!mime) {
    throw new Error('Live streaming is not supported in this browser (Safari) — go live from Chrome/Edge, or use Studio upload.');
  }
  stopHostBroadcast();
  liveSession.guardStop = startLiveGuard(postId, stream, 'host');

  let closedByUser = false;
  let ws = null;
  let reconnectTimer = null;
  let wsOpenTimer = null;
  let wsEverOpened = false;
  let httpMode = false;
  let httpBusy = false;
  let httpAbort = null;
  let httpRestartNext = false;
  let httpFailures = 0;
  let httpDiagFirst = true;
  const httpQueue = [];
  const MAX_HTTP_QUEUE = 16;
  const MAX_HTTP_BATCH = 2;
  // Mobile uploads through the tunnel can be slower than the video bitrate; when
  // the queue cannot drain we step down a tier instead of restarting every minute.
  // Bottom tiers fit even a slow mobile uplink so playback keeps moving.
  // Each tier maps to a real canvas capture resolution (short side in px).
  const BITRATE_TIERS = [
    { short: 1080, video: 2800000, audio: 64000 },
    { short: 720, video: 1500000, audio: 48000 },
    { short: 720, video: 850000, audio: 48000 },
    { short: 480, video: 480000, audio: 32000 },
    { short: 480, video: 280000, audio: 24000 },
    { short: 360, video: 160000, audio: 20000 },
    { short: 240, video: 90000, audio: 16000 },
    { short: 180, video: 48000, audio: 12000 },
  ];
  const HTTP_START_TIER = 3;
  const initialTier = pickInitialTierIndex();
  const nowMs = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());
  let bitrateTier = initialTier;
  let manualTier = null;
  let appliedShort = 0;
  let recorderRestartSeq = 0;
  let wsSlowStreak = 0;
  let wsHealthyStreak = 0;
  let wsUpCooldownUntil = 0;
  const tierNeededKB = (tier) => ((tier.video + tier.audio) / 8000) * 1.15;
  const pickTierForRate = (rateKBps, fromTier) => {
    let next = Math.min(BITRATE_TIERS.length - 1, fromTier);
    while (next < BITRATE_TIERS.length - 1 && tierNeededKB(BITRATE_TIERS[next]) > rateKBps * 0.9) {
      next += 1;
    }
    return next;
  };
  const hostStats = {
    mode: 'ws',
    tier: initialTier,
    tierLabel: tierLabelForIndex(initialTier),
    shortSide: BITRATE_TIERS[initialTier].short,
    auto: true,
    initialTier,
    uploadKBps: 0,
    neededKBps: tierNeededKB(BITRATE_TIERS[initialTier]),
    wsBufferedKB: 0,
    queue: 0,
    queueMax: MAX_HTTP_QUEUE,
    wsState: 'connecting',
    chunksSent: 0,
    bytesSent: 0,
    restarts: 0,
    overflow: 0,
    lastChunkAt: 0,
    startedAt: Date.now(),
    manualTier: null,
  };
  let httpSession = 0;
  let httpSwitching = false;
  let httpWarmup = true;
  let httpSlowStreak = 0;
  let httpFastStreak = 0;
  const peers = new Map();
  const iceQueues = new Map();
  const cohostInfos = new Map();
  const cohostIn = new Map();
  const pendingFrames = [];
  const canRtc = typeof RTCPeerConnection !== 'undefined';
  liveSession.cohostStreams = new Map();
  let hostMicOn = typeof liveSession.hostMicGet === 'function' ? Boolean(liveSession.hostMicGet()) : true;
  let hostFacing = trackFacing(stream.getVideoTracks()[0], 'user');
  let cameraBusy = false;

  let wakeLock = null;
  const keepAwake = async () => {
    if (closedByUser || !navigator.wakeLock) return;
    try {
      wakeLock = await navigator.wakeLock.request('screen');
      wakeLock.addEventListener?.('release', () => { wakeLock = null; });
    } catch { wakeLock = null; }
  };
  const onVisibility = () => {
    if (!closedByUser && document.visibilityState === 'visible' && !wakeLock) keepAwake();
  };
  document.addEventListener('visibilitychange', onVisibility);
  keepAwake();

  const sendSignal = (to, data) => {
    if (ws && ws.readyState === 1) {
      try { ws.send(JSON.stringify({ type: 'signal', to, data })); } catch { /* ignore */ }
    }
  };

  const streamMeta = () => {
    const list = [{ id: stream.id, role: 'host' }];
    for (const [uid, entry] of liveSession.cohostStreams.entries()) {
      if (entry.stream) list.push({ id: entry.stream.id, role: 'cohost', userId: uid });
    }
    return list;
  };

  const closePeer = (peerId) => {
    const entry = peers.get(peerId);
    iceQueues.delete(peerId);
    if (!entry) return;
    peers.delete(peerId);
    try {
      entry.pc.onicecandidate = null;
      entry.pc.onconnectionstatechange = null;
      entry.pc.ontrack = null;
      entry.pc.close();
    } catch { /* ignore */ }
  };

  const addTracks = (entry, mediaStream) => {
    for (const track of mediaStream.getTracks()) {
      if (entry.addedTracks.has(track)) continue;
      try {
        entry.pc.addTrack(track, mediaStream);
        entry.addedTracks.add(track);
      } catch { /* ignore */ }
    }
  };

  const renegotiatePeer = async (peerId) => {
    const entry = peers.get(peerId);
    if (!entry || closedByUser || entry.isCohost) return;
    const { pc } = entry;
    if (!pc || pc.connectionState === 'closed') return;
    if (pc.signalingState !== 'stable' || !pc.remoteDescription) {
      entry.retryTimer = window.setTimeout(() => {
        entry.retryTimer = null;
        renegotiatePeer(peerId);
      }, 400);
      return;
    }
    try {
      const offer = await pc.createOffer();
      await pc.setLocalDescription(offer);
      sendSignal(peerId, {
        kind: 'offer',
        pc: 'host-out',
        renegotiate: true,
        sdp: pc.localDescription.sdp,
        streams: streamMeta(),
      });
    } catch { /* retry on next track */ }
  };

  const scheduleRenegotiate = (peerId) => {
    const entry = peers.get(peerId);
    if (!entry || entry.isCohost || entry.renegTimer) return;
    entry.renegTimer = window.setTimeout(() => {
      entry.renegTimer = null;
      renegotiatePeer(peerId);
    }, 150);
  };

  const offerTo = async (peerId, force = false) => {
    if (!canRtc || !peerId) return;
    if (peers.has(peerId)) {
      if (!force) return;
      closePeer(peerId);
    }
    const pc = new RTCPeerConnection(RTC_CONFIG);
    const entry = {
      pc,
      addedTracks: new Set(),
      isCohost: peerId.startsWith('cohost:'),
      renegTimer: null,
      retryTimer: null,
    };
    peers.set(peerId, entry);
    addTracks(entry, stream);
    if (!entry.isCohost) {
      for (const co of liveSession.cohostStreams.values()) {
        if (co.stream) addTracks(entry, co.stream);
      }
    }
    pc.onicecandidate = (event) => {
      if (event.candidate) sendSignal(peerId, { kind: 'ice', pc: 'host-out', candidate: event.candidate });
    };
    pc.onconnectionstatechange = () => {
      if (pc.connectionState === 'failed' || pc.connectionState === 'closed') closePeer(peerId);
    };
    try {
      const offer = await pc.createOffer();
      await pc.setLocalDescription(offer);
      sendSignal(peerId, {
        kind: 'offer',
        pc: 'host-out',
        renegotiate: false,
        sdp: pc.localDescription.sdp,
        streams: streamMeta(),
      });
    } catch {
      closePeer(peerId);
    }
  };

  const resetViewerPeers = () => {
    for (const peerId of [...peers.keys()]) {
      if (peerId.startsWith('cohost:')) continue;
      if (peers.get(peerId)?.retryTimer) window.clearTimeout(peers.get(peerId).retryTimer);
      closePeer(peerId);
      offerTo(peerId);
    }
  };

  const closeCohostIn = (userId) => {
    const entry = cohostIn.get(userId);
    if (!entry) return;
    cohostIn.delete(userId);
    try {
      entry.pc.onicecandidate = null;
      entry.pc.ontrack = null;
      entry.pc.onconnectionstatechange = null;
      entry.pc.close();
    } catch { /* ignore */ }
  };

  const removeCohostStream = (userId) => {
    if (!liveSession.cohostStreams.delete(userId)) return;
    emitCohosts();
    resetViewerPeers();
  };

  const acceptCohostOffer = async (userId, sdp) => {
    if (!canRtc || !userId) return;
    closeCohostIn(userId);
    const pc = new RTCPeerConnection(RTC_CONFIG);
    const entry = { pc, iceQueue: [], stream: null };
    cohostIn.set(userId, entry);
    pc.onicecandidate = (event) => {
      if (event.candidate) sendSignal(`cohost:${userId}`, { kind: 'ice', pc: 'cohost-out', candidate: event.candidate });
    };
    pc.ontrack = (event) => {
      if (cohostIn.get(userId) !== entry) return;
      const remote = (event.streams && event.streams[0]) || new MediaStream([event.track]);
      entry.stream = remote;
      const user = cohostInfos.get(userId) || { id: userId, username: 'cohost', displayName: 'Co-host' };
      liveSession.cohostStreams.set(userId, { user, stream: remote });
      emitCohosts();
      for (const [peerId, peer] of [...peers.entries()]) {
        if (peer.isCohost) continue;
        if (!peers.has(peerId)) continue;
        if (peer.addedTracks.has(event.track)) continue;
        try {
          peer.pc.addTrack(event.track, remote);
          peer.addedTracks.add(event.track);
          scheduleRenegotiate(peerId);
        } catch { /* ignore */ }
      }
    };
    pc.onconnectionstatechange = () => {
      if (cohostIn.get(userId) !== entry) return;
      if (pc.connectionState === 'failed') {
        closeCohostIn(userId);
        removeCohostStream(userId);
      }
    };
    try {
      await pc.setRemoteDescription({ type: 'offer', sdp });
      for (const candidate of entry.iceQueue.splice(0)) pc.addIceCandidate(candidate).catch(() => {});
      const answer = await pc.createAnswer();
      await pc.setLocalDescription(answer);
      sendSignal(`cohost:${userId}`, { kind: 'answer', pc: 'cohost-out', sdp: pc.localDescription.sdp });
    } catch {
      closeCohostIn(userId);
    }
  };

  const applyOutgoingSignal = (peerId, data) => {
    const entry = peers.get(peerId);
    if (!entry) return;
    if (data.kind === 'answer') {
      entry.pc.setRemoteDescription({ type: 'answer', sdp: data.sdp }).then(() => {
        const queued = iceQueues.get(peerId) || [];
        iceQueues.delete(peerId);
        for (const candidate of queued.splice(0)) entry.pc.addIceCandidate(candidate).catch(() => {});
      }).catch(() => {});
    } else if (data.kind === 'ice' && data.candidate) {
      if (entry.pc.remoteDescription) entry.pc.addIceCandidate(data.candidate).catch(() => {});
      else {
        const queued = iceQueues.get(peerId) || [];
        queued.push(data.candidate);
        iceQueues.set(peerId, queued);
      }
    }
  };

  const handleMessage = (event) => {
    if (typeof event.data !== 'string') return;
    let msg;
    try { msg = JSON.parse(event.data); } catch { return; }
    if (msg.type === 'host-connected') {
      // Signaling rides the WS even when media uploads over HTTP, so P2P offers
      // stay available in both modes — viewers get the call-like WebRTC path.
      if (ws && ws.readyState === 1) {
        // Fresh signaling socket: re-offer everyone (stale peers from the old
        // socket never received their answer) so P2P reconnects quickly.
        for (const id of msg.viewerIds || []) offerTo(id, true);
      }
      for (const cohost of msg.cohosts || []) {
        cohostInfos.set(cohost.cohostId, cohost.user);
        offerTo(`cohost:${cohost.cohostId}`);
      }
      emitCohosts();
    } else if (msg.type === 'viewer-joined') {
      offerTo(msg.viewerId);
    } else if (msg.type === 'viewer-left') {
      closePeer(msg.viewerId);
    } else if (msg.type === 'cohost-joined') {
      cohostInfos.set(msg.cohostId, msg.user);
      offerTo(`cohost:${msg.cohostId}`);
    } else if (msg.type === 'cohost-left') {
      closePeer(`cohost:${msg.cohostId}`);
      closeCohostIn(msg.cohostId);
      cohostInfos.delete(msg.cohostId);
      removeCohostStream(msg.cohostId);
    } else if (msg.type === 'race') {
      emitRace(msg.race);
    } else if (msg.type === 'like') {
      try { liveSession.onLike?.(Number(msg.likes) || 0); } catch { /* ignore */ }
    } else if (msg.type === 'ended') {
      closedByUser = true;
    } else if (msg.type === 'signal' && msg.from) {
      const from = String(msg.from);
      const data = msg.data || {};
      if (from.startsWith('cohost:')) {
        const userId = from.slice(7);
        if (data.pc === 'cohost-out') {
          if (data.kind === 'offer') acceptCohostOffer(userId, data.sdp);
          else if (data.kind === 'ice' && data.candidate) {
            const entry = cohostIn.get(userId);
            if (!entry) return;
            if (entry.pc.remoteDescription) entry.pc.addIceCandidate(data.candidate).catch(() => {});
            else entry.iceQueue.push(data.candidate);
          }
          return;
        }
        applyOutgoingSignal(from, data);
        return;
      }
      applyOutgoingSignal(from, data);
    }
  };

  let restartHttpSession = () => {};

  const flushHttpQueue = async () => {
    if (httpBusy || !httpMode || closedByUser || httpSwitching) return;
    httpBusy = true;
    while (!closedByUser && httpMode && !httpSwitching && httpQueue.length) {
      const session = httpSession;
      const take = Math.min(httpQueue.length, MAX_HTTP_BATCH);
      const parts = httpQueue.slice(0, take);
      const body = parts.length === 1 ? parts[0] : new Blob(parts, { type: 'application/octet-stream' });
      let bytes = 0;
      for (const part of parts) bytes += part.size || part.length || 0;
      const restart = httpRestartNext;
      const controller = new AbortController();
      httpAbort = controller;
      const startedAt = nowMs();
      const timer = window.setTimeout(() => { try { controller.abort(); } catch { /* ignore */ } }, 15000);
      let ok = false;
      let ended = false;
      try {
        const response = await fetch(`/api/live/${postId}/stream-chunk`, {
          method: 'POST',
          credentials: 'include',
          headers: {
            'Content-Type': 'application/octet-stream',
            ...(restart ? { 'X-Stream-Restart': '1' } : {}),
          },
          body,
          signal: controller.signal,
        });
        if (response.ok) ok = true;
        else if (response.status === 410 || response.status === 409) ended = true;
      } catch { ok = false; }
      window.clearTimeout(timer);
      if (httpAbort === controller) httpAbort = null;
      if (closedByUser) break;
      if (session !== httpSession) continue;
      if (ok) {
        if (restart) httpRestartNext = false;
        httpQueue.splice(0, take);
        const elapsed = Math.max(1, nowMs() - startedAt);
        const rate = bytes / elapsed;
        httpFailures = 0;
        hostStats.chunksSent += parts.length;
        hostStats.bytesSent += bytes;
        hostStats.uploadKBps = Math.round(rate * 10) / 10;
        hostStats.queue = httpQueue.length;
        if (httpDiagFirst) {
          httpDiagFirst = false;
          reportHostDiag(postId, 'host-http-streaming', { queued: httpQueue.length, tier: bitrateTier });
        }
        if (httpWarmup) {
          httpWarmup = false;
        } else {
          const tier = BITRATE_TIERS[bitrateTier] || BITRATE_TIERS[0];
          const needed = tierNeededKB(tier);
          if (rate < needed || httpQueue.length >= 10) httpSlowStreak += 1;
          else httpSlowStreak = 0;
          const severe = rate < needed * 0.65 || httpQueue.length >= 14 || (rate * 0.9 < needed && httpQueue.length >= 6);
          if (manualTier === null && (severe || httpSlowStreak >= 2) && bitrateTier < BITRATE_TIERS.length - 1) {
            const fromTier = bitrateTier;
            bitrateTier = Math.max(fromTier + 1, pickTierForRate(rate, fromTier));
            httpFastStreak = 0;
            reportHostDiag(postId, 'host-http-downshift', {
              tier: bitrateTier, from: fromTier, rate: Math.round(rate * 10) / 10, needed: Math.round(needed), queued: httpQueue.length,
            });
            restartHttpSession();
            break;
          }
          const prevTier = bitrateTier > 0 ? BITRATE_TIERS[bitrateTier - 1] : null;
          const prevNeeded = prevTier ? tierNeededKB(prevTier) : Infinity;
          if (manualTier === null && prevTier && rate >= prevNeeded * 1.35 && httpQueue.length <= 2) {
            httpFastStreak += 1;
          } else {
            httpFastStreak = 0;
          }
          if (manualTier === null && prevTier && httpFastStreak >= 8) {
            const fromTier = bitrateTier;
            bitrateTier -= 1;
            httpFastStreak = 0;
            reportHostDiag(postId, 'host-http-upshift', { tier: bitrateTier, from: fromTier, rate: Math.round(rate * 10) / 10 });
            restartHttpSession();
            break;
          }
        }
      } else if (ended) {
        reportHostDiag(postId, 'host-http-ended-by-server', {});
        httpMode = false;
        httpQueue.length = 0;
        break;
      } else {
        httpFailures += 1;
        hostStats.queue = httpQueue.length;
        if (httpFailures === 1 || httpFailures % 5 === 0) {
          reportHostDiag(postId, 'host-http-chunk-failed', { failures: httpFailures, queued: httpQueue.length, tier: bitrateTier });
        }
        if (manualTier === null && httpFailures >= 2 && bitrateTier < BITRATE_TIERS.length - 1) {
          bitrateTier += 1;
          reportHostDiag(postId, 'host-http-downshift', { tier: bitrateTier, failures: httpFailures });
          restartHttpSession();
          break;
        }
        await new Promise((resolve) => window.setTimeout(resolve, Math.min(3000, 400 * httpFailures)));
      }
    }
    httpBusy = false;
    hostStats.queue = httpQueue.length;
    if (!closedByUser && httpMode && httpQueue.length && !httpSwitching) flushHttpQueue();
  };

  const enqueueHttpChunk = (chunk) => {
    if (httpSwitching || closedByUser) return;
    hostStats.lastChunkAt = Date.now();
    if (httpQueue.length >= MAX_HTTP_QUEUE) {
      // Old queued chunks belong to the previous recorder session, so drop them and
      // start a fresh session at a lower bitrate; the server notifies viewers to
      // reset their MSE buffer so the new init segment plays cleanly.
      hostStats.overflow += 1;
      reportHostDiag(postId, 'host-http-queue-overflow', { queued: httpQueue.length, tier: bitrateTier, auto: manualTier === null });
      if (manualTier === null && bitrateTier < BITRATE_TIERS.length - 1) {
        bitrateTier = Math.min(BITRATE_TIERS.length - 1, bitrateTier + 2);
      }
      restartHttpSession();
      return;
    }
    httpQueue.push(chunk);
    hostStats.queue = httpQueue.length;
    flushHttpQueue();
  };

  restartHttpSession = () => {
    if (closedByUser || !httpMode) return;
    hostStats.restarts += 1;
    httpSwitching = false;
    restartRecorder(true);
  };

  const enableHttpUpload = (reason) => {
    if (httpMode || closedByUser) return;
    httpMode = true;
    hostStats.mode = 'http';
    httpDiagFirst = true;
    httpFailures = 0;
    httpSlowStreak = 0;
    httpFastStreak = 0;
    httpWarmup = true;
    wsSlowStreak = 0;
    wsHealthyStreak = 0;
    if (manualTier === null && bitrateTier < HTTP_START_TIER) bitrateTier = HTTP_START_TIER;
    pendingFrames.length = 0;
    reportHostDiag(postId, 'host-http-fallback', { reason, wsState: ws?.readyState ?? -1, tier: bitrateTier });
    // Keep existing P2P viewers connected: HTTP fallback only changes how the
    // host uploads the WebM relay, it must not tear down direct WebRTC calls.
    restartHttpSession();
  };

  let wsBindSeq = 0;
  const bindSocket = async () => {
    if (closedByUser) return;
    const seq = ++wsBindSeq;
    let url;
    try {
      url = await relayUrl(postId, 'host');
    } catch {
      if (!closedByUser && seq === wsBindSeq) {
        reconnectAttempts += 1;
        reconnectTimer = window.setTimeout(bindSocket, Math.min(30000, 3000 * reconnectAttempts));
      }
      return;
    }
    if (closedByUser || seq !== wsBindSeq) return;
    ws = new WebSocket(url);
    ws.binaryType = 'arraybuffer';
    liveSession.ws = ws;
    hostStats.wsState = 'connecting';
    if (wsOpenTimer) window.clearTimeout(wsOpenTimer);
    wsOpenTimer = window.setTimeout(() => {
      wsOpenTimer = null;
      if (!closedByUser && ws && ws.readyState !== 1) enableHttpUpload('ws-open-timeout');
    }, 4000);
    ws.onopen = () => {
      if (wsOpenTimer) { window.clearTimeout(wsOpenTimer); wsOpenTimer = null; }
      const firstOpen = !wsEverOpened;
      wsEverOpened = true;
      hostStats.wsState = 'open';
      wsSlowStreak = 0;
      wsHealthyStreak = 0;
      wsUpCooldownUntil = 0;
      reportHostDiag(postId, 'host-ws-open', { reconnectAttempts, buffered: pendingFrames.length, httpMode });
      if (httpMode) return;
      if (reconnectAttempts > 0) {
        restartRecorder(true);
      } else if (firstOpen) {
        for (const frame of pendingFrames.splice(0)) {
          try {
            ws.send(frame);
            hostStats.chunksSent += 1;
            hostStats.bytesSent += frame.size || frame.length || 0;
          } catch { /* ignore */ }
        }
      }
    };
    ws.onmessage = handleMessage;
    ws.onerror = () => {
      hostStats.wsState = 'error';
      if (reconnectAttempts <= 1) reportHostDiag(postId, 'host-ws-error', { readyState: ws.readyState, reconnectAttempts });
    };
    ws.onclose = (event) => {
      hostStats.wsState = 'closed';
      if (reconnectAttempts <= 1) {
        reportHostDiag(postId, 'host-ws-close', {
          code: event.code, reason: String(event.reason || '').slice(0, 120), reconnectAttempts, closedByUser,
        });
      }
      if (wsOpenTimer) { window.clearTimeout(wsOpenTimer); wsOpenTimer = null; }
      if (closedByUser || event.code === 4000) return;
      enableHttpUpload('ws-close');
      // brief network drop: keep recording and re-signal when back online
      reconnectAttempts += 1;
      reconnectTimer = window.setTimeout(bindSocket, Math.min(30000, 3000 * reconnectAttempts));
    };
  };

  const applyQualityToSource = (tier) => {
    hostStats.shortSide = tier.short;
    hostStats.tierLabel = `${tier.short}p`;
    if (appliedShort === tier.short) return;
    appliedShort = tier.short;
    if (typeof liveSession.applyHostQuality === 'function') {
      try { liveSession.applyHostQuality(tier); } catch { /* ignore */ }
    }
  };

  const stopRecorder = () => {
    if (!recorder) return;
    try { recorder.ondataavailable = null; recorder.onerror = null; } catch { /* ignore */ }
    try { if (recorder.state !== 'inactive') recorder.stop(); } catch { /* ignore */ }
    recorder = null;
  };

  const prepareFreshSession = (freshSession) => {
    pendingFrames.length = 0;
    if (!freshSession) return;
    if (httpMode) {
      httpQueue.length = 0;
      httpRestartNext = true;
      httpSession += 1;
      httpSwitching = true;
    } else if (ws && ws.readyState === 1) {
      // fresh init segment after reconnect / quality change so viewers can decode again
      try { ws.send(JSON.stringify({ type: 'stream-restart' })); } catch { /* ignore */ }
    }
  };

  const monitorWsCongestion = () => {
    if (httpMode || manualTier !== null || closedByUser) return;
    if (!ws || ws.readyState !== 1) return;
    const now = Date.now();
    if (now - lastWsMonitorAt < 900) return;
    lastWsMonitorAt = now;
    const buffered = Number(ws.bufferedAmount || 0);
    hostStats.wsBufferedKB = Math.round(buffered / 102.4) / 10;
    const tier = BITRATE_TIERS[bitrateTier] || BITRATE_TIERS[0];
    const backlogKB = tierNeededKB(tier);
    if (buffered > Math.max(256 * 1024, backlogKB * 1024 * 2.5)) {
      wsSlowStreak += 1;
      wsHealthyStreak = 0;
    } else if (buffered < backlogKB * 1024 * 0.8) {
      wsSlowStreak = 0;
      wsHealthyStreak += 1;
    }
    if (wsSlowStreak >= 2 && bitrateTier < BITRATE_TIERS.length - 1) {
      const fromTier = bitrateTier;
      const severe = buffered > Math.max(768 * 1024, backlogKB * 1024 * 5);
      bitrateTier = Math.min(BITRATE_TIERS.length - 1, bitrateTier + (severe ? 2 : 1));
      wsSlowStreak = 0;
      wsHealthyStreak = 0;
      wsUpCooldownUntil = now + 20000;
      reportHostDiag(postId, 'host-ws-downshift', { tier: bitrateTier, from: fromTier, bufferedKB: Math.round(buffered / 1024) });
      restartRecorder(true);
    } else if (wsHealthyStreak >= 10 && bitrateTier > 0 && now > wsUpCooldownUntil) {
      const fromTier = bitrateTier;
      bitrateTier -= 1;
      wsHealthyStreak = 0;
      reportHostDiag(postId, 'host-ws-upshift', { tier: bitrateTier, from: fromTier, bufferedKB: Math.round(buffered / 1024) });
      restartRecorder(true);
    }
  };

  let recorder = null;
  let reconnectAttempts = 0;
  let lastWsMonitorAt = 0;

  const beginRecorder = (tier) => {
    let next;
    try {
      next = new MediaRecorder(stream, {
        mimeType: mime,
        videoBitsPerSecond: tier.video,
        audioBitsPerSecond: tier.audio,
      });
    } catch (err) {
      reportHostDiag(postId, 'host-recorder-create-failed', {
        message: String(err?.message || err), mime,
        videoTracks: stream.getVideoTracks().length, audioTracks: stream.getAudioTracks().length,
      });
      throw err;
    }
    next.ondataavailable = (event) => {
      if (!event.data || !event.data.size || closedByUser) return;
      if (httpMode) {
        enqueueHttpChunk(event.data);
        return;
      }
      hostStats.lastChunkAt = Date.now();
      if (ws && ws.readyState === 1) {
        try {
          ws.send(event.data);
          hostStats.chunksSent += 1;
          hostStats.bytesSent += event.data.size;
        } catch { /* ignore */ }
        monitorWsCongestion();
      } else if (ws && ws.readyState === 0 && pendingFrames.length < 60) {
        pendingFrames.push(event.data);
      } else {
        enableHttpUpload('recorder-no-ws');
        enqueueHttpChunk(event.data);
      }
    };
    next.onerror = (event) => {
      reportHostDiag(postId, 'host-recorder-error', {
        message: String(event?.error?.name || '') + ': ' + String(event?.error?.message || ''),
        recorderState: next.state,
      });
    };
    recorder = next;
    liveSession.recorder = next;
    try {
      next.start(200);
    } catch (err) {
      try {
        next.start();
      } catch (err2) {
        reportHostDiag(postId, 'host-recorder-start-failed', {
          message: String(err2?.message || err2?.name || err2 || err?.message || err),
          mime, videoTracks: stream.getVideoTracks().length, audioTracks: stream.getAudioTracks().length,
        });
        httpSwitching = false;
        throw err2;
      }
    }
    httpSwitching = false;
  };

  const restartRecorder = (freshSession = true) => {
    if (closedByUser) return;
    const seq = ++recorderRestartSeq;
    stopRecorder();
    prepareFreshSession(freshSession);
    const tier = BITRATE_TIERS[bitrateTier] || BITRATE_TIERS[0];
    const resChanged = appliedShort !== tier.short;
    applyQualityToSource(tier);
    const launch = () => {
      if (closedByUser || seq !== recorderRestartSeq) return;
      try {
        beginRecorder(tier);
      } catch (err) {
        reportHostDiag(postId, 'host-recorder-restart-failed', { message: String(err?.message || err), tier: bitrateTier });
        httpSwitching = false;
      }
    };
    // Give the resized canvas one frame so the capture track advertises the new
    // resolution before the next WebM init segment is encoded.
    if (resChanged) window.setTimeout(launch, 90);
    else launch();
  };

  const startRecorder = (freshSession = false) => {
    recorderRestartSeq += 1;
    stopRecorder();
    prepareFreshSession(freshSession);
    const tier = BITRATE_TIERS[bitrateTier] || BITRATE_TIERS[0];
    applyQualityToSource(tier);
    beginRecorder(tier);
  };

  bindSocket();
  startRecorder(false);
  const wsMonitorTimer = window.setInterval(monitorWsCongestion, 1000);
  reportHostDiag(postId, 'host-started', {
    mime, initialTier, shortSide: BITRATE_TIERS[bitrateTier].short,
    wakeLock: Boolean(navigator.wakeLock), secure: window.isSecureContext,
  });

  liveSession.active = true;
  liveSession.postId = postId;
  liveSession.recorder = recorder;
  liveSession.stream = stream;
  const applyHostTier = (tier) => {
    if (closedByUser) return;
    manualTier = tier === null || tier === undefined || tier === ''
      ? null
      : Math.max(0, Math.min(BITRATE_TIERS.length - 1, Number(tier)));
    if (manualTier !== null) bitrateTier = manualTier;
    wsSlowStreak = 0;
    wsHealthyStreak = 0;
    wsUpCooldownUntil = Date.now() + 10000;
    reportHostDiag(postId, 'host-quality-change', { tier: bitrateTier, short: BITRATE_TIERS[bitrateTier].short, auto: manualTier === null });
    if (httpMode) restartHttpSession();
    else if (ws && ws.readyState === 1) restartRecorder(true);
  };
  liveSession.hostTierOptions = () => BITRATE_TIERS.map((t, index) => ({
    index,
    label: `${t.short}p`,
    shortSide: t.short,
    videoKbps: Math.round(t.video / 1000),
    audioKbps: Math.round(t.audio / 1000),
  }));
  liveSession.getHostStats = () => {
    const tier = BITRATE_TIERS[bitrateTier] || BITRATE_TIERS[0];
    return {
      ...hostStats,
      tier: bitrateTier,
      tierCount: BITRATE_TIERS.length,
      tierLabel: `${tier.short}p`,
      shortSide: tier.short,
      tierVideoKbps: Math.round(tier.video / 1000),
      tierAudioKbps: Math.round(tier.audio / 1000),
      auto: manualTier === null,
      manualTier,
      neededKBps: Math.round(tierNeededKB(tier) * 10) / 10,
      queue: httpMode ? httpQueue.length : 0,
      mode: httpMode ? 'http' : 'ws',
      wsState: ws ? (['connecting', 'open', 'closing', 'closed'][ws.readyState] || 'closed') : 'closed',
      wsBufferedKB: ws && ws.readyState === 1 ? Math.round(Number(ws.bufferedAmount || 0) / 102.4) / 10 : 0,
      reconnectAttempts,
      micOn: hostMicOn,
      facing: hostFacing,
      active: !closedByUser,
    };
  };
  liveSession.setHostTier = applyHostTier;
  liveSession.restartHostStream = () => {
    if (closedByUser) return;
    reportHostDiag(postId, 'host-manual-restart', { mode: httpMode ? 'http' : 'ws', tier: bitrateTier });
    if (httpMode) restartHttpSession();
    else if (ws && ws.readyState === 1) restartRecorder(true);
  };

  const toggleHostMic = () => {
    if (closedByUser) return hostMicOn;
    hostMicOn = !hostMicOn;
    if (typeof liveSession.hostMicSet === 'function') {
      try { liveSession.hostMicSet(hostMicOn); } catch { /* ignore */ }
    } else {
      for (const track of stream.getAudioTracks()) {
        try { track.enabled = hostMicOn; } catch { /* ignore */ }
      }
    }
    reportHostDiag(postId, 'host-mic-toggle', { on: hostMicOn });
    window.dispatchEvent(new CustomEvent('earnify:host-stream', { detail: { micOn: hostMicOn, facing: hostFacing } }));
    return hostMicOn;
  };
  const swapCamera = async (mode) => {
    if (liveSession.hostCameraGet && !liveSession.hostCameraGet()) throw new Error('Turn the camera on first.');
    if (typeof liveSession.swapSourceCamera === 'function') {
      const facing = await liveSession.swapSourceCamera(mode);
      if (facing && !closedByUser) {
        hostFacing = facing;
        reportHostDiag(postId, 'host-camera-switch', { facing, mode: httpMode ? 'http' : 'ws' });
        if (httpMode) restartHttpSession();
        else if (ws && ws.readyState === 1) restartRecorder(true);
        else startRecorder(true);
        window.dispatchEvent(new CustomEvent('earnify:host-stream', { detail: { micOn: hostMicOn, facing: hostFacing } }));
      }
      return facing;
    }
    const { stream: fresh, facing } = await openCameraStream(mode);
    const nextVideo = fresh.getVideoTracks()[0];
    for (const track of fresh.getAudioTracks()) { try { track.stop(); } catch { /* ignore */ } }
    if (!nextVideo) {
      fresh.getTracks().forEach((track) => { try { track.stop(); } catch { /* ignore */ } });
      throw new Error('No camera video track found.');
    }
    if (closedByUser) {
      try { nextVideo.stop(); } catch { /* ignore */ }
      return null;
    }
    const oldVideo = stream.getVideoTracks()[0] || null;
    stream.addTrack(nextVideo);
    if (oldVideo && oldVideo !== nextVideo) {
      try { stream.removeTrack(oldVideo); } catch { /* ignore */ }
      try { oldVideo.stop(); } catch { /* ignore */ }
    }
    hostFacing = facing;
    reportHostDiag(postId, 'host-camera-switch', { facing, mode: httpMode ? 'http' : 'ws' });
    if (httpMode) restartHttpSession();
    else startRecorder(true);
    window.dispatchEvent(new CustomEvent('earnify:host-stream', { detail: { micOn: hostMicOn, facing: hostFacing } }));
    return facing;
  };
  liveSession.switchHostCamera = async () => {
    if (closedByUser || cameraBusy) return null;
    cameraBusy = true;
    const target = hostFacing === 'user' ? 'environment' : 'user';
    const current = hostFacing;
    try {
      return await swapCamera(target);
    } catch (firstErr) {
      if (closedByUser) return null;
      try {
        return await swapCamera(current);
      } catch (secondErr) {
        reportHostDiag(postId, 'host-camera-switch-failed', {
          message: String(secondErr?.message || firstErr?.message || secondErr || firstErr || ''),
        });
        throw new Error('No second camera found on this device.');
      }
    } finally {
      cameraBusy = false;
    }
  };
  liveSession.toggleHostMic = toggleHostMic;
  liveSession.getHostMedia = () => ({
    micOn: hostMicOn,
    facing: hostFacing,
    cameraBusy,
    hasVideo: stream.getVideoTracks().length > 0,
    cameraOn: typeof liveSession.hostCameraGet === 'function' ? Boolean(liveSession.hostCameraGet()) : true,
    wallpaper: typeof liveSession.hostWallpaperGet === 'function' ? String(liveSession.hostWallpaperGet() || 'midnight') : 'midnight',
  });
  liveSession.teardown = () => {
    liveSession.getHostStats = null;
    liveSession.setHostTier = null;
    liveSession.restartHostStream = null;
    liveSession.hostTierOptions = null;
    liveSession.switchHostCamera = null;
    liveSession.toggleHostMic = null;
    liveSession.getHostMedia = null;
    liveSession.applyHostQuality = null;
    liveSession.setHostLens = null;
    liveSession.swapSourceCamera = null;
    liveSession.setHostCamera = null;
    liveSession.setHostWallpaper = null;
    liveSession.hostCameraGet = null;
    liveSession.hostWallpaperGet = null;
    closedByUser = true;
    window.clearInterval(wsMonitorTimer);
    recorderRestartSeq += 1;
    stopRecorder();
    document.removeEventListener('visibilitychange', onVisibility);
    try { wakeLock?.release?.(); } catch { /* ignore */ }
    wakeLock = null;
    if (reconnectTimer) window.clearTimeout(reconnectTimer);
    if (wsOpenTimer) window.clearTimeout(wsOpenTimer);
    httpMode = false;
    httpQueue.length = 0;
    const controller = httpAbort;
    httpAbort = null;
    if (controller) { try { controller.abort(); } catch { /* ignore */ } }
    for (const peerId of [...peers.keys()]) closePeer(peerId);
    for (const uid of [...cohostIn.keys()]) closeCohostIn(uid);
    liveSession.cohostStreams = new Map();
    emitCohosts();
    for (const track of stream.getTracks()) {
      try { track.stop(); } catch { /* ignore */ }
    }
  };
}

export function stopHostBroadcast() {
  try {
    if (liveSession.recorder && liveSession.recorder.state !== 'inactive') liveSession.recorder.stop();
  } catch { /* ignore */ }
  try { liveSession.teardown?.(); } catch { /* ignore */ }
  try { liveSession.guardStop?.(); } catch { /* ignore */ }
  try { liveSession.ws?.close(); } catch { /* ignore */ }
  liveSession.active = false;
  liveSession.postId = null;
  liveSession.hostAspect = null;
  liveSession.ws = null;
  liveSession.recorder = null;
  liveSession.stream = null;
  liveSession.teardown = null;
  liveSession.guardStop = null;
  liveSession.cohostStreams = new Map();
  liveSession.onLike = null;
  liveSession.hostMicSet = null;
  liveSession.hostMicGet = null;
  liveSession.switchHostCamera = null;
  liveSession.toggleHostMic = null;
  liveSession.getHostMedia = null;
  liveSession.getHostStats = null;
  liveSession.applyHostQuality = null;
  liveSession.setHostLens = null;
  liveSession.swapSourceCamera = null;
  liveSession.setHostCamera = null;
  liveSession.setHostWallpaper = null;
  liveSession.hostCameraGet = null;
  liveSession.hostWallpaperGet = null;
}

export function livePlaybackSupported() {
  return typeof window.MediaSource !== 'undefined'
    && window.MediaSource?.isTypeSupported?.('video/webm;codecs="vp8,opus"');
}

export function attachLiveViewer(videoEl, postId, onStatus, handlers = {}) {
  const canRtc = typeof RTCPeerConnection !== 'undefined';
  const canMse = livePlaybackSupported();
  if (!canRtc && !canMse) {
    onStatus?.('unsupported');
    return { cleanup() {}, enableSound() {}, retry() {} };
  }

  let closed = false;
  let ws = null;
  let wsOpenedOnce = false;
  let reconnectTimer = null;
  let endedByServer = false;
  let pc = null;
  let rtcEntry = null;
  let rtcConnected = false;
  let fallbackTimer = null;
  let fallback = null;
  let streamMeta = [];
  const cohostStreams = new Map();
  const pendingIce = [];
  const earlyBinary = [];
  const MAX_EARLY_CHUNKS = 24;
  let httpAbort = null;
  let httpRetryTimer = null;
  let httpFeedActive = false;
  let wsOpenTimer = null;
  let usedHttpFeed = false;
  let watchdogTimer = null;
  let lastProgressAt = Date.now();
  let lastProgressTime = -1;
  let stallStage = 0;
  let recoveries = 0;
  let frameGateArmed = false;
  let frameGateTimer = null;
  let frameGateCleanup = null;
  let frameGateTries = 0;

  const notifyCohosts = () => {
    if (!handlers.onCohosts) return;
    const metaById = new Map(streamMeta.map((m) => [m.id, m]));
    const list = [];
    for (const [streamId, entry] of cohostStreams.entries()) {
      if (streamMeta.length && !metaById.has(streamId)) continue;
      list.push({ userId: entry.userId, stream: entry.stream });
    }
    try { handlers.onCohosts(list); } catch { /* ignore */ }
  };

  const applyStreamMeta = (meta) => {
    if (!Array.isArray(meta)) return;
    streamMeta = meta;
    const keep = new Set(meta.filter((m) => m.role === 'cohost').map((m) => m.id));
    for (const id of [...cohostStreams.keys()]) {
      if (!keep.has(id)) cohostStreams.delete(id);
    }
    notifyCohosts();
  };

  const sendSignal = (data) => {
    if (ws && ws.readyState === 1) {
      try { ws.send(JSON.stringify({ type: 'signal', data })); } catch { /* ignore */ }
    }
  };

  const reportPlaying = () => {
    if (closed || endedByServer) return;
    if (frameGateArmed) return;
    const active = Boolean((rtcConnected && videoEl.srcObject) || fallback);
    if (!active || videoEl.paused || videoEl.ended) return;
    onStatus?.(videoEl.muted ? 'muted' : 'live');
  };

  const clearFrameGate = (restoreSound = false) => {
    if (frameGateTimer) { window.clearTimeout(frameGateTimer); frameGateTimer = null; }
    if (frameGateCleanup) {
      try { frameGateCleanup(); } catch { /* ignore */ }
      frameGateCleanup = null;
    }
    frameGateTries = 0;
    const wasArmed = frameGateArmed;
    frameGateArmed = false;
    if (restoreSound && wasArmed) {
      try { videoEl.muted = false; } catch { /* ignore */ }
    }
  };

  const hasVideoFrame = () => {
    try {
      return (videoEl.videoWidth || 0) > 0 && (videoEl.videoHeight || 0) > 0;
    } catch { return false; }
  };

  // Mobile viewers heard audio before the first video frame (Opus decodes while
  // VP8/VP9 waits for a keyframe, on both MSE and WebRTC paths). Hold the element
  // muted until a video frame is actually rendered, then turn sound on — never on
  // a blind timer, because that unmutes audio-only data while video is still late.
  const armFrameGate = () => {
    if (closed || frameGateArmed) return;
    frameGateArmed = true;
    frameGateTries = 0;
    try { videoEl.muted = true; } catch { /* ignore */ }
    const release = (force = false) => {
      if (!frameGateArmed) return;
      if (!force && !hasVideoFrame()) return;
      clearFrameGate(false);
      if (closed || endedByServer) return;
      try { videoEl.muted = false; } catch { /* ignore */ }
      let attempt;
      try { attempt = videoEl.play?.(); } catch { attempt = null; }
      if (attempt && attempt.then) {
        attempt.then(() => reportPlaying()).catch(() => {
          try { videoEl.muted = true; } catch { /* ignore */ }
          try {
            const retry = videoEl.play?.();
            if (retry && retry.catch) retry.catch(() => {});
          } catch { /* ignore */ }
          reportPlaying();
        });
      } else {
        reportPlaying();
      }
    };
    if (typeof videoEl.requestVideoFrameCallback === 'function') {
      try {
        const id = videoEl.requestVideoFrameCallback(() => {
          frameGateCleanup = null;
          release(true);
        });
        frameGateCleanup = () => { try { videoEl.cancelVideoFrameCallback?.(id); } catch { /* ignore */ } };
      } catch { frameGateCleanup = null; }
    }
    if (!frameGateCleanup) {
      const onReady = () => release(false);
      videoEl.addEventListener('playing', onReady);
      videoEl.addEventListener('loadeddata', onReady);
      frameGateCleanup = () => {
        try { videoEl.removeEventListener('playing', onReady); } catch { /* ignore */ }
        try { videoEl.removeEventListener('loadeddata', onReady); } catch { /* ignore */ }
      };
    }
    const poll = () => {
      frameGateTimer = null;
      if (!frameGateArmed || closed) return;
      frameGateTries += 1;
      if (hasVideoFrame() && !videoEl.paused) {
        release(true);
        return;
      }
      frameGateTimer = window.setTimeout(poll, 250);
    };
    frameGateTimer = window.setTimeout(poll, 250);
  };

  const tryPlay = () => {
    if (closed) return;
    let p;
    try { p = videoEl.play?.(); } catch { p = null; }
    if (!p || !p.then) { reportPlaying(); return; }
    p.then(() => reportPlaying()).catch(() => {
      // autoplay with sound blocked — play muted, show "Tap for sound"
      try { videoEl.muted = true; } catch { /* ignore */ }
      let p2;
      try { p2 = videoEl.play?.(); } catch { p2 = null; }
      if (p2 && p2.then) p2.then(() => reportPlaying()).catch(() => onStatus?.('tap'));
      else reportPlaying();
    });
  };

  const enableSound = () => {
    clearFrameGate(false);
    try { videoEl.muted = false; } catch { /* ignore */ }
    let p;
    try { p = videoEl.play?.(); } catch { p = null; }
    if (!p || !p.then) { reportPlaying(); return; }
    p.then(() => reportPlaying()).catch(() => onStatus?.('tap'));
  };

  let lastStatsAt = 0;
  const emitStats = () => {
    if (!handlers.onStats) return;
    const now = Date.now();
    if (now - lastStatsAt < 1200) return;
    lastStatsAt = now;
    let delay = 0;
    let buffered = 0;
    try {
      if (fallback?.sourceBuffer?.buffered?.length) {
        const b = fallback.sourceBuffer.buffered;
        const end = b.end(b.length - 1);
        delay = Math.max(0, end - (videoEl.currentTime || 0));
        buffered = Math.max(0, end - b.start(0));
      }
    } catch { /* ignore */ }
    try {
      handlers.onStats({
        mode: rtcConnected ? 'p2p' : (fallback?.primed ? 'relay' : 'connecting'),
        delay: Math.round(delay * 10) / 10,
        buffered: Math.round(buffered * 10) / 10,
        targetDelay: fallback ? Math.round((fallback.targetDelay || 1) * 10) / 10 : 0,
        rate: Math.round((videoEl.playbackRate || 1) * 100) / 100,
        width: videoEl.videoWidth || 0,
        height: videoEl.videoHeight || 0,
        muted: Boolean(videoEl.muted),
      });
    } catch { /* ignore */ }
  };

  const onPlaying = () => reportPlaying();
  videoEl.addEventListener('playing', onPlaying);
  const onVideoError = () => {
    if (closed || endedByServer || rtcConnected) return;
    reportHostDiag(postId, 'viewer-video-error', { code: videoEl.error?.code || 0 });
    restartFeed('video-error');
  };
  videoEl.addEventListener('error', onVideoError);

  const cleanupRtc = () => {
    const entry = rtcEntry;
    if (entry?.disposeTimer) window.clearTimeout(entry.disposeTimer);
    if (entry) entry.remoteStream = null;
    if (pc) {
      try {
        pc.onicecandidate = null;
        pc.ontrack = null;
        pc.onconnectionstatechange = null;
        pc.oniceconnectionstatechange = null;
        pc.close();
      } catch { /* ignore */ }
      pc = null;
    }
    rtcEntry = null;
    const wasConnected = rtcConnected;
    rtcConnected = false;
    pendingIce.length = 0;
    if (wasConnected) {
      try { videoEl.srcObject = null; } catch { /* ignore */ }
    }
    return wasConnected;
  };

  const flushFallback = (state) => {
    const sb = state.sourceBuffer;
    if (!sb || sb.updating || !state.queue.length || state.mediaSource.readyState !== 'open') return;
    try {
      sb.appendBuffer(state.queue.shift());
    } catch {
      state.queue.length = 0;
      if (fallback === state && !closed) restartFeed();
    }
  };

  const stopFallback = (resetVideo = true) => {
    if (fallbackTimer) { window.clearTimeout(fallbackTimer); fallbackTimer = null; }
    if (fallback || frameGateArmed) clearFrameGate(resetVideo);
    if (fallback) {
      const state = fallback;
      fallback = null;
      try { state.cleanup(); } catch { /* ignore */ }
    }
    if (resetVideo) {
      try { videoEl.removeAttribute('src'); videoEl.load?.(); } catch { /* ignore */ }
    }
  };

  const stopHttpFeed = () => {
    httpFeedActive = false;
    if (httpRetryTimer) { window.clearTimeout(httpRetryTimer); httpRetryTimer = null; }
    const controller = httpAbort;
    httpAbort = null;
    if (controller) { try { controller.abort(); } catch { /* ignore */ } }
  };

  const startHttpFeed = () => {
    if (closed || endedByServer || httpAbort || httpRetryTimer || rtcConnected) return;
    const controller = new AbortController();
    httpAbort = controller;
    const scheduleRetry = () => {
      if (closed || endedByServer || httpAbort !== controller) return;
      httpAbort = null;
      httpFeedActive = false;
      if (!rtcConnected && !fallback) onStatus?.('connecting');
      if (!httpRetryTimer) {
        httpRetryTimer = window.setTimeout(() => {
          httpRetryTimer = null;
          startHttpFeed();
        }, 900);
      }
    };
    fetch(`/api/live/${postId}/stream`, {
      method: 'GET',
      credentials: 'include',
      cache: 'no-store',
      headers: { Accept: 'video/webm' },
      signal: controller.signal,
    }).then(async (response) => {
      if (response.status === 410) {
        if (httpAbort === controller) httpAbort = null;
        if (!closed && !endedByServer) {
          endedByServer = true;
          onStatus?.('ended');
          cleanup();
        }
        return;
      }
      if (!response.ok || !response.body) {
        scheduleRetry();
        return;
      }
      if (rtcConnected) {
        if (httpAbort === controller) httpAbort = null;
        try { controller.abort(); } catch { /* ignore */ }
        return;
      }
      if (!rtcConnected) {
        const hadPlayback = Boolean(fallback || earlyBinary.length);
        if (hadPlayback && (wsOpenedOnce || usedHttpFeed)) {
          stopFallback(true);
          try { videoEl.srcObject = null; } catch { /* ignore */ }
          earlyBinary.length = 0;
          onStatus?.('connecting');
        } else if (!fallback && !earlyBinary.length) {
          onStatus?.('connecting');
        }
      }
      usedHttpFeed = true;
      httpFeedActive = true;
      const reader = response.body.getReader();
      try {
        for (;;) {
          const { value, done } = await reader.read();
          if (closed || endedByServer) { try { controller.abort(); } catch { /* ignore */ } return; }
          if (done) break;
          if (value && value.length) ingestChunk(value, true);
        }
      } catch { /* aborted or network error */ }
      scheduleRetry();
    }).catch(() => {
      if (controller.signal.aborted) return;
      scheduleRetry();
    });
  };

  const restartFeed = (reason) => {
    if (closed || endedByServer) return;
    recoveries += 1;
    if (reason) {
      reportHostDiag(postId, 'viewer-recover', { reason, recoveries, wsState: ws?.readyState ?? -1 });
    }
    earlyBinary.length = 0;
    stopFallback(true);
    try { videoEl.srcObject = null; } catch { /* ignore */ }
    stopHttpFeed();
    try { ws?.close(); } catch { /* ignore */ }
    onStatus?.('connecting');
    httpRetryTimer = window.setTimeout(() => {
      httpRetryTimer = null;
      startHttpFeed();
    }, 350);
  };

  const softResetFallback = (reason) => {
    if (closed || endedByServer || rtcConnected) return;
    const hadPlayback = Boolean(fallback || earlyBinary.length);
    earlyBinary.length = 0;
    stopFallback(true);
    try { videoEl.srcObject = null; } catch { /* ignore */ }
    stallStage = 0;
    lastProgressAt = Date.now();
    lastProgressTime = -1;
    if (hadPlayback) {
      reportHostDiag(postId, 'viewer-stream-reset', { reason });
      onStatus?.('connecting');
    }
  };

  const startFallback = () => {
    if (closed || fallback || !canMse) return;
    const mediaSource = new MediaSource();
    const url = URL.createObjectURL(mediaSource);
    const onWait = () => {
      if (closed || fallback !== state || !state.primed) return;
      const now = Date.now();
      if (now - state.primedAt < 1000) return;
      if (now - state.lastGrowAt < 1200) return;
      state.lastGrowAt = now;
      state.lastWaitAt = now;
      // A real underrun means the network is jitterier than the current cushion;
      // keep a little more buffer from now on (up to 2.2s) instead of stalling again.
      state.targetDelay = Math.min(1.8, state.targetDelay + 0.2);
    };
    const state = {
      mediaSource,
      url,
      sourceBuffer: null,
      queue: earlyBinary.splice(0),
      primed: false,
      primedAt: 0,
      // Tiny cushion keeps playback at the live edge (video-call feel); it grows
      // only if the network actually underruns, and shrinks back after.
      targetDelay: 0.5,
      lastWaitAt: 0,
      lastGrowAt: 0,
      lastDecayAt: 0,
      push(chunk) {
        if (state.queue.length > 160) state.queue.splice(0, state.queue.length - 160);
        state.queue.push(chunk);
        flushFallback(state);
      },
      cleanup() {
        try { videoEl.removeEventListener('waiting', onWait); } catch { /* ignore */ }
        try { videoEl.playbackRate = 1; } catch { /* ignore */ }
        try { if (mediaSource.readyState === 'open') mediaSource.endOfStream(); } catch { /* ignore */ }
        try { URL.revokeObjectURL(url); } catch { /* ignore */ }
      },
    };
    fallback = state;
    try { videoEl.srcObject = null; } catch { /* ignore */ }
    // Muted from the very first byte so browser autoplay can never leak audio
    // ahead of the first decoded video frame.
    try { videoEl.muted = true; } catch { /* ignore */ }
    videoEl.src = url;
    videoEl.addEventListener('waiting', onWait);
    mediaSource.addEventListener('sourceopen', () => {
      if (closed || fallback !== state) return;
      try {
        state.sourceBuffer = mediaSource.addSourceBuffer('video/webm;codecs="vp8,opus"');
      } catch {
        onStatus?.('unsupported');
        return;
      }
      const sb = state.sourceBuffer;
      sb.addEventListener('error', () => {
        if (closed || fallback !== state) return;
        reportHostDiag(postId, 'viewer-sb-error', {});
        restartFeed('sb-error');
      });
      sb.addEventListener('updateend', () => {
        if (closed || fallback !== state) return;
        try {
          const buffered = sb.buffered;
          if (buffered.length) {
            const start = buffered.start(0);
            const end = buffered.end(buffered.length - 1);
            const span = end - start;
            const primeSpan = Math.min(state.targetDelay, 0.22);
            if (!state.primed) {
              if (span >= primeSpan) {
                state.primed = true;
                state.primedAt = Date.now();
                const target = Math.max(start, end - state.targetDelay);
                armFrameGate();
                try { videoEl.currentTime = target; } catch { /* ignore */ }
                tryPlay();
                onStatus?.('connecting');
              }
            } else {
              const nowTick = Date.now();
              // Cushion grew for a rough network; ease it back toward the live edge
              // once things have been steady for a while so delay stays low.
              if (state.targetDelay > 0.5 && nowTick - state.lastWaitAt > 7000 && nowTick - state.lastDecayAt > 7000) {
                state.lastDecayAt = nowTick;
                state.targetDelay = Math.max(0.5, state.targetDelay - 0.1);
              }
              const ahead = end - videoEl.currentTime;
              if (videoEl.currentTime < start - 0.15) {
                try { videoEl.currentTime = Math.max(start, end - state.targetDelay); } catch { /* ignore */ }
              } else if (ahead > state.targetDelay + 1.5) {
                // Too far behind (bursty upload or throttled tab): jump to live edge.
                try { videoEl.currentTime = Math.max(start, end - state.targetDelay); } catch { /* ignore */ }
              }
              // Gently catch up when the buffer grew (bursty uploads) instead of
              // visibly jumping the picture forward.
              const wantRate = ahead > state.targetDelay + 0.3
                ? Math.min(1.25, 1 + (ahead - state.targetDelay) * 0.09)
                : (ahead < state.targetDelay - 0.4 ? 0.95 : 1);
              if (Math.abs((videoEl.playbackRate || 1) - wantRate) > 0.005) {
                try { videoEl.playbackRate = wantRate; } catch { /* ignore */ }
              }
              if (!sb.updating && end - start > 12) {
                try { sb.remove(0, Math.max(0, end - 6)); } catch { /* ignore */ }
              }
            }
          }
        } catch { /* ignore */ }
        if (state.primed) {
          if (videoEl.paused) tryPlay();
          else if (!frameGateArmed) reportPlaying();
        }
        flushFallback(state);
      });
      flushFallback(state);
    });
  };

  const scheduleFallback = (delay) => {
    if (closed || fallbackTimer || fallback || rtcConnected || !canMse) return;
    const wait = delay ?? (canRtc ? 250 : 60);
    fallbackTimer = window.setTimeout(() => {
      fallbackTimer = null;
      if (!closed && !fallback && !rtcConnected) startFallback();
    }, wait);
  };

  const ingestChunk = (chunk, fromHttpFeed = false) => {
    if (closed || endedByServer || !chunk?.length || rtcConnected) return;
    if (httpFeedActive && !fromHttpFeed) return;
    const header = looksLikeWebmHeader(chunk);
    if (fallback) {
      if (header) {
        // Host recorder restarted and sent a fresh WebM init segment; rebuild MSE
        // input from this header instead of corrupting the current SourceBuffer.
        reportHostDiag(postId, 'viewer-auto-restart', {});
        stopFallback(true);
        try { videoEl.srcObject = null; } catch { /* ignore */ }
        earlyBinary.length = 0;
        earlyBinary.push(chunk);
        stallStage = 0;
        lastProgressAt = Date.now();
        lastProgressTime = -1;
        onStatus?.('connecting');
        scheduleFallback(0);
        return;
      }
      fallback.push(chunk);
      return;
    }
    if (header && earlyBinary.length) earlyBinary.length = 0;
    earlyBinary.push(chunk);
    if (earlyBinary.length > MAX_EARLY_CHUNKS) earlyBinary.splice(1, 1);
    if (!rtcConnected) scheduleFallback();
  };

  const activateRtc = (entry) => {
    if (closed || rtcEntry !== entry || !entry.remoteStream) return;
    rtcConnected = true;
    if (fallbackTimer) { window.clearTimeout(fallbackTimer); fallbackTimer = null; }
    stopHttpFeed();
    clearFrameGate(false);
    if (fallback) {
      const state = fallback;
      fallback = null;
      try { state.cleanup(); } catch { /* ignore */ }
    }
    earlyBinary.length = 0;
    try { videoEl.removeAttribute('src'); videoEl.load?.(); } catch { /* ignore */ }
    try { videoEl.muted = true; } catch { /* ignore */ }
    if (videoEl.srcObject !== entry.remoteStream) videoEl.srcObject = entry.remoteStream;
    if (entry.pc) tuneLowLatency(entry.pc, videoEl);
    // WebRTC audio can arrive before the first remote video keyframe — same
    // frame gate as the relay path so sound only starts with visible video.
    const hasVideoTrack = entry.remoteStream.getVideoTracks?.().some((track) => track.readyState === 'live');
    if (hasVideoTrack) armFrameGate();
    else { try { videoEl.muted = false; } catch { /* ignore */ } }
    tryPlay();
  };

  const dropRtc = (entry) => {
    if (rtcEntry !== entry) return;
    cleanupRtc();
    if (closed) return;
    if (fallback) {
      reportPlaying();
      return;
    }
    if (earlyBinary.length) startFallback();
    else {
      scheduleFallback(0);
      startHttpFeed();
    }
    if (!fallback) onStatus?.('connecting');
  };

  const acceptOffer = async (data) => {
    if (closed || !canRtc) return;
    applyStreamMeta(data.streams);
    const reusable = Boolean(data.renegotiate) && pc && rtcEntry
      && pc.connectionState !== 'failed' && pc.connectionState !== 'closed';
    if (!reusable) {
      cleanupRtc();
      cohostStreams.clear();
      notifyCohosts();
      const nextPc = new RTCPeerConnection(RTC_CONFIG);
      pc = nextPc;
      const entry = { pc: nextPc, remoteStream: null, disposeTimer: null };
      rtcEntry = entry;
      nextPc.onicecandidate = (event) => {
        if (event.candidate) sendSignal({ kind: 'ice', candidate: event.candidate });
      };
      nextPc.ontrack = (event) => {
        if (rtcEntry !== entry) return;
        const remote = (event.streams && event.streams[0]) || new MediaStream([event.track]);
        const meta = streamMeta.find((m) => m.id === remote.id);
        const isCohost = meta?.role === 'cohost' || (!meta && cohostStreams.has(remote.id));
        if (isCohost) {
          cohostStreams.set(remote.id, { userId: meta?.userId || remote.id, stream: remote });
          notifyCohosts();
          return;
        }
        entry.remoteStream = remote;
        if (nextPc.connectionState === 'connected'
          || nextPc.iceConnectionState === 'connected'
          || nextPc.iceConnectionState === 'completed') {
          activateRtc(entry);
        }
      };
      nextPc.onconnectionstatechange = () => {
        if (rtcEntry !== entry) return;
        const state = nextPc.connectionState;
        if (state === 'connected') {
          if (entry.remoteStream) activateRtc(entry);
        } else if (state === 'failed' || state === 'closed') {
          dropRtc(entry);
        } else if (state === 'disconnected' && !entry.disposeTimer) {
          entry.disposeTimer = window.setTimeout(() => {
            entry.disposeTimer = null;
            if (rtcEntry === entry && nextPc.connectionState === 'disconnected') dropRtc(entry);
          }, 2500);
        }
      };
      nextPc.oniceconnectionstatechange = () => {
        if (rtcEntry !== entry) return;
        const ice = nextPc.iceConnectionState;
        if (ice === 'connected' || ice === 'completed') {
          if (entry.remoteStream) activateRtc(entry);
        } else if (ice === 'failed') {
          dropRtc(entry);
        }
      };
    }
    const entry = rtcEntry;
    const activePc = pc;
    if (!entry || !activePc) return;
    try {
      await activePc.setRemoteDescription({ type: 'offer', sdp: data.sdp });
      for (const candidate of pendingIce.splice(0)) activePc.addIceCandidate(candidate).catch(() => {});
      const answer = await activePc.createAnswer();
      await activePc.setLocalDescription(answer);
      sendSignal({ kind: 'answer', sdp: activePc.localDescription.sdp });
    } catch {
      if (rtcEntry === entry) dropRtc(entry);
    }
  };

  const handleMessage = (event) => {
    if (closed) return;
    if (typeof event.data === 'string') {
      let msg;
      try { msg = JSON.parse(event.data); } catch { return; }
      if (msg.type === 'joined') {
        if (!rtcConnected && !fallback) onStatus?.(msg.live ? 'connecting' : 'waiting');
      } else if (msg.type === 'live') {
        if (!rtcConnected && !fallback) onStatus?.('connecting');
        scheduleFallback();
      } else if (msg.type === 'signal') {
        const data = msg.data || {};
        if (data.kind === 'offer') acceptOffer(data);
        else if (data.kind === 'ice' && data.candidate) {
          if (pc && pc.remoteDescription) pc.addIceCandidate(data.candidate).catch(() => {});
          else pendingIce.push(data.candidate);
        }
      } else if (msg.type === 'race') {
        try { handlers.onRace?.(msg.race); } catch { /* ignore */ }
      } else if (msg.type === 'like') {
        try { handlers.onLike?.(Number(msg.likes) || 0); } catch { /* ignore */ }
      } else if (msg.type === 'message') {
        try { handlers.onMessage?.(msg.message); } catch { /* ignore */ }
      } else if (msg.type === 'gift') {
        try { handlers.onGift?.(msg.gift); } catch { /* ignore */ }
      } else if (msg.type === 'challenge') {
        try { handlers.onChallenge?.(msg.challenge || null); } catch { /* ignore */ }
      } else if (msg.type === 'viewers') {
        try { handlers.onViewers?.(Number(msg.viewers) || 0); } catch { /* ignore */ }
      } else if (msg.type === 'stream-restart') {
        softResetFallback('server-restart');
      } else if (msg.type === 'host-offline') {
        cleanupRtc();
        earlyBinary.length = 0;
        stopFallback(true);
        try { videoEl.srcObject = null; } catch { /* ignore */ }
        onStatus?.('waiting');
      } else if (msg.type === 'ended') {
        endedByServer = true;
        onStatus?.('ended');
        cleanup();
      }
      return;
    }
    if (httpFeedActive) return;
    ingestChunk(new Uint8Array(event.data));
  };

  let wsBindSeq = 0;
  const bindSocket = async () => {
    if (closed || endedByServer) return;
    const seq = ++wsBindSeq;
    let url;
    try {
      url = await relayUrl(postId, 'viewer');
    } catch {
      if (!closed && !endedByServer && seq === wsBindSeq) {
        startHttpFeed();
        reconnectTimer = window.setTimeout(bindSocket, httpAbort ? 15000 : 1500);
      }
      return;
    }
    if (closed || endedByServer || seq !== wsBindSeq) return;
    ws = new WebSocket(url);
    ws.binaryType = 'arraybuffer';
    if (wsOpenTimer) window.clearTimeout(wsOpenTimer);
    wsOpenTimer = window.setTimeout(() => {
      wsOpenTimer = null;
      if (!closed && !endedByServer && ws && ws.readyState !== 1) startHttpFeed();
    }, 3000);
    ws.onopen = () => {
      if (wsOpenTimer) { window.clearTimeout(wsOpenTimer); wsOpenTimer = null; }
      wsOpenedOnce = true;
      // If the HTTP relay is already feeding the player, keep it smooth and use
      // this socket only for signaling (WebRTC offers). Switching media source
      // mid-stream caused the visible "atak atak" restarts.
      if (httpFeedActive || fallback) return;
      stopHttpFeed();
      usedHttpFeed = false;
    };
    ws.onmessage = handleMessage;
    ws.onerror = () => {
      if (!closed && !endedByServer && !fallback && !httpFeedActive) startHttpFeed();
    };
    ws.onclose = () => {
      if (closed || endedByServer) return;
      if (wsOpenTimer) { window.clearTimeout(wsOpenTimer); wsOpenTimer = null; }
      startHttpFeed();
      if (!rtcConnected && !fallback) onStatus?.('connecting');
      reconnectTimer = window.setTimeout(bindSocket, httpAbort ? 15000 : 1500);
    };
  };
  const tickWatchdog = () => {
    if (closed || endedByServer) return;
    emitStats();
    const now = Date.now();
    const active = Boolean((rtcConnected && videoEl.srcObject) || fallback);
    if (!active || videoEl.paused || document.visibilityState === 'hidden') {
      lastProgressAt = now;
      lastProgressTime = videoEl.currentTime || 0;
      return;
    }
    const t = videoEl.currentTime || 0;
    if (t > lastProgressTime + 0.03) {
      lastProgressTime = t;
      lastProgressAt = now;
      stallStage = 0;
      return;
    }
    const limit = fallback && (!fallback.primed || frameGateArmed) ? 8000 : 3800;
    if (now - lastProgressAt < limit) return;
    if (rtcConnected) {
      reportHostDiag(postId, 'viewer-stall-rtc', {});
      cleanupRtc();
      onStatus?.('connecting');
      lastProgressAt = now;
      lastProgressTime = -1;
      stallStage = 0;
      startHttpFeed();
      return;
    }
    if (stallStage === 0) {
      stallStage = 1;
      try {
        const sb = fallback?.sourceBuffer;
        if (sb && sb.buffered.length) {
          const end = sb.buffered.end(sb.buffered.length - 1);
          if (end - t > 0.4) {
            videoEl.currentTime = Math.max(0, end - (fallback.targetDelay || 0.5));
            tryPlay();
            lastProgressAt = now;
            reportHostDiag(postId, 'viewer-stall-seek', { ahead: Math.round((end - t) * 10) / 10 });
            return;
          }
        }
      } catch { /* ignore */ }
    }
    lastProgressAt = now;
    lastProgressTime = -1;
    stallStage = 0;
    restartFeed('stall');
  };
  const onOnline = () => {
    if (closed || endedByServer) return;
    if (!rtcConnected && !fallback) {
      stopHttpFeed();
      if (reconnectTimer) { window.clearTimeout(reconnectTimer); reconnectTimer = null; }
      try { ws?.close(); } catch { /* ignore */ }
      bindSocket();
    } else {
      startHttpFeed();
    }
  };
  window.addEventListener('online', onOnline);
  watchdogTimer = window.setInterval(tickWatchdog, 1000);
  bindSocket();

  const cleanup = () => {
    if (closed) return;
    closed = true;
    window.removeEventListener('online', onOnline);
    if (watchdogTimer) { window.clearInterval(watchdogTimer); watchdogTimer = null; }
    if (fallbackTimer) window.clearTimeout(fallbackTimer);
    if (reconnectTimer) window.clearTimeout(reconnectTimer);
    if (wsOpenTimer) window.clearTimeout(wsOpenTimer);
    stopHttpFeed();
    cleanupRtc();
    clearFrameGate(false);
    try { ws?.close(); } catch { /* ignore */ }
    stopFallback(false);
    cohostStreams.clear();
    notifyCohosts();
    try { videoEl.removeEventListener('playing', onPlaying); } catch { /* ignore */ }
    try { videoEl.removeEventListener('error', onVideoError); } catch { /* ignore */ }
    try { videoEl.srcObject = null; videoEl.removeAttribute('src'); } catch { /* ignore */ }
  };

  return { cleanup, enableSound, retry: () => restartFeed('manual') };
}

// Real-time cohost studio: two-way WebRTC call with the host.
// cohost -> host: local camera+mic; host -> cohost: host camera+mic (video call).
export function startCohostCall({ postId, localStream, remoteVideoEl, onStatus, onRace }) {
  const canRtc = typeof RTCPeerConnection !== 'undefined';
  if (!canRtc) {
    onStatus?.('unsupported');
    return {
      cleanup() {}, enableSound() {}, replaceLocalStream() {}, hasOutgoing: () => false,
    };
  }
  let closed = false;
  let ws = null;
  let reconnectTimer = null;
  let endedByServer = false;
  let currentStream = localStream;
  let hostOnline = false;
  let inPc = null;
  let outPc = null;
  let outTimer = null;
  const inIce = [];
  const outIce = [];

  const sendSignal = (data) => {
    if (ws && ws.readyState === 1) {
      try { ws.send(JSON.stringify({ type: 'signal', to: 'host', data })); } catch { /* ignore */ }
    }
  };

  const tryPlayRemote = () => {
    if (!remoteVideoEl) { onStatus?.('live'); return; }
    try { remoteVideoEl.muted = false; } catch { /* ignore */ }
    let p;
    try { p = remoteVideoEl.play?.(); } catch { p = null; }
    if (!p || !p.then) { onStatus?.('live'); return; }
    p.then(() => onStatus?.('live')).catch(() => {
      try { remoteVideoEl.muted = true; } catch { /* ignore */ }
      let p2;
      try { p2 = remoteVideoEl.play?.(); } catch { p2 = null; }
      if (p2 && p2.then) p2.then(() => onStatus?.('muted')).catch(() => onStatus?.('tap'));
      else onStatus?.('muted');
    });
  };

  const enableSound = () => {
    if (!remoteVideoEl) return;
    try { remoteVideoEl.muted = false; } catch { /* ignore */ }
    let p;
    try { p = remoteVideoEl.play?.(); } catch { p = null; }
    if (!p || !p.then) { onStatus?.('live'); return; }
    p.then(() => onStatus?.('live')).catch(() => onStatus?.('tap'));
  };

  const closeIn = () => {
    if (inPc) {
      try {
        inPc.onicecandidate = null;
        inPc.ontrack = null;
        inPc.onconnectionstatechange = null;
        inPc.close();
      } catch { /* ignore */ }
      inPc = null;
    }
    inIce.length = 0;
  };

  const closeOut = () => {
    if (outTimer) { window.clearTimeout(outTimer); outTimer = null; }
    if (outPc) {
      try {
        outPc.onicecandidate = null;
        outPc.onconnectionstatechange = null;
        outPc.close();
      } catch { /* ignore */ }
      outPc = null;
    }
    outIce.length = 0;
  };

  const ensureOutgoing = async () => {
    if (closed || !hostOnline || outPc || !currentStream) return;
    const pc = new RTCPeerConnection(RTC_CONFIG);
    outPc = pc;
    for (const track of currentStream.getTracks()) {
      try { pc.addTrack(track, currentStream); } catch { /* ignore */ }
    }
    pc.onicecandidate = (event) => {
      if (event.candidate) sendSignal({ kind: 'ice', pc: 'cohost-out', candidate: event.candidate });
    };
    pc.onconnectionstatechange = () => {
      if (outPc !== pc) return;
      if (pc.connectionState === 'failed') {
        closeOut();
        outTimer = window.setTimeout(() => { if (!closed) ensureOutgoing(); }, 1500);
      }
    };
    try {
      const offer = await pc.createOffer();
      await pc.setLocalDescription(offer);
      sendSignal({ kind: 'offer', pc: 'cohost-out', sdp: pc.localDescription.sdp });
    } catch {
      closeOut();
      outTimer = window.setTimeout(() => { if (!closed) ensureOutgoing(); }, 1500);
    }
  };

  const acceptHostOffer = async (sdp) => {
    if (closed) return;
    closeIn();
    const pc = new RTCPeerConnection(RTC_CONFIG);
    inPc = pc;
    pc.onicecandidate = (event) => {
      if (event.candidate) sendSignal({ kind: 'ice', pc: 'host-out', candidate: event.candidate });
    };
    pc.ontrack = (event) => {
      if (inPc !== pc) return;
      const remote = (event.streams && event.streams[0]) || new MediaStream([event.track]);
      tuneLowLatency(pc, remoteVideoEl);
      if (remoteVideoEl && remoteVideoEl.srcObject !== remote) {
        try { remoteVideoEl.removeAttribute('src'); } catch { /* ignore */ }
        remoteVideoEl.srcObject = remote;
        tryPlayRemote();
      } else if (remoteVideoEl?.paused) {
        tryPlayRemote();
      }
    };
    pc.onconnectionstatechange = () => {
      if (inPc !== pc) return;
      if (pc.connectionState === 'failed') {
        closeIn();
        if (!closed) onStatus?.('joining');
      }
    };
    try {
      await pc.setRemoteDescription({ type: 'offer', sdp });
      for (const candidate of inIce.splice(0)) pc.addIceCandidate(candidate).catch(() => {});
      const answer = await pc.createAnswer();
      await pc.setLocalDescription(answer);
      sendSignal({ kind: 'answer', pc: 'host-out', sdp: pc.localDescription.sdp });
    } catch {
      if (inPc === pc) closeIn();
    }
  };

  const handleMessage = (event) => {
    if (closed || typeof event.data !== 'string') return;
    let msg;
    try { msg = JSON.parse(event.data); } catch { return; }
    if (msg.type === 'cohost-ready') {
      hostOnline = Boolean(msg.hostOnline);
      if (hostOnline) {
        onStatus?.('joining');
        ensureOutgoing();
      } else {
        onStatus?.('waiting-host');
      }
    } else if (msg.type === 'host-online') {
      hostOnline = true;
      onStatus?.('joining');
      ensureOutgoing();
    } else if (msg.type === 'host-offline') {
      hostOnline = false;
      closeIn();
      closeOut();
      onStatus?.('waiting-host');
    } else if (msg.type === 'race') {
      try { onRace?.(msg.race); } catch { /* ignore */ }
    } else if (msg.type === 'ended') {
      endedByServer = true;
      onStatus?.('ended');
      cleanup();
    } else if (msg.type === 'signal' && msg.from === 'host') {
      const data = msg.data || {};
      if (data.pc === 'host-out') {
        if (data.kind === 'offer') acceptHostOffer(data.sdp);
        else if (data.kind === 'ice' && data.candidate) {
          if (inPc?.remoteDescription) inPc.addIceCandidate(data.candidate).catch(() => {});
          else inIce.push(data.candidate);
        }
      } else if (data.pc === 'cohost-out') {
        if (data.kind === 'answer' && outPc) {
          const target = outPc;
          target.setRemoteDescription({ type: 'answer', sdp: data.sdp }).then(() => {
            for (const candidate of outIce.splice(0)) target.addIceCandidate(candidate).catch(() => {});
          }).catch(() => {});
        } else if (data.kind === 'ice' && data.candidate) {
          if (outPc?.remoteDescription) outPc.addIceCandidate(data.candidate).catch(() => {});
          else outIce.push(data.candidate);
        }
      }
    }
  };

  let wsBindSeq = 0;
  const bindSocket = async () => {
    if (closed) return;
    const seq = ++wsBindSeq;
    let url;
    try {
      url = await relayUrl(postId, 'cohost');
    } catch {
      if (!closed && seq === wsBindSeq) reconnectTimer = window.setTimeout(bindSocket, 1500);
      return;
    }
    if (closed || seq !== wsBindSeq) return;
    ws = new WebSocket(url);
    ws.binaryType = 'arraybuffer';
    ws.onmessage = handleMessage;
    ws.onerror = () => {};
    ws.onclose = (event) => {
      if (closed || endedByServer) return;
      if (event.code === 4001) {
        onStatus?.('removed');
        cleanup();
        return;
      }
      closeIn();
      closeOut();
      if (!closed) onStatus?.('joining');
      reconnectTimer = window.setTimeout(bindSocket, 1500);
    };
  };
  bindSocket();

  const replaceLocalStream = (nextStream) => {
    currentStream = nextStream;
    if (!outPc) return;
    for (const sender of outPc.getSenders()) {
      const kind = sender.track?.kind;
      if (!kind) continue;
      const nextTrack = kind === 'video' ? nextStream.getVideoTracks()[0] : nextStream.getAudioTracks()[0];
      if (nextTrack) sender.replaceTrack(nextTrack).catch(() => {});
    }
  };

  const cleanup = () => {
    if (closed) return;
    closed = true;
    if (reconnectTimer) window.clearTimeout(reconnectTimer);
    closeIn();
    closeOut();
    try { ws?.close(); } catch { /* ignore */ }
    if (remoteVideoEl) {
      try { remoteVideoEl.srcObject = null; } catch { /* ignore */ }
    }
  };

  return {
    cleanup,
    enableSound,
    replaceLocalStream,
    hasOutgoing: () => Boolean(outPc && outPc.connectionState === 'connected'),
  };
}
