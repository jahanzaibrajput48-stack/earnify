import { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import {
  ArrowLeft, Camera, LogOut, Mic, MicOff, RefreshCw, Timer, Trophy, Users, Video, VideoOff, Volume2, Zap,
} from 'lucide-react';
import { useApp } from '../context/AppContext.jsx';
import { api } from '../lib/api.js';
import { cx } from '../lib/format.js';
import { openCameraStream } from '../lib/liveCapture.js';
import { startCohostCall } from '../lib/liveStream.js';
import { startLiveGuard } from '../lib/liveGuard.js';

function raceClock(endsAt) {
  const ms = new Date(endsAt).getTime() - Date.now();
  if (ms <= 0) return '00:00';
  const total = Math.floor(ms / 1000);
  return `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`;
}

export function CollabStudio() {
  const { id } = useParams();
  const navigate = useNavigate();
  const { toast } = useApp();
  const remoteRef = useRef(null);
  const localRef = useRef(null);
  const streamRef = useRef(null);
  const ctrlRef = useRef(null);
  const guardRef = useRef(null);
  const mounted = useRef(true);
  const micOnRef = useRef(true);
  const cameraOnRef = useRef(true);
  const flipBusyRef = useRef(false);
  const prevRaceStatus = useRef(null);
  const meRef = useRef(null);

  const [me, setMe] = useState(null);
  const [host, setHost] = useState(null);
  const [blocked, setBlocked] = useState(null);
  const [cameraReady, setCameraReady] = useState(false);
  const [status, setStatus] = useState('starting');
  const [error, setError] = useState(null);
  const [facing, setFacing] = useState('user');
  const [micOn, setMicOn] = useState(true);
  const [cameraOn, setCameraOn] = useState(true);
  const [race, setRace] = useState(null);
  const [raceBusy, setRaceBusy] = useState(false);
  const [, setTick] = useState(0);

  const applyRace = useCallback((nextRace) => {
    const prev = prevRaceStatus.current;
    const nextStatus = nextRace?.status || null;
    if (nextRace && nextStatus === 'active' && prev !== 'active') {
      toast('Gift race started! 🏁 Viewers can send gifts now.', 'info');
    } else if (nextRace && nextStatus === 'completed' && prev !== 'completed') {
      if (nextRace.winnerSide === 'opponent') {
        toast(`🏆 You won! +${nextRace.transferEfy.toFixed(2)} EFY prize added.`, 'success');
      } else if (nextRace.winnerSide === 'host') {
        toast(`You lost the race — ${nextRace.transferEfy.toFixed(2)} EFY went to the host.`, 'info');
      } else {
        toast('Gift race ended in a tie — no transfer.', 'info');
      }
    }
    prevRaceStatus.current = nextStatus;
    setRace(nextRace);
  }, [toast]);

  useEffect(() => {
    mounted.current = true;
    api.get(`/live/${id}/state`)
      .then((data) => {
        if (!mounted.current) return;
        const joined = (data.cohosts || []).some((entry) => entry.user.id === data.me?.id);
        if (!joined) {
          setBlocked('You are not a co-host in this live. Accept the invite from Home first.');
          return;
        }
        if (data.liveEnded) {
          setBlocked('The host’s live has ended.');
          return;
        }
        setMe(data.me);
        meRef.current = data.me;
        setHost(data.post.author);
        prevRaceStatus.current = data.race?.status || null;
        setRace(data.race || null);
      })
      .catch((err) => setBlocked(err.message || 'Live room unavailable'));
    return () => {
      mounted.current = false;
      try { ctrlRef.current?.cleanup?.(); } catch { /* ignore */ }
      ctrlRef.current = null;
      try { guardRef.current?.(); } catch { /* ignore */ }
      guardRef.current = null;
      streamRef.current?.getTracks().forEach((track) => track.stop());
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);

  const attachLocal = useCallback((stream, achievedFacing) => {
    streamRef.current = stream;
    const video = localRef.current;
    if (video) {
      video.srcObject = stream;
      video.play?.().catch(() => {});
    }
    setFacing(achievedFacing);
  }, []);

  const openCamera = useCallback(async (mode) => {
    setError(null);
    try {
      const { stream, facing: achieved } = await openCameraStream(mode);
      if (!mounted.current) {
        stream.getTracks().forEach((track) => track.stop());
        return;
      }
      stream.getAudioTracks().forEach((track) => { track.enabled = micOnRef.current; });
      stream.getVideoTracks().forEach((track) => { track.enabled = cameraOnRef.current; });
      attachLocal(stream, achieved);
      setCameraReady(true);
      setStatus((value) => (value === 'starting' || value === 'error' ? 'ready' : value));
    } catch (err) {
      if (!mounted.current) return;
      setError(err?.name === 'NotAllowedError' || err?.name === 'SecurityError'
        ? 'Camera permission is not allowed. Allow camera/mic in your browser.'
        : 'Camera could not start — try again.');
      setStatus('error');
    }
  }, [attachLocal]);

  useEffect(() => {
    if (!host || !cameraReady && status === 'starting') {
      if (host) openCamera('user');
    }
  }, [host, cameraReady, status, openCamera]);

  // Poll room state (race results + live ended + cohost membership)
  useEffect(() => {
    if (!host) return undefined;
    const timer = window.setInterval(async () => {
      if (document.hidden) return;
      try {
        const data = await api.get(`/live/${id}/state`);
        if (!mounted.current) return;
        if (data.liveEnded) {
          setStatus((current) => (['ended', 'removed'].includes(current) ? current : 'ended'));
          try { ctrlRef.current?.cleanup?.(); } catch { /* ignore */ }
          return;
        }
        const stillCohost = (data.cohosts || []).some((entry) => entry.user.id === meRef.current?.id);
        if (meRef.current && !stillCohost) {
          setStatus('removed');
          try { ctrlRef.current?.cleanup?.(); } catch { /* ignore */ }
          return;
        }
        if (data.race?.id !== race?.id || data.race?.status !== race?.status) {
          applyRace(data.race || null);
        } else if (data.race) {
          setRace(data.race);
          prevRaceStatus.current = data.race.status;
        }
      } catch { /* ignore transient errors */ }
    }, 2500);
    return () => window.clearInterval(timer);
  }, [host, id, race?.id, race?.status, applyRace]);

  // 1s ticker for race countdown
  useEffect(() => {
    if (race?.status !== 'active') return undefined;
    const timer = window.setInterval(() => setTick((value) => value + 1), 1000);
    return () => window.clearInterval(timer);
  }, [race?.status]);

  useEffect(() => {
    if (status === 'ended' || status === 'removed') {
      try { ctrlRef.current?.cleanup?.(); } catch { /* ignore */ }
      ctrlRef.current = null;
      try { guardRef.current?.(); } catch { /* ignore */ }
      guardRef.current = null;
      streamRef.current?.getTracks().forEach((track) => track.stop());
    }
  }, [status]);

  const joinCall = () => {
    if (!streamRef.current || status !== 'ready' || ctrlRef.current) return;
    setStatus('joining');
    ctrlRef.current = startCohostCall({
      postId: String(id),
      localStream: streamRef.current,
      remoteVideoEl: remoteRef.current,
      onStatus: (next) => { if (mounted.current) setStatus(next); },
      onRace: (next) => { if (mounted.current) applyRace(next); },
    });
    try { guardRef.current?.(); } catch { /* ignore */ }
    guardRef.current = startLiveGuard(String(id), streamRef.current, 'cohost');
  };

  const leaveCall = useCallback(async () => {
    try { ctrlRef.current?.cleanup?.(); } catch { /* ignore */ }
    ctrlRef.current = null;
    try { guardRef.current?.(); } catch { /* ignore */ }
    guardRef.current = null;
    streamRef.current?.getTracks().forEach((track) => track.stop());
    try {
      await api.delete(`/live/${id}/cohost`);
    } catch { /* already removed */ }
    toast('You left the collab.', 'info');
    navigate(`/live/${id}`);
  }, [id, navigate, toast]);

  const flipCamera = useCallback(async () => {
    const allowed = ['ready', 'joining', 'live', 'muted', 'tap', 'waiting-host'];
    if (!allowed.includes(status) || flipBusyRef.current) return;
    flipBusyRef.current = true;
    const target = facing === 'user' ? 'environment' : 'user';
    const currentSide = facing;
    const previous = streamRef.current;
    streamRef.current = null;
    // iOS: old camera must be released before opening the other one
    previous?.getTracks().forEach((track) => track.stop());
    try {
      const { stream, facing: achieved } = await openCameraStream(target);
      if (!mounted.current) {
        stream.getTracks().forEach((track) => track.stop());
        return;
      }
      stream.getAudioTracks().forEach((track) => { track.enabled = micOnRef.current; });
      stream.getVideoTracks().forEach((track) => { track.enabled = cameraOnRef.current; });
      ctrlRef.current?.replaceLocalStream?.(stream);
      attachLocal(stream, achieved);
      if (ctrlRef.current) {
        try { guardRef.current?.(); } catch { /* ignore */ }
        guardRef.current = startLiveGuard(String(id), stream, 'cohost');
      }
    } catch {
      if (!mounted.current) return;
      try {
        const { stream, facing: achieved } = await openCameraStream(currentSide);
        stream.getAudioTracks().forEach((track) => { track.enabled = micOnRef.current; });
        stream.getVideoTracks().forEach((track) => { track.enabled = cameraOnRef.current; });
        ctrlRef.current?.replaceLocalStream?.(stream);
        attachLocal(stream, achieved);
        if (ctrlRef.current) {
          try { guardRef.current?.(); } catch { /* ignore */ }
          guardRef.current = startLiveGuard(String(id), stream, 'cohost');
        }
        toast('No second camera found on this device.', 'info');
      } catch {
        toast('Camera flip failed — try again.', 'error');
      }
    } finally {
      flipBusyRef.current = false;
    }
  }, [attachLocal, facing, status, toast]);

  const toggleMic = () => {
    const next = !micOn;
    micOnRef.current = next;
    setMicOn(next);
    streamRef.current?.getAudioTracks().forEach((track) => { track.enabled = next; });
  };

  const toggleCamera = () => {
    const next = !cameraOn;
    cameraOnRef.current = next;
    setCameraOn(next);
    streamRef.current?.getVideoTracks().forEach((track) => { track.enabled = next; });
  };

  const respondRace = async (action) => {
    if (raceBusy) return;
    setRaceBusy(true);
    try {
      const res = await api.post(`/live/${id}/race/${action}`);
      applyRace(res.race ?? null);
      if (action === 'accept') toast('Gift race accepted — viewers can send gifts now! 🔥', 'success');
    } catch (err) {
      toast(err.message, 'error');
    } finally {
      setRaceBusy(false);
    }
  };

  if (blocked) {
    return (
      <div className="go-live go-live-blocked">
        <div className="gl-error-card">
          <Users size={26} />
          <strong>Collab studio</strong>
          <span>{blocked}</span>
          <button type="button" className="btn" onClick={() => navigate(`/live/${id}`)}>Live room</button>
        </div>
      </div>
    );
  }

  const raceActive = race?.status === 'active';
  const racePendingForMe = race?.status === 'pending' && race.opponent?.user?.id === me?.id;
  const raceCompleted = race?.status === 'completed';
  const inCall = ['joining', 'live', 'muted', 'tap', 'waiting-host'].includes(status);
  const showOverlay = !inCall && status !== 'ready' && status !== 'error';

  return (
    <div className="go-live">
      <div className="gl-stage cs-stage">
        <video ref={remoteRef} className="cs-remote" autoPlay playsInline />
        {status === 'muted' && (
          <button
            type="button"
            className="lr-unmute cs-unmute"
            onClick={() => ctrlRef.current?.enableSound?.()}
          >
            <Volume2 size={14} /> Tap for sound
          </button>
        )}
        {status === 'tap' && (
          <button type="button" className="cs-tap" onClick={() => ctrlRef.current?.enableSound?.()}>
            Tap to play the host&apos;s audio
          </button>
        )}
        {status === 'live' && (
          <span className="cs-connected"><span className="gl-live-dot" /> Video call connected</span>
        )}
        <div className="gl-vignette" />
        <video
          ref={localRef}
          className={cx('cs-local', facing === 'user' && 'is-front')}
          autoPlay
          playsInline
          muted
        />
        <span className="cs-local-tag">
          {cameraOn ? (micOn ? 'You' : 'You · muted') : (micOn ? 'You · camera off' : 'You · muted · camera off')}
        </span>

        {showOverlay && (
          <div className="cs-overlay">
            {status === 'starting' && <span>Starting camera…</span>}
            {status === 'joining' && <span>Connecting the video call with the host…</span>}
            {status === 'waiting-host' && <span>The host is offline — waiting to reconnect…</span>}
            {status === 'ended' && (
              <>
                <strong>Live ended</strong>
                <button type="button" className="btn" onClick={() => navigate(`/live/${id}`)}>Live room</button>
              </>
            )}
            {status === 'removed' && (
              <>
                <strong>You were removed as a co-host.</strong>
                <button type="button" className="btn" onClick={() => navigate(`/live/${id}`)}>Live room</button>
              </>
            )}
            {status === 'unsupported' && <span>Video calls are not supported in this browser — use Chrome.</span>}
          </div>
        )}
      </div>

      <header className="gl-top">
        <button type="button" className="gl-icon-btn" onClick={leaveCall} aria-label="Leave collab">
          <ArrowLeft size={18} />
        </button>
        <span className="gl-title">Collab Live</span>
        {['live', 'muted', 'tap'].includes(status) ? (
          <span className="gl-rec"><span className="gl-rec-dot" /> LIVE CALL</span>
        ) : (
          <span className="gl-badge"><span className="gl-live-dot" /> CO-HOST</span>
        )}
      </header>

      <div className="gl-rail">
        <button
          type="button"
          className="gl-rail-btn"
          onClick={flipCamera}
          disabled={!cameraReady || status === 'starting'}
        >
          <span className="gl-rail-icon"><RefreshCw size={18} /></span>
          Flip
        </button>
        <button
          type="button"
          className={cx('gl-rail-btn', !cameraOn && 'is-off')}
          onClick={toggleCamera}
          disabled={!cameraReady || status === 'starting'}
        >
          <span className="gl-rail-icon">{cameraOn ? <Video size={18} /> : <VideoOff size={18} />}</span>
          {cameraOn ? 'Camera on' : 'Camera off'}
        </button>
        <button
          type="button"
          className={cx('gl-rail-btn', !micOn && 'is-off')}
          onClick={toggleMic}
          disabled={status === 'starting'}
        >
          <span className="gl-rail-icon">{micOn ? <Mic size={18} /> : <MicOff size={18} />}</span>
          {micOn ? 'Mic on' : 'Mic off'}
        </button>
        <button type="button" className="gl-rail-btn" onClick={leaveCall}>
          <span className="gl-rail-icon"><LogOut size={18} /></span>
          Leave
        </button>
      </div>

      <div className="gl-bottom">
        <div className="lr-collab-host">
          <Users size={13} />
          <span>{host ? <><strong>@{host.username}</strong> · live video call</> : 'Invite accepted'}</span>
        </div>

        {race?.status === 'pending' && racePendingForMe && (
          <div className="cs-race is-pending">
            <span className="cs-race-title"><Zap size={13} /> Gift Race invite</span>
            <span className="cs-race-sub">
              @{race.host?.user?.username} offered a {race.durationSeconds} sec gifting race — the winner gets 50% of the losing side’s total.
            </span>
            <div className="cs-race-actions">
              <button type="button" className="btn btn-primary" disabled={raceBusy} onClick={() => respondRace('accept')}>
                Accept Race
              </button>
              <button type="button" className="btn ghost" disabled={raceBusy} onClick={() => respondRace('decline')}>
                Decline
              </button>
            </div>
          </div>
        )}
        {race?.status === 'pending' && !racePendingForMe && (
          <div className="cs-race is-pending">
            <span className="cs-race-title"><Zap size={13} /> Gift Race</span>
            <span className="cs-race-sub">Race invite pending — waiting for the opponent to accept…</span>
          </div>
        )}
        {raceActive && (
          <div className="cs-race">
            <div className="cs-race-head">
              <span className="cs-race-title"><Zap size={13} /> Gift Race</span>
              <span className="cs-race-timer"><Timer size={12} /> {raceClock(race.endsAt)}</span>
            </div>
            <div className="cs-race-scores">
              <div className="cs-race-side">
                <strong>@{race.host?.user?.username}</strong>
                <em>{Number(race.host?.score || 0).toFixed(2)} EFY</em>
              </div>
              <span className="cs-race-vs">VS</span>
              <div className="cs-race-side">
                <strong>@{race.opponent?.user?.username}</strong>
                <em>{Number(race.opponent?.score || 0).toFixed(2)} EFY</em>
              </div>
            </div>
          </div>
        )}
        {raceCompleted && (
          <div className="cs-race is-done">
            <span className="cs-race-title"><Trophy size={13} /> Gift Race result</span>
            <span className="cs-race-sub">
              {race.winnerSide === 'tie' || !race.winnerSide
                ? 'Tie — no transfer.'
                : `@${race.winner?.username} won ${race.winnerTotalEfy.toFixed(2)} vs ${race.loserTotalEfy.toFixed(2)} — transfer ${race.transferEfy.toFixed(2)} EFY`}
            </span>
          </div>
        )}

        {status === 'ready' && (
          <button type="button" className="gl-start" onClick={joinCall}>
            <Camera size={18} /> Join Live Call
          </button>
        )}
        {inCall && (
          <span className="gl-note">
            Two-way video call: the host can see and hear you, and you can see the host. Your camera is also shown live to viewers.
          </span>
        )}
        {status === 'starting' && <span className="gl-note">Starting camera…</span>}
      </div>

      {status === 'error' && (
        <div className="gl-error-overlay">
          <div className="gl-error-card">
            <Camera size={26} />
            <strong>Something went wrong</strong>
            <span>{error}</span>
            <div className="gl-error-actions">
              <button type="button" className="btn btn-primary" onClick={() => openCamera(facing)}>Retry camera</button>
              <button type="button" className="btn" onClick={() => navigate(`/live/${id}`)}>Live room</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
