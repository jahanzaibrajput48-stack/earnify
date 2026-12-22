import {
  createContext, useCallback, useContext, useEffect, useMemo, useRef, useState,
} from 'react';
import { api, buildWsUrl } from '../lib/api.js';
import { useApp } from './AppContext.jsx';

const CallContext = createContext(null);

const ICE_SERVERS = [
  { urls: ['stun:stun.l.google.com:19302', 'stun:stun1.l.google.com:19302'] },
  { urls: 'turn:openrelay.metered.ca:80', username: 'openrelayproject', credential: 'openrelayproject' },
  { urls: 'turn:openrelay.metered.ca:443', username: 'openrelayproject', credential: 'openrelayproject' },
  { urls: 'turn:openrelay.metered.ca:443?transport=tcp', username: 'openrelayproject', credential: 'openrelayproject' },
  { urls: 'turns:openrelay.metered.ca:443?transport=tcp', username: 'openrelayproject', credential: 'openrelayproject' },
];

const RING_TIMEOUT_MS = 35000;

function notifyCallUpdated() {
  try { window.dispatchEvent(new CustomEvent('earnify:call-updated')); } catch { /* ignore */ }
}

function formatDuration(totalSeconds) {
  const secs = Math.max(0, Math.floor(Number(totalSeconds) || 0));
  const hours = Math.floor(secs / 3600);
  const mins = Math.floor((secs % 3600) / 60);
  const rest = secs % 60;
  if (hours > 0) return `${hours}:${String(mins).padStart(2, '0')}:${String(rest).padStart(2, '0')}`;
  return `${mins}:${String(rest).padStart(2, '0')}`;
}

function mediaErrorMessage(error, kind) {
  const name = error?.name || '';
  if (name === 'NotAllowedError' || name === 'SecurityError') {
    return `${kind === 'video' ? 'Camera/mic' : 'Mic'} permission deny hui — browser settings se allow karein.`;
  }
  if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
    return kind === 'video' ? 'Camera ya microphone device nahi mila.' : 'Microphone device nahi mila.';
  }
  if (name === 'NotReadableError') return 'Camera/mic kisi aur app me busy hai.';
  return error?.message || 'Media access nahi mil saka.';
}

