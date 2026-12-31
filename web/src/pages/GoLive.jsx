import { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  ArrowLeft, Camera, CameraOff, Mic, MicOff, Music, RefreshCw, Radio, X,
} from 'lucide-react';
import { useApp } from '../context/AppContext.jsx';
import { api } from '../lib/api.js';
import { cx } from '../lib/format.js';
import {
  DEFAULT_WALLPAPER, LIVE_ASPECTS, applyCameraQuality, createMicMix, createStageRenderer,
  openCameraStream, openMicStream, resolutionForAspect,
} from '../lib/liveCapture.js';
import { fetchWallpapers, findWallpaper, getCachedWallpapers } from '../lib/wallpapers.js';
import { fetchLenses, findLens, getCachedLenses } from '../lib/lenses.js';
import { liveSession, pickWebmMime, reportHostDiag, startHostBroadcast, initialCaptureShortSide } from '../lib/liveStream.js';

const MUSIC = [
  { key: '', label: 'Off', emoji: '🔇' },
  { key: 'chill', label: 'Chill pad', emoji: '🌙' },
  { key: 'lofi', label: 'Lofi chords', emoji: '🎧' },
  { key: 'hype', label: 'Hype arp', emoji: '⚡' },
];

function clock(value) {  return `${String(Math.floor(value / 60)).padStart(2, '0')}:${String(value % 60).padStart(2, '0')}`;
}

function buildMusic(ctx, kind) {
  const bus = ctx.createGain();
  bus.gain.value = kind === 'hype' ? 0.5 : 0.6;
  bus.connect(ctx.destination);
  const nodes = [];
  let timer = null;

  if (kind === 'chill' || kind === 'lofi') {
    const freqs = kind === 'chill' ? [261.63, 329.63, 392.0] : [220.0, 261.63, 329.63, 392.0];
    freqs.forEach((freq, index) => {
      const osc = ctx.createOscillator();
      osc.type = kind === 'chill' ? 'sine' : 'triangle';
      osc.frequency.value = freq;
      const gain = ctx.createGain();
      gain.gain.value = 0.05;
      const lfo = ctx.createOscillator();
      lfo.frequency.value = 0.07 + index * 0.03;
      const lfoGain = ctx.createGain();
      lfoGain.gain.value = 0.02;
      lfo.connect(lfoGain).connect(gain.gain);
      osc.connect(gain).connect(bus);
      osc.start();
      lfo.start();
      nodes.push(osc, lfo);
    });
  } else if (kind === 'hype') {
    const pattern = [523.25, 659.25, 783.99, 659.25];
    let step = 0;
    timer = window.setInterval(() => {
      const osc = ctx.createOscillator();
      osc.type = 'square';
      osc.frequency.value = pattern[step % pattern.length];
      const gain = ctx.createGain();
      gain.gain.setValueAtTime(0.0001, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.14, ctx.currentTime + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + 0.22);
      osc.connect(gain).connect(bus);
      osc.start();
      osc.stop(ctx.currentTime + 0.24);
      step += 1;
    }, 260);
  }

  return {
    bus,
    stop() {
      if (timer) window.clearInterval(timer);
      nodes.forEach((node) => {
        try { node.stop(); } catch { /* already stopped */ }
      });
      try { bus.disconnect(); } catch { /* ignore */ }
    },
  };
}

