import { useEffect, useRef, useState } from 'react';
import { Mic, MicOff, Phone, PhoneOff, Video, VideoOff } from 'lucide-react';
import { useCall } from '../context/CallContext.jsx';
import { Avatar } from './Avatar.jsx';
import { cx } from '../lib/format.js';

function formatClock(totalSeconds) {
  const secs = Math.max(0, Math.floor(Number(totalSeconds) || 0));
  const mins = Math.floor(secs / 60);
  const rest = secs % 60;
  return `${String(mins).padStart(2, '0')}:${String(rest).padStart(2, '0')}`;
}

export function CallCenter() {
  const {
    incoming, call, acceptCall, declineCall, endCall, toggleMute, toggleCamera,
  } = useCall();
  const remoteRef = useRef(null);
  const localRef = useRef(null);
  const [now, setNow] = useState(Date.now());

  useEffect(() => {
    if (!call?.startedAt) return undefined;
    setNow(Date.now());
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [call?.startedAt]);

  useEffect(() => {
    const node = remoteRef.current;
    if (!node || !call?.remoteStream) return;
    if (node.srcObject !== call.remoteStream) node.srcObject = call.remoteStream;
    node.play?.().catch(() => {});
  }, [call?.callId, call?.remoteStream]);

  useEffect(() => {
    const node = localRef.current;
    if (!node || !call?.localStream) return;
    if (node.srcObject !== call.localStream) node.srcObject = call.localStream;
    node.play?.().catch(() => {});
  }, [call?.callId, call?.localStream]);

  if (!incoming && !call) return null;

  const elapsed = call?.startedAt ? Math.max(0, Math.floor((now - call.startedAt) / 1000)) : 0;

  return (
    <>
      {incoming && (
        <div className="call-overlay call-incoming" role="dialog" aria-modal="true" aria-label="Incoming call">
          <div className="call-incoming-card">
            <div className="call-incoming-ring">
              <Avatar
                src={incoming.from.avatarUrl}
                name={incoming.from.displayName || incoming.from.username}
                color={incoming.from.avatarColor}
                size="xl"
              />
            </div>
            <strong>{incoming.from.displayName || `@${incoming.from.username}`}</strong>
            <span>@{incoming.from.username}</span>
            <span className="call-incoming-kind">
              {incoming.kind === 'video' ? <Video size={13} /> : <Phone size={13} />}
              Incoming {incoming.kind === 'video' ? 'video' : 'voice'} call…
            </span>
            <div className="call-incoming-actions">
              <button type="button" className="call-round-btn decline" onClick={declineCall} aria-label="Decline call">
                <PhoneOff size={22} />
                <span>Decline</span>
              </button>
              <button type="button" className="call-round-btn accept" onClick={acceptCall} aria-label="Accept call">
                {incoming.kind === 'video' ? <Video size={22} /> : <Phone size={22} />}
                <span>Accept</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {call && (
        <div className={cx('call-overlay', 'call-active', call.kind === 'video' ? 'call-video' : 'call-voice')} role="dialog" aria-modal="true" aria-label="Active call">
          <video
            ref={remoteRef}
            autoPlay
            playsInline
            className={cx('call-remote', call.kind === 'voice' && 'call-remote-audio')}
          />

          {call.kind === 'voice' && (
            <div className="call-voice-bg">
              <div className={cx('call-voice-avatar', call.status === 'connected' && 'live')}>
                <Avatar
                  src={call.peer.avatarUrl}
                  name={call.peer.displayName || call.peer.username}
                  color={call.peer.avatarColor}
                  size="2xl"
                />
              </div>
              <strong>{call.peer.displayName || `@${call.peer.username}`}</strong>
              <span>@{call.peer.username}</span>
            </div>
          )}

          <div className="call-top">
            {call.kind === 'video' && (
              <span className="call-peer-name">{call.peer.displayName || `@${call.peer.username}`}</span>
            )}
            <span className={cx('call-status', call.status === 'connected' && 'live')}>
              <span className="call-status-dot" />
              {call.status === 'connected'
                ? formatClock(elapsed)
                : call.status === 'calling'
                  ? 'Ringing…'
                  : 'Connecting…'}
            </span>
          </div>

          {call.kind === 'video' && (
            <video ref={localRef} muted autoPlay playsInline className="call-local" />
          )}

          <div className="call-controls">
            <button
              type="button"
              className={cx('call-ctrl', call.muted && 'off')}
              onClick={toggleMute}
              aria-label={call.muted ? 'Unmute microphone' : 'Mute microphone'}
              title={call.muted ? 'Unmute' : 'Mute'}
            >
              {call.muted ? <MicOff size={20} /> : <Mic size={20} />}
            </button>
            {call.kind === 'video' && (
              <button
                type="button"
                className={cx('call-ctrl', call.cameraOff && 'off')}
                onClick={toggleCamera}
                aria-label={call.cameraOff ? 'Turn camera on' : 'Turn camera off'}
                title={call.cameraOff ? 'Camera on' : 'Camera off'}
              >
                {call.cameraOff ? <VideoOff size={20} /> : <Video size={20} />}
              </button>
            )}
            <button type="button" className="call-ctrl end" onClick={endCall} aria-label="End call" title="End call">
              <PhoneOff size={22} />
            </button>
          </div>
        </div>
      )}
    </>
  );
}