export function CallProvider({ children }) {
  const { user, toast } = useApp();
  const [incoming, setIncoming] = useState(null);
  const [call, setCall] = useState(null);
  const incomingRef = useRef(null);
  const sessionRef = useRef(null);
  const wsRef = useRef(null);
  const busyRef = useRef(false);
  const toastRef = useRef(toast);
  toastRef.current = toast;

  const sendSignal = useCallback((payload) => {
    const ws = wsRef.current;
    if (!ws || ws.readyState !== 1) return false;
    try {
      ws.send(JSON.stringify(payload));
      return true;
    } catch {
      return false;
    }
  }, []);

  const setIncomingState = useCallback((value) => {
    incomingRef.current = value;
    setIncoming(value);
  }, []);

  const updateCall = useCallback((patch) => {
    setCall((current) => (current ? { ...current, ...patch } : current));
  }, []);

  const cleanupSession = useCallback(() => {
    const session = sessionRef.current;
    sessionRef.current = null;
    if (session) {
      if (session.ringTimer) clearTimeout(session.ringTimer);
      const { pc, localStream } = session;
      if (pc) {
        pc.onicecandidate = null;
        pc.ontrack = null;
        pc.onconnectionstatechange = null;
        try { pc.close(); } catch { /* ignore */ }
      }
      try { localStream?.getTracks().forEach((track) => track.stop()); } catch { /* ignore */ }
    }
    setCall(null);
    notifyCallUpdated();
  }, []);

  const flushCandidates = async (session) => {
    session.remoteReady = true;
    const queued = session.pendingCandidates;
    session.pendingCandidates = [];
    for (const candidate of queued) {
      try { await session.pc.addIceCandidate(candidate); } catch { /* ignore */ }
    }
  };

  const markConnected = (session) => {
    if (sessionRef.current?.callId !== session.callId) return;
    if (!session.startedAt) session.startedAt = Date.now();
    updateCall({ status: 'connected', startedAt: session.startedAt });
  };

  const attachPcHandlers = (session) => {
    const { pc } = session;
    pc.onicecandidate = (event) => {
      if (event.candidate) {
        sendSignal({
          type: 'call:ice',
          callId: session.callId,
          toUserId: session.peer.id,
          candidate: event.candidate,
        });
      }
    };
    pc.ontrack = (event) => {
      if (sessionRef.current?.callId !== session.callId) return;
      if (!session.remoteStream) session.remoteStream = new MediaStream();
      if (event.track && !session.remoteStream.getTracks().some((item) => item.id === event.track.id)) {
        try { session.remoteStream.addTrack(event.track); } catch { /* ignore */ }
      }
      if (!session.startedAt) session.startedAt = Date.now();
      updateCall({ remoteStream: session.remoteStream, status: 'connected', startedAt: session.startedAt });
    };
    pc.onconnectionstatechange = () => {
      if (sessionRef.current?.callId !== session.callId) return;
      if (pc.connectionState === 'connected') {
        markConnected(session);
      } else if (pc.connectionState === 'failed') {
        sendSignal({ type: 'call:hangup', callId: session.callId });
        toastRef.current('Call connection fail ho gayi.', 'error');
        cleanupSession();
      }
    };
  };

  const startCall = useCallback(async (partner, kind = 'voice') => {
    if (busyRef.current) return;
    if (sessionRef.current || incomingRef.current) {
      toastRef.current('Ek call already active hai.', 'info');
      return;
    }
    const ws = wsRef.current;
    if (!ws || ws.readyState !== 1) {
      toastRef.current('Chat connection ready nahi hai — ek second baad try karein.', 'error');
      return;
    }
    if (!navigator.mediaDevices?.getUserMedia) {
      toastRef.current('Is device par voice/video calls support nahi hain.', 'error');
      return;
    }
    if (!partner?.id || !partner?.username) {
      toastRef.current('Partner load nahi hua — dobara try karein.', 'error');
      return;
    }
    busyRef.current = true;
    let localStream = null;
    try {
      localStream = await navigator.mediaDevices.getUserMedia(
        kind === 'video' ? { audio: true, video: { facingMode: 'user' } } : { audio: true, video: false },
      );
    } catch (error) {
      localStream?.getTracks().forEach((track) => track.stop());
      busyRef.current = false;
      toastRef.current(mediaErrorMessage(error, kind), 'error');
      return;
    }

    let created;
    try {
      created = await api.post('/calls', { toUsername: partner.username, kind });
    } catch (error) {
      localStream.getTracks().forEach((track) => track.stop());
      busyRef.current = false;
      toastRef.current(error.message, 'error');
      return;
    }

    const peer = {
      id: partner.id,
      username: partner.username,
      displayName: partner.displayName || `@${partner.username}`,
      avatarUrl: partner.avatarUrl,
      avatarColor: partner.avatarColor,
    };

    if (!created?.call?.online || created.call.status === 'missed') {
      localStream.getTracks().forEach((track) => track.stop());
      busyRef.current = false;
      notifyCallUpdated();
      toastRef.current(`${peer.displayName} online nahi hai — missed call log ho gayi.`, 'info');
      return;
    }

    let pc;
    try {
      pc = new RTCPeerConnection({ iceServers: ICE_SERVERS });
    } catch {
      localStream.getTracks().forEach((track) => track.stop());
      busyRef.current = false;
      toastRef.current('WebRTC is device par supported nahi hai.', 'error');
      return;
    }

    const callId = created.call.id;
    const session = {
      callId,
      pc,
      localStream,
      remoteStream: null,
      pendingCandidates: [],
      remoteReady: false,
      startedAt: null,
      ringTimer: null,
      peer,
      kind,
      outgoing: true,
    };
    sessionRef.current = session;
    attachPcHandlers(session);
    for (const track of localStream.getTracks()) pc.addTrack(track, localStream);

    setCall({
      callId,
      kind,
      peer,
      direction: 'outgoing',
      status: 'calling',
      localStream,
      remoteStream: null,
      muted: false,
      cameraOff: false,
      startedAt: null,
    });

    session.ringTimer = setTimeout(() => {
      if (sessionRef.current?.callId !== callId) return;
      sendSignal({ type: 'call:cancel', callId, reason: 'missed' });
      toastRef.current('Call ka jawab nahi aaya.', 'info');
      cleanupSession();
    }, RING_TIMEOUT_MS);

    try {
      const offer = await pc.createOffer();
      await pc.setLocalDescription(offer);
      const sent = sendSignal({
        type: 'call:offer',
        callId,
        toUserId: peer.id,
        kind,
        sdp: { type: pc.localDescription.type, sdp: pc.localDescription.sdp },
      });
      if (!sent) {
        cleanupSession();
        toastRef.current('Connection chala gaya — call cancel ho gayi.', 'error');
      }
    } catch (error) {
      cleanupSession();
      toastRef.current(error?.message || 'Call start nahi ho saki.', 'error');
    } finally {
      busyRef.current = false;
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cleanupSession, sendSignal, updateCall]);

  const declineCall = useCallback(() => {
    const pending = incomingRef.current;
    if (!pending) return;
    setIncomingState(null);
    sendSignal({ type: 'call:reject', callId: pending.callId });
    notifyCallUpdated();
  }, [sendSignal, setIncomingState]);

  const acceptCall = useCallback(async () => {
    const pending = incomingRef.current;
    if (!pending || busyRef.current) return;
    busyRef.current = true;
    setIncomingState(null);
    if (!navigator.mediaDevices?.getUserMedia) {
      busyRef.current = false;
      sendSignal({ type: 'call:reject', callId: pending.callId });
      toastRef.current('Is device par voice/video calls support nahi hain.', 'error');
      return;
    }
    let localStream = null;
    try {
      localStream = await navigator.mediaDevices.getUserMedia(
        pending.kind === 'video' ? { audio: true, video: { facingMode: 'user' } } : { audio: true, video: false },
      );
    } catch (error) {
      busyRef.current = false;
      sendSignal({ type: 'call:reject', callId: pending.callId });
      toastRef.current(mediaErrorMessage(error, pending.kind), 'error');
      return;
    }
    let pc;
    try {
      pc = new RTCPeerConnection({ iceServers: ICE_SERVERS });
    } catch {
      localStream.getTracks().forEach((track) => track.stop());
      busyRef.current = false;
      sendSignal({ type: 'call:reject', callId: pending.callId });
      toastRef.current('WebRTC is device par supported nahi hai.', 'error');
      return;
    }
    const session = {
      callId: pending.callId,
      pc,
      localStream,
      remoteStream: null,
      pendingCandidates: [],
      remoteReady: false,
      startedAt: null,
      ringTimer: null,
      peer: pending.from,
      kind: pending.kind,
      outgoing: false,
    };
    sessionRef.current = session;
    attachPcHandlers(session);
    for (const track of localStream.getTracks()) pc.addTrack(track, localStream);
    setCall({
      callId: pending.callId,
      kind: pending.kind,
      peer: pending.from,
      direction: 'incoming',
      status: 'connecting',
      localStream,
      remoteStream: null,
      muted: false,
      cameraOff: false,
      startedAt: null,
    });
    try {
      await pc.setRemoteDescription(pending.sdp);
      await flushCandidates(session);
      const answer = await pc.createAnswer();
      await pc.setLocalDescription(answer);
      const sent = sendSignal({
        type: 'call:answer',
        callId: pending.callId,
        toUserId: pending.from.id,
        sdp: { type: pc.localDescription.type, sdp: pc.localDescription.sdp },
      });
      if (!sent) {
        cleanupSession();
        toastRef.current('Connection chala gaya — call end ho gayi.', 'error');
      }
    } catch (error) {
      sendSignal({ type: 'call:hangup', callId: pending.callId });
      cleanupSession();
      toastRef.current(error?.message || 'Call accept nahi ho saki.', 'error');
    } finally {
      busyRef.current = false;
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cleanupSession, sendSignal, setIncomingState]);

  const endCall = useCallback(() => {
    const session = sessionRef.current;
    if (!session) {
      const pending = incomingRef.current;
      if (pending) declineCall();
      return;
    }
    if (session.startedAt) sendSignal({ type: 'call:hangup', callId: session.callId });
    else if (session.outgoing) sendSignal({ type: 'call:cancel', callId: session.callId, reason: 'cancelled' });
    else sendSignal({ type: 'call:reject', callId: session.callId });
    cleanupSession();
  }, [cleanupSession, declineCall, sendSignal]);

  const toggleMute = useCallback(() => {
    const session = sessionRef.current;
    if (!session) return;
    const tracks = session.localStream.getAudioTracks();
    if (!tracks.length) return;
    const nextEnabled = !tracks[0].enabled;
    tracks.forEach((track) => { track.enabled = nextEnabled; });
    updateCall({ muted: !nextEnabled });
  }, [updateCall]);

  const toggleCamera = useCallback(() => {
    const session = sessionRef.current;
    if (!session) return;
    const tracks = session.localStream.getVideoTracks();
    if (!tracks.length) return;
    const nextEnabled = !tracks[0].enabled;
    tracks.forEach((track) => { track.enabled = nextEnabled; });
    updateCall({ cameraOff: !nextEnabled });
  }, [updateCall]);

  const onMessageRef = useRef(null);
  onMessageRef.current = async (msg) => {
    const session = sessionRef.current;
    if (msg.type === 'call:offer') {
      if (session || incomingRef.current) {
        sendSignal({ type: 'call:reject', callId: msg.callId });
        return;
      }
      if (!msg.sdp || !msg.from?.id) return;
      setIncomingState({
        callId: msg.callId,
        kind: msg.kind === 'video' ? 'video' : 'voice',
        from: msg.from,
        sdp: msg.sdp,
      });
      try { navigator.vibrate?.([300, 200, 300]); } catch { /* ignore */ }
      return;
    }
    if (msg.type === 'call:answer') {
      if (!session || session.callId !== msg.callId || !session.outgoing) return;
      try {
        await session.pc.setRemoteDescription(msg.sdp);
        await flushCandidates(session);
        if (session.ringTimer) clearTimeout(session.ringTimer);
        markConnected(session);
      } catch {
        sendSignal({ type: 'call:hangup', callId: msg.callId });
        cleanupSession();
        toastRef.current('Call connect nahi ho saki.', 'error');
      }
      return;
    }
    if (msg.type === 'call:accepted') {
      if (session?.callId === msg.callId && !session.outgoing) {
        if (session.ringTimer) clearTimeout(session.ringTimer);
      }
      return;
    }
    if (msg.type === 'call:ice') {
      if (!session || session.callId !== msg.callId || !msg.candidate) return;
      if (session.remoteReady) {
        try { await session.pc.addIceCandidate(msg.candidate); } catch { /* ignore */ }
      } else {
        session.pendingCandidates.push(msg.candidate);
      }
      return;
    }
    if (msg.type === 'call:unavailable') {
      if (session?.callId === msg.callId) {
        toastRef.current('User is offline.', 'info');
        cleanupSession();
      }
      return;
    }
    if (msg.type === 'call:reject') {
      if (session?.callId === msg.callId) {
        toastRef.current(`${session.peer.displayName || 'User'} ne call decline kar di.`, 'info');
        cleanupSession();
      }
      return;
    }
    if (msg.type === 'call:cancel') {
      if (incomingRef.current?.callId === msg.callId) {
        setIncomingState(null);
        notifyCallUpdated();
        if (msg.reason === 'missed') toastRef.current('Missed call', 'info');
      }
      if (session?.callId === msg.callId && !session.outgoing) cleanupSession();
      return;
    }
    if (msg.type === 'call:ended') {
      if (incomingRef.current?.callId === msg.callId) {
        setIncomingState(null);
        notifyCallUpdated();
      }
      if (session?.callId === msg.callId) {
        const secs = Number(msg.durationSeconds || 0);
        if (msg.status === 'declined') toastRef.current('Call declined', 'info');
        else if (msg.status === 'missed') toastRef.current('Missed call', 'info');
        else if (msg.status === 'cancelled') toastRef.current('Call cancelled', 'info');
        else if (secs > 0) toastRef.current(`Call ended · ${formatDuration(secs)}`, 'info');
        cleanupSession();
      }
    }
  };

  useEffect(() => {
    if (!user?.id) {
      setIncomingState(null);
      if (sessionRef.current) cleanupSession();
      return undefined;
    }
    let disposed = false;
    let retryTimer = null;
    const connect = async () => {
      if (disposed) return;
      let ws;
      try {
        const url = await buildWsUrl('/ws/chat');
        if (disposed) return;
        ws = new WebSocket(url);
      } catch {
        if (!disposed) retryTimer = setTimeout(connect, 3000);
        return;
      }
      wsRef.current = ws;
      ws.onopen = () => {
        if (disposed) {
          try { ws.close(); } catch { /* ignore */ }
          return;
        }
        wsRef.current = ws;
        try { ws.send(JSON.stringify({ type: 'ping' })); } catch { /* ignore */ }
      };
      ws.onmessage = (event) => {
        let msg;
        try { msg = JSON.parse(event.data); } catch { return; }
        if (msg?.type && msg.type !== 'pong' && msg.type !== 'ready') onMessageRef.current?.(msg);
      };
      ws.onclose = () => {
        if (wsRef.current === ws) wsRef.current = null;
        if (!disposed) retryTimer = setTimeout(connect, 3000);
      };
      ws.onerror = () => {
        try { ws.close(); } catch { /* ignore */ }
      };
    };
    connect();
    return () => {
      disposed = true;
      if (retryTimer) clearTimeout(retryTimer);
      const ws = wsRef.current;
      wsRef.current = null;
      if (ws) {
        ws.onclose = null;
        ws.onmessage = null;
        ws.onerror = null;
        try { ws.close(); } catch { /* ignore */ }
      }
    };
  }, [user?.id, cleanupSession, setIncomingState]);

  const value = useMemo(
    () => ({
      incoming,
      call,
      startCall,
      acceptCall,
      declineCall,
      endCall,
      toggleMute,
      toggleCamera,
    }),
    [incoming, call, startCall, acceptCall, declineCall, endCall, toggleMute, toggleCamera],
  );

  return (
    <CallContext.Provider value={value}>
      {children}
    </CallContext.Provider>
  );
}

export function useCall() {
  const context = useContext(CallContext);
  if (!context) throw new Error('useCall must be used inside CallProvider');
  return context;
}