export function GoLive() {
  const navigate = useNavigate();
  const { toast, user, platform, isAdmin } = useApp();
  const liveMode = platform?.liveAccessMode || 'auto';
  const cameraAllowed = platform?.liveCameraEnabled !== false;
  const micAllowed = platform?.liveMicEnabled !== false;
  const canGoLive = Boolean(isAdmin || (user?.role && user.role !== 'USER'))
    || (liveMode !== 'stop' && Boolean(user?.monetizationVerified));
  const videoRef = useRef(null);
  const previewRef = useRef(null);
  const streamRef = useRef(null);
  const rendererRef = useRef(null);
  const audioCtxRef = useRef(null);
  const micMixRef = useRef(null);
  const musicRef = useRef(null);
  const tickRef = useRef(null);
  const mounted = useRef(true);
  const micOnRef = useRef(micAllowed);
  const facingRef = useRef('user');
  const ratioRef = useRef('9:16');
  const cameraOnRef = useRef(cameraAllowed);
  const wallpaperRef = useRef(findWallpaper(getCachedWallpapers(), DEFAULT_WALLPAPER).key || DEFAULT_WALLPAPER);
  const cameraBusyRef = useRef(false);
  const flipBusyRef = useRef(false);

  const [status, setStatus] = useState('starting');
  const [cameraReady, setCameraReady] = useState(false);
  const [error, setError] = useState(null);
  const [facing, setFacing] = useState('user');
  const [ratio, setRatio] = useState('9:16');
  const [cameraOn, setCameraOn] = useState(cameraAllowed);
  const [cameraBusy, setCameraBusy] = useState(false);
  const [wallpaper, setWallpaper] = useState(() => findWallpaper(getCachedWallpapers(), DEFAULT_WALLPAPER).key || DEFAULT_WALLPAPER);
  const [wallpapers, setWallpapers] = useState(() => getCachedWallpapers());
  const [filter, setFilter] = useState('');
  const [micOn, setMicOn] = useState(micAllowed);
  const [music, setMusic] = useState('');
  const [musicOpen, setMusicOpen] = useState(false);
  const [caption, setCaption] = useState('');
  const [count, setCount] = useState(3);
  const [seconds, setSeconds] = useState(0);
  const [lenses, setLenses] = useState(() => getCachedLenses());
  const lens = findLens(lenses, filter);

  useEffect(() => {
    let alive = true;
    fetchLenses().then((list) => {
      if (alive) setLenses(list);
    }).catch(() => {});
    fetchWallpapers().then((list) => {
      if (!alive) return;
      setWallpapers(list);
      rendererRef.current?.setWallpapers(list);
      if (!list.some((item) => item.key === wallpaperRef.current)) {
        const nextKey = list[0]?.key || DEFAULT_WALLPAPER;
        wallpaperRef.current = nextKey;
        setWallpaper(nextKey);
        rendererRef.current?.setWallpaper(nextKey);
      }
    }).catch(() => {});
    return () => { alive = false; };
  }, []);

  const stopMusic = useCallback(() => {
    musicRef.current?.stop();
    musicRef.current = null;
  }, []);

  const applyStream = useCallback((nextStream, achievedFacing) => {
    const video = videoRef.current;
    if (video) {
      video.srcObject = nextStream;
      video.play?.().catch(() => {});
    }
    streamRef.current = nextStream;
    facingRef.current = achievedFacing;
    if (mounted.current) setFacing(achievedFacing);
    if (micMixRef.current) {
      micMixRef.current.attach(nextStream);
      micMixRef.current.setEnabled(micOnRef.current);
    }
  }, []);

  const openCamera = useCallback(async (mode, aspect) => {
    setError(null);
    if (!cameraAllowed) {
      try {
        const voiceStream = micAllowed ? await openMicStream() : new MediaStream();
        if (!mounted.current) {
          voiceStream.getTracks().forEach((track) => track.stop());
          return;
        }
        applyStream(voiceStream, facingRef.current);
        cameraOnRef.current = false;
        setCameraOn(false);
        rendererRef.current?.setCameraOn(false);
        setCameraReady(true);
        setStatus((value) => (value === 'starting' || value === 'error' ? 'ready' : value));
        toast(micAllowed ? 'Camera is off (set by admin). Voice live with wallpaper is ready.' : 'Camera and microphone are off (set by admin). Wallpaper live is ready.', 'info');
        return;
      } catch {
        if (!mounted.current) return;
        setError('Microphone is unavailable. Tap Retry.');
        setStatus('error');
        return;
      }
    }
    try {
      const { stream, facing: achieved } = await openCameraStream(mode, aspect || ratioRef.current);
      if (!mounted.current) {
        stream.getTracks().forEach((track) => track.stop());
        return;
      }
      applyStream(stream, achieved);
      cameraOnRef.current = true;
      setCameraOn(true);
      rendererRef.current?.setCameraOn(true);
      setCameraReady(true);
      setStatus((value) => (value === 'starting' || value === 'error' ? 'ready' : value));
    } catch (err) {
      if (!mounted.current) return;
      // No camera (or permission blocked): keep going with voice-only live + wallpapers.
      try {
        const micStream = micAllowed ? await openMicStream() : new MediaStream();
        if (!mounted.current) {
          micStream.getTracks().forEach((track) => track.stop());
          return;
        }
        applyStream(micStream, facingRef.current);
        cameraOnRef.current = false;
        setCameraOn(false);
        rendererRef.current?.setCameraOn(false);
        setCameraReady(true);
        setStatus((value) => (value === 'starting' || value === 'error' ? 'ready' : value));
        toast(micAllowed ? 'Camera is off. Voice live with wallpaper is ready.' : 'Camera and microphone are off. Wallpaper live is ready.', 'info');
        return;
      } catch { /* microphone also blocked — show the error below */ }
      const denied = err?.name === 'NotAllowedError' || err?.name === 'SecurityError';
      setError(denied
        ? 'Camera and microphone access are blocked. Allow them in your browser and tap Retry.'
        : 'Camera could not start and microphone is unavailable. Tap Retry.');
      setStatus('error');
    }
  }, [applyStream, cameraAllowed, micAllowed, toast]);

  // Switches between camera live and voice-only live (wallpaper) without touching
  // the canvas track, so the broadcast keeps running smoothly for viewers.
  const setCameraMode = useCallback(async (nextOn) => {
    const wantOn = Boolean(nextOn);
    if (cameraBusyRef.current) return cameraOnRef.current;
    if (wantOn && !cameraAllowed) {
      toast('Camera is disabled by admin right now.', 'info');
      return cameraOnRef.current;
    }
    if (wantOn === cameraOnRef.current) return cameraOnRef.current;
    cameraBusyRef.current = true;
    if (mounted.current) setCameraBusy(true);
    try {
      if (!wantOn) {
        let micStream;
        try {
          micStream = micAllowed ? await openMicStream() : new MediaStream();
        } catch {
          throw new Error('Allow microphone access to switch to voice live.');
        }
        if (!mounted.current && !liveSession.active) {
          micStream.getTracks().forEach((track) => track.stop());
          return cameraOnRef.current;
        }
        const old = streamRef.current;
        applyStream(micStream, facingRef.current);
        cameraOnRef.current = false;
        if (mounted.current) setCameraOn(false);
        rendererRef.current?.setCameraOn(false);
        old?.getTracks().forEach((track) => { try { track.stop(); } catch { /* ignore */ } });
        return false;
      }
      let opened;
      try {
        opened = await openCameraStream(facingRef.current, ratioRef.current);
      } catch {
        throw new Error('Camera is not available on this device.');
      }
      if (!mounted.current && !liveSession.active) {
        opened.stream.getTracks().forEach((track) => track.stop());
        return cameraOnRef.current;
      }
      const old = streamRef.current;
      applyStream(opened.stream, opened.facing);
      cameraOnRef.current = true;
      if (mounted.current) setCameraOn(true);
      rendererRef.current?.setCameraOn(true);
      old?.getTracks().forEach((track) => { try { track.stop(); } catch { /* ignore */ } });
      return true;
    } finally {
      cameraBusyRef.current = false;
      if (mounted.current) setCameraBusy(false);
      if (liveSession.active) {
        try { window.dispatchEvent(new CustomEvent('earnify:host-stream', { detail: {} })); } catch { /* ignore */ }
      }
    }
  }, [applyStream, cameraAllowed, micAllowed, toast]);

  const toggleCamera = useCallback(async () => {
    if (!cameraAllowed) {
      toast('Camera is disabled by admin right now.', 'info');
      return;
    }
    if (!['ready', 'countdown'].includes(status) || cameraBusyRef.current) return;
    if (!cameraOnRef.current) {
      // Turning the camera on needs permission; voice→camera can happen any time before live starts.
    }
    try {
      await setCameraMode(!cameraOnRef.current);
    } catch (err) {
      toast(err?.message || 'Camera could not switch.', 'error');
    }
  }, [cameraAllowed, setCameraMode, status, toast]);

  const selectWallpaper = useCallback((key) => {
    const next = key || wallpapers[0]?.key || DEFAULT_WALLPAPER;
    wallpaperRef.current = next;
    setWallpaper(next);
    rendererRef.current?.setWallpaper(next);
    if (liveSession.active) {
      try { window.dispatchEvent(new CustomEvent('earnify:host-stream', { detail: {} })); } catch { /* ignore */ }
    }
  }, [wallpapers]);

  useEffect(() => {
    ratioRef.current = ratio;
  }, [ratio]);

  useEffect(() => {
    mounted.current = true;
    openCamera('user', '9:16');
    return () => {
      mounted.current = false;
      if (tickRef.current) window.clearInterval(tickRef.current);
      if (liveSession.active) return; // stream migrated to the live room
      rendererRef.current?.stop();
      micMixRef.current?.stop();
      stopMusic();
      streamRef.current?.getTracks().forEach((track) => track.stop());
      audioCtxRef.current?.close().catch(() => {});
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!cameraReady || !videoRef.current || !previewRef.current) return undefined;
    const renderer = createStageRenderer(videoRef.current, previewRef.current, ratio, {
      shortSide: initialCaptureShortSide(),
      lens,
      cameraOn: cameraOnRef.current,
      wallpaper: wallpaperRef.current,
      wallpapers,
    });
    rendererRef.current = renderer;
    return () => {
      if (liveSession.active) return; // canvases keep feeding the live stream
      renderer.stop();
      if (rendererRef.current === renderer) rendererRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cameraReady, ratio]);

  useEffect(() => {
    rendererRef.current?.setLens(lens);
  }, [lens]);

  useEffect(() => {
    rendererRef.current?.setWallpapers(wallpapers);
  }, [wallpapers]);

  useEffect(() => {
    if (!cameraAllowed && cameraOnRef.current && ['ready', 'countdown'].includes(status)) {
      setCameraMode(false).catch(() => {});
    }
  }, [cameraAllowed, status, setCameraMode]);

  useEffect(() => {
    if (micAllowed) return;
    micOnRef.current = false;
    if (mounted.current) setMicOn(false);
    micMixRef.current?.setEnabled(false);
  }, [micAllowed]);

  useEffect(() => {
    if (!cameraReady) return;
    const current = streamRef.current;
    if (current && cameraOnRef.current) applyCameraQuality(current, ratio);
  }, [cameraReady, ratio]);

  const ensureAudioCtx = () => {
    if (!audioCtxRef.current) {
      const Ctx = window.AudioContext || window.webkitAudioContext;
      if (!Ctx) return null;
      audioCtxRef.current = new Ctx();
    }
    if (audioCtxRef.current.state === 'suspended') audioCtxRef.current.resume().catch(() => {});
    return audioCtxRef.current;
  };

  const applyMusic = (kind) => {
    const ctx = ensureAudioCtx();
    stopMusic();
    setMusic(kind);
    setMusicOpen(false);
    if (!kind || !ctx) return;
    musicRef.current = buildMusic(ctx, kind);
  };

  const flipCamera = useCallback(async () => {
    if (!cameraAllowed) {
      toast('Camera is disabled by admin right now.', 'info');
      return;
    }
    if (!['ready', 'recording', 'countdown'].includes(status) || flipBusyRef.current) return;
    if (!cameraOnRef.current) return;
    flipBusyRef.current = true;
    const currentSide = facingRef.current;
    const target = currentSide === 'user' ? 'environment' : 'user';
    const previous = streamRef.current;
    streamRef.current = null;
    previous?.getTracks().forEach((track) => track.stop());
    try {
      const { stream, facing: achieved } = await openCameraStream(target, ratioRef.current);
      if (!mounted.current) {
        stream.getTracks().forEach((track) => track.stop());
        return;
      }
      applyStream(stream, achieved);
    } catch (err) {
      if (!mounted.current) return;
      try {
        const { stream, facing: achieved } = await openCameraStream(currentSide, ratioRef.current);
        applyStream(stream, achieved);
        toast('No second camera found on this device.', 'info');
      } catch {
        toast('Camera flip failed — turn the camera on again.', 'error');
      }
    } finally {
      flipBusyRef.current = false;
    }
  }, [applyStream, cameraAllowed, status, toast]);

  const toggleMic = () => {
    if (!micAllowed) {
      toast('Microphone is disabled by admin right now.', 'info');
      return;
    }
    const next = !micOn;
    micOnRef.current = next;
    setMicOn(next);
    micMixRef.current?.setEnabled(next);
  };

  const beginRecording = useCallback(async () => {
    const stream = streamRef.current;
    const renderer = rendererRef.current;
    if (!stream || !renderer) {
      toast('Camera is not ready — tap Retry.', 'error');
      setStatus('ready');
      return;
    }
    if (!window.MediaRecorder || !pickWebmMime()) {
      setError('Live broadcast is not supported in this browser — try Chrome or Edge.');
      setStatus('error');
      return;
    }
    const ctx = ensureAudioCtx();
    let audioTracks = [];
    if (ctx) {
      const mix = createMicMix(ctx, stream);
      mix.setEnabled(micOnRef.current);
      micMixRef.current = mix;
      if (musicRef.current?.bus) musicRef.current.bus.connect(mix.dest);
      audioTracks = mix.dest.stream.getAudioTracks();
    }
    let combined;
    try {
      // Broadcast the composited canvas track so camera, wallpaper, lens and the
      // adaptive resolution ladder are all visible to viewers.
      const videoTracks = renderer.stream().getVideoTracks();
      if (!videoTracks.length) throw new Error('Video track is not available.');
      combined = new MediaStream([...videoTracks, ...audioTracks]);
    } catch (err) {
      micMixRef.current?.stop();
      micMixRef.current = null;
      setError(err.message);
      setStatus('error');
      return;
    }
    setStatus('uploading');
    let thumbBlob = null;
    try {
      thumbBlob = await Promise.race([
        renderer.snapshot(),
        new Promise((resolve) => window.setTimeout(() => resolve(null), 4000)),
      ]);
    } catch { /* thumbnail optional */ }
    const form = new FormData();
    form.append('aspect', ratio);
    form.append('caption', caption.trim() || 'Live now on Earnify 🔴');
    if (thumbBlob) form.append('thumbnail', new File([thumbBlob], 'live-thumb.jpg', { type: 'image/jpeg' }));
    let post;
    try {
      const data = await api.upload('/live/start', form, { timeoutMs: 30000 });
      post = data.post;
    } catch (err) {
      micMixRef.current?.stop();
      micMixRef.current = null;
      combined.getTracks().forEach((track) => track.stop());
      if (!mounted.current) return;
      setError(err.message);
      setStatus('error');
      return;
    }
    if (!mounted.current) return;
    if (filter) api.patch(`/live/${post.id}/filter`, { filter }).catch(() => {});
    try {
      liveSession.hostAspect = ratio;
      liveSession.applyHostQuality = (tier) => {
        const [w, h] = resolutionForAspect(ratio, tier.short);
        renderer.setSize(w, h);
      };
      liveSession.setHostLens = (nextLens) => {
        renderer.setLens(nextLens);
      };
      liveSession.swapSourceCamera = async (target) => {
        if (!cameraAllowed) throw new Error('Camera is disabled by admin right now.');
        if (!cameraOnRef.current) throw new Error('Turn the camera on first.');
        const old = streamRef.current;
        const { stream: fresh, facing: achieved } = await openCameraStream(target, ratioRef.current);
        if (!mounted.current && !liveSession.active) {
          fresh.getTracks().forEach((track) => track.stop());
          return null;
        }
        applyStream(fresh, achieved);
        await new Promise((resolve) => window.setTimeout(resolve, 130));
        old?.getTracks().forEach((track) => track.stop());
        return achieved;
      };
      startHostBroadcast(post.id, combined);
      liveSession.hostMicSet = (on) => {
        micOnRef.current = on;
        micMixRef.current?.setEnabled(on);
      };
      liveSession.hostMicGet = () => micOnRef.current;
      liveSession.hostCameraGet = () => cameraOnRef.current;
      liveSession.hostWallpaperGet = () => wallpaperRef.current;
      liveSession.setHostCamera = (on) => {
        if (on && !cameraAllowed) return Promise.resolve(cameraOnRef.current);
        return setCameraMode(Boolean(on));
      };
      liveSession.setHostWallpaper = (key) => {
        selectWallpaper(key);
        return wallpaperRef.current;
      };
      const stopStream = liveSession.teardown;
      liveSession.teardown = () => {
        try { renderer.stop(); } catch { /* ignore */ }
        try { micMixRef.current?.stop(); } catch { /* ignore */ }
        try { stopMusic(); } catch { /* ignore */ }
        try { audioCtxRef.current?.close().catch(() => {}); } catch { /* ignore */ }
        try { stream.getTracks().forEach((track) => track.stop()); } catch { /* ignore */ }
        try { streamRef.current?.getTracks().forEach((track) => track.stop()); } catch { /* ignore */ }
        stopStream?.();
      };
    } catch (err) {
      micMixRef.current?.stop();
      micMixRef.current = null;
      combined.getTracks().forEach((track) => track.stop());
      if (post?.id) {
        reportHostDiag(post.id, 'host-start-failed', { message: String(err?.message || err || '') });
        api.post(`/live/${post.id}/end`).catch(() => {});
      }
      if (!mounted.current) return;
      setError(err.message || 'Live broadcast could not start.');
      setStatus('error');
      return;
    }
    setStatus('recording');
    toast('Live started 🎉', 'success');
    navigate(`/live/${post.id}`);
  }, [applyStream, cameraAllowed, caption, filter, navigate, ratio, selectWallpaper, setCameraMode, stopMusic, toast]);

  const startLive = () => {
    if (status !== 'ready') return;
    ensureAudioCtx();
    setStatus('countdown');
    setCount(3);
    let value = 3;
    const timer = window.setInterval(() => {
      value -= 1;
      if (value <= 0) {
        window.clearInterval(timer);
        beginRecording();
      } else {
        setCount(value);
      }
    }, 900);
  };

  if (!canGoLive) {
    return (
      <div className="go-live go-live-blocked">
        <div className="gl-error-card">
          <Radio size={26} />
          <strong>
            {liveMode === 'stop'
              ? 'Live is paused by admin right now'
              : 'Go Live is for verified (monetized) creators only'}
          </strong>
          <button type="button" className="btn" onClick={() => navigate(-1)}>Go back</button>
        </div>
      </div>
    );
  }

  const busy = status === 'uploading' || status === 'starting';

  return (
    <div className="go-live">
      <div className="gl-stage">
        <video ref={videoRef} className="gl-source" autoPlay playsInline muted />
        <canvas ref={previewRef} className={cx('gl-canvas', cameraOn && facing === 'user' && 'is-front')} />
      </div>

      <header className="gl-top">
        <button type="button" className="gl-icon-btn" onClick={() => navigate(-1)} aria-label="Close">
          <ArrowLeft size={18} />
        </button>
        <span className="gl-title">Live Studio</span>
        {status === 'recording' ? (
          <span className="gl-rec"><span className="gl-rec-dot" /> REC {clock(seconds)}</span>
        ) : (
          <span className="gl-badge"><span className="gl-live-dot" /> GO LIVE</span>
        )}
      </header>

      <div className="gl-rail">
        <button
          type="button"
          className={cx('gl-rail-btn', !cameraOn && 'is-off')}
          onClick={toggleCamera}
          disabled={busy || !cameraAllowed}
          aria-label={cameraOn ? 'Turn camera off' : 'Turn camera on'}
          title={cameraAllowed ? undefined : 'Camera is disabled by admin'}
        >
          <span className="gl-rail-icon">{cameraOn ? <Camera size={18} /> : <CameraOff size={18} />}</span>
          {cameraOn ? 'Camera' : 'Cam off'}
        </button>
        <button type="button" className="gl-rail-btn" onClick={flipCamera} disabled={busy || !cameraOn || !cameraAllowed}>

          <span className="gl-rail-icon"><RefreshCw size={18} /></span>
          Flip
        </button>
        <button type="button" className={cx('gl-rail-btn', (!micOn || !micAllowed) && 'is-off')} onClick={toggleMic} disabled={busy || !micAllowed} title={micAllowed ? undefined : 'Microphone is disabled by admin'}>
          <span className="gl-rail-icon">{micOn && micAllowed ? <Mic size={18} /> : <MicOff size={18} />}</span>
          {!micAllowed ? 'Mic off' : micOn ? 'Mic on' : 'Mic off'}
        </button>
        <button type="button" className={cx('gl-rail-btn', music && 'is-on')} onClick={() => setMusicOpen(true)} disabled={status !== 'ready'}>
          <span className="gl-rail-icon"><Music size={18} /></span>
          Sound
        </button>
      </div>

      <div className="gl-bottom">
        {status === 'ready' && !cameraOn && (
          <>
            <div className="gl-ratio-row gl-wall-row" role="group" aria-label="Live wallpaper">
              <span className="gl-ratio-label">Wallpaper</span>
              {wallpapers.map((item) => (
                <button
                  key={item.key}
                  type="button"
                  className={cx('gl-ratio-chip', wallpaper === item.key && 'active')}
                  onClick={() => selectWallpaper(item.key)}
                  title={item.label}
                >
                  {item.imageUrl ? <img className="gl-wall-thumb" src={item.imageUrl} alt="" /> : item.emoji} {item.label}
                </button>
              ))}
            </div>
            <span className="gl-ratio-hint">
              Camera is off — viewers see this wallpaper while you host with voice.
            </span>
          </>
        )}
        {status === 'ready' && (
          <div className="gl-ratio-row" role="group" aria-label="Live aspect ratio">
            <span className="gl-ratio-label">Ratio</span>
            {LIVE_ASPECTS.map((item) => (
              <button
                key={item.key}
                type="button"
                className={cx('gl-ratio-chip', ratio === item.key && 'active')}
                onClick={() => setRatio(item.key)}
                title={item.note}
              >
                {item.label}
              </button>
            ))}
          </div>
        )}
        {status === 'ready' && cameraOn && (
          <span className="gl-ratio-hint">
            For landscape live, rotate your phone — viewers get the landscape video and can switch vertical/landscape.
          </span>
        )}
        <div className="gl-filters">
          {lenses.map((item) => (
            <button
              key={item.key || 'none'}
              type="button"
              className={cx('gl-filter-chip', (lens.key || '') === item.key && 'active')}
              onClick={() => setFilter(item.key)}
              disabled={status !== 'ready'}
              title={item.description || item.label}
            >
              {item.emoji} {item.label}
            </button>
          ))}
        </div>
        <input
          className="gl-caption"
          value={caption}
          onChange={(event) => setCaption(event.target.value)}
          placeholder="Write a live title…"
          maxLength={120}
          disabled={status !== 'ready'}
        />
        {status === 'ready' && (
          <button type="button" className="gl-start" onClick={startLive}>
            <Radio size={18} /> Go Live
          </button>
        )}
        {status === 'recording' && (
          <span className="gl-note">Opening live room…</span>
        )}
        {status === 'starting' && <span className="gl-note">Starting camera…</span>}
        {status === 'uploading' && <span className="gl-note"><span className="gl-spin" /> Creating live room…</span>}
        {status === 'countdown' && <span className="gl-countdown">{count}</span>}
        {(status === 'ready' || status === 'recording') && (
          <span className="gl-note">
            No time limit — open the live room to see viewers and likes, and end the live from there.
          </span>
        )}
      </div>

      {musicOpen && (
        <>
          <button type="button" className="lr-sheet-backdrop" aria-label="Close sound" onClick={() => setMusicOpen(false)} />
          <div className="lr-sheet gl-music-sheet" role="dialog" aria-label="Background sound">
            <div className="lr-sheet-head">
              <strong>Background sound</strong>
              <span className="lr-balance">Plays in the live loop</span>
              <button type="button" className="lr-icon-btn" onClick={() => setMusicOpen(false)} aria-label="Close">
                <X size={15} />
              </button>
            </div>
            <div className="gl-music-list">
              {MUSIC.map((item) => (
                <button
                  key={item.key || 'off'}
                  type="button"
                  className={cx('gl-music-option', music === item.key && 'active')}
                  onClick={() => applyMusic(item.key)}
                >
                  <span>{item.emoji}</span> {item.label}
                </button>
              ))}
            </div>
          </div>
        </>
      )}

      {status === 'error' && (
        <div className="gl-error-overlay">
          <div className="gl-error-card">
            <Camera size={26} />
            <strong>Something went wrong</strong>
            <span>{error}</span>
            <div className="gl-error-actions">
              <button type="button" className="btn btn-primary" onClick={() => openCamera(facing, ratio)}>Retry camera</button>
              <button type="button" className="btn" onClick={() => navigate(-1)}>Go back</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
