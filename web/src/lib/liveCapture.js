export const LIVE_ASPECTS = [
  { key: '9:16', label: '9:16', note: 'Vertical' },
  { key: '1:1', label: '1:1', note: 'Square' },
  { key: '16:9', label: '16:9', note: 'Landscape' },
];

const SIZES = { '9:16': [405, 720], '1:1': [540, 540], '16:9': [720, 405] };

export function aspectPixels(key) {
  return SIZES[key] || SIZES['9:16'];
}

// Short side = the "p" number people know (1080p, 720p, 480p...).
export function resolutionForAspect(aspect, shortSide = 720) {
  const base = Math.max(120, Math.round(Number(shortSide) || 720) & ~1);
  if (aspect === '1:1') return [base, base];
  if (aspect === '16:9') return [Math.round((base * 16 / 9) / 2) * 2, base];
  return [base, Math.round((base * 16 / 9) / 2) * 2];
}

function cameraDimsFor(aspect) {
  if (aspect === '16:9') return { width: 1920, height: 1080 };
  if (aspect === '1:1') return { width: 1080, height: 1080 };
  return { width: 1080, height: 1920 };
}

export function cameraConstraintsFor(aspect = '9:16', extra = {}) {
  const dims = cameraDimsFor(aspect);
  return {
    video: {
      width: { ideal: dims.width },
      height: { ideal: dims.height },
      aspectRatio: { ideal: dims.width / dims.height },
      frameRate: { ideal: 30, max: 30 },
      ...extra,
    },
    audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
  };
}

export async function applyCameraQuality(stream, aspect) {
  const track = stream?.getVideoTracks?.()[0];
  if (!track?.applyConstraints) return;
  const dims = cameraDimsFor(aspect);
  try {
    await track.applyConstraints({
      width: { ideal: dims.width },
      height: { ideal: dims.height },
      aspectRatio: { ideal: dims.width / dims.height },
      frameRate: { ideal: 30, max: 30 },
    });
  } catch { /* keep current camera profile */ }
}

function facingOf(stream, fallback) {
  const track = stream?.getVideoTracks?.()[0];
  const settings = track?.getSettings?.() || {};
  if (settings.facingMode === 'user' || settings.facingMode === 'environment') return settings.facingMode;
  const label = (track?.label || '').toLowerCase();
  if (/front|facetime|user/.test(label)) return 'user';
  if (/back|rear|environment/.test(label)) return 'environment';
  return fallback;
}

export async function openCameraStream(wanted, aspect = '9:16') {
  // Capture at up to 1080p@30 so the live quality selector can really deliver
  // 1080p when upload allows and auto-downscale when it does not.
  const base = cameraConstraintsFor(aspect, { facingMode: { ideal: wanted } });
  let gotWrong = null;
  try {
    const stream = await navigator.mediaDevices.getUserMedia(base);
    const actual = facingOf(stream, wanted);
    if (actual === wanted) return { stream, facing: actual };
    gotWrong = stream;
  } catch (err) {
    if (err?.name === 'NotAllowedError' || err?.name === 'SecurityError' || err?.name === 'NotFoundError') throw err;
  }

  // ideal facing got us the other side (or failed) — pick a different physical camera
  const devices = (await navigator.mediaDevices.enumerateDevices())
    .filter((device) => device.kind === 'videoinput');
  const currentId = gotWrong?.getVideoTracks?.()[0]?.getSettings?.().deviceId;
  let spare = null;
  for (const device of devices) {
    if (!device.deviceId || device.deviceId === currentId) continue;
    try {
      const stream = await navigator.mediaDevices.getUserMedia(
        cameraConstraintsFor(aspect, { deviceId: { ideal: device.deviceId } }),
      );
      const actual = facingOf(stream, wanted);
      if (actual === wanted) {
        gotWrong?.getTracks().forEach((track) => track.stop());
        return { stream, facing: actual };
      }
      spare = spare || { stream, facing: actual };
    } catch { /* try next device */ }
  }
  if (gotWrong) return { stream: gotWrong, facing: facingOf(gotWrong, wanted) };
  if (spare) return spare;
  throw new Error('Camera not available');
}

function hexToRgba(hex, alpha) {
  let value = String(hex || '#ffffff').replace('#', '');
  if (value.length === 3) value = value.split('').map((c) => c + c).join('');
  if (value.length < 6) value = 'ffffff';
  const int = parseInt(value.slice(0, 6), 16);
  const r = (int >> 16) & 255;
  const g = (int >> 8) & 255;
  const b = int & 255;
  return `rgba(${r}, ${g}, ${b}, ${Math.max(0, Math.min(1, Number(alpha) || 0))})`;
}

function roundRectPath(ctx, x, y, w, h, r) {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + w, y, x + w, y + h, radius);
  ctx.arcTo(x + w, y + h, x, y + h, radius);
  ctx.arcTo(x, y + h, x, y, radius);
  ctx.arcTo(x, y, x + w, y, radius);
  ctx.closePath();
}

const DEFAULT_LENS = { cssFilter: 'none', overlays: {} };

export function createStageRenderer(videoEl, canvasEl, aspect, opts = {}) {
  let [w, h] = resolutionForAspect(aspect, opts.shortSide || 720);
  canvasEl.width = w;
  canvasEl.height = h;
  const ctx = canvasEl.getContext('2d', { alpha: false });
  let lens = opts.lens || DEFAULT_LENS;
  let raf = null;
  let live = true;
  let captureStream = null;
  let grainCanvas = null;
  let scanCanvas = null;
  ctx.fillStyle = '#000';
  ctx.fillRect(0, 0, w, h);

  const drawOverlays = (overlays, time) => {
    if (!overlays || typeof overlays !== 'object') return;
    const minSide = Math.min(w, h);
    ctx.save();
    ctx.filter = 'none';
    if (overlays.gradient?.colors?.length) {
      const grad = overlays.gradient;
      const angle = ((Number(grad.angle) || 135) * Math.PI) / 180;
      const cx = w / 2;
      const cy = h / 2;
      const len = (Math.abs(w * Math.cos(angle)) + Math.abs(h * Math.sin(angle))) / 2;
      const dx = Math.cos(angle) * len;
      const dy = Math.sin(angle) * len;
      const linear = ctx.createLinearGradient(cx - dx, cy - dy, cx + dx, cy + dy);
      const colors = grad.colors;
      colors.forEach((color, index) => {
        linear.addColorStop(colors.length === 1 ? 0 : index / (colors.length - 1), color);
      });
      ctx.globalCompositeOperation = grad.mode || 'screen';
      ctx.globalAlpha = Number(grad.alpha ?? 0.3);
      ctx.fillStyle = linear;
      ctx.fillRect(0, 0, w, h);
    }
    if (overlays.tint) {
      ctx.globalCompositeOperation = overlays.tint.mode || 'soft-light';
      ctx.globalAlpha = Number(overlays.tint.alpha ?? 0.15);
      ctx.fillStyle = overlays.tint.color || '#ffffff';
      ctx.fillRect(0, 0, w, h);
    }
    if (overlays.glow) {
      const glow = ctx.createRadialGradient(w / 2, h * 0.42, minSide * 0.08, w / 2, h * 0.42, Math.max(w, h) * 0.72);
      glow.addColorStop(0, hexToRgba(overlays.glow.color, overlays.glow.alpha));
      glow.addColorStop(1, hexToRgba(overlays.glow.color, 0));
      ctx.globalCompositeOperation = 'screen';
      ctx.globalAlpha = 1;
      ctx.fillStyle = glow;
      ctx.fillRect(0, 0, w, h);
    }
    if (overlays.vignette) {
      const vignette = ctx.createRadialGradient(w / 2, h / 2, minSide * 0.32, w / 2, h / 2, Math.hypot(w, h) * 0.62);
      vignette.addColorStop(0, 'rgba(0,0,0,0)');
      vignette.addColorStop(1, `rgba(0,0,0,${Math.min(1, Number(overlays.vignette))})`);
      ctx.globalCompositeOperation = 'source-over';
      ctx.globalAlpha = 1;
      ctx.fillStyle = vignette;
      ctx.fillRect(0, 0, w, h);
    }
    if (overlays.grain) {
      if (!grainCanvas && typeof document !== 'undefined') {
        grainCanvas = document.createElement('canvas');
        grainCanvas.width = 128;
        grainCanvas.height = 128;
        const g = grainCanvas.getContext('2d');
        const img = g.createImageData(128, 128);
        for (let i = 0; i < img.data.length; i += 4) {
          const v = Math.floor(Math.random() * 255);
          img.data[i] = v;
          img.data[i + 1] = v;
          img.data[i + 2] = v;
          img.data[i + 3] = 255;
        }
        g.putImageData(img, 0, 0);
      }
      if (grainCanvas) {
        const pattern = ctx.createPattern(grainCanvas, 'repeat');
        ctx.globalCompositeOperation = 'source-over';
        ctx.globalAlpha = Math.min(0.6, Number(overlays.grain) * 0.55);
        const jx = Math.floor(Math.random() * 128);
        const jy = Math.floor(Math.random() * 128);
        ctx.save();
        ctx.translate(-jx, -jy);
        ctx.fillStyle = pattern;
        ctx.fillRect(0, 0, w + 128, h + 128);
        ctx.restore();
      }
    }
    if (overlays.scanlines) {
      if (!scanCanvas && typeof document !== 'undefined') {
        scanCanvas = document.createElement('canvas');
        scanCanvas.width = 4;
        scanCanvas.height = 4;
        const g = scanCanvas.getContext('2d');
        g.fillStyle = '#000';
        g.fillRect(0, 0, 4, 2);
      }
      if (scanCanvas) {
        const pattern = ctx.createPattern(scanCanvas, 'repeat');
        ctx.globalCompositeOperation = 'source-over';
        ctx.globalAlpha = Math.min(0.7, Number(overlays.scanlines) * 0.7);
        ctx.fillStyle = pattern;
        ctx.fillRect(0, 0, w, h);
      }
    }
    if (overlays.frame) {
      const frame = overlays.frame;
      const inset = Math.max(2, Number(frame.inset || 0.02) * minSide);
      const radius = Math.max(4, Number(frame.radius || 0.04) * minSide);
      ctx.globalCompositeOperation = 'source-over';
      ctx.globalAlpha = 1;
      ctx.lineWidth = Math.max(2, Number(frame.width || 0.012) * minSide);
      ctx.strokeStyle = hexToRgba(frame.color, frame.alpha ?? 0.8);
      roundRectPath(ctx, inset, inset, w - inset * 2, h - inset * 2, radius);
      ctx.stroke();
    }
    if (Array.isArray(overlays.stickers) && overlays.stickers.length) {
      ctx.globalCompositeOperation = 'source-over';
      ctx.globalAlpha = 1;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.shadowColor = 'rgba(0, 0, 0, 0.25)';
      ctx.shadowBlur = Math.max(4, minSide * 0.01);
      overlays.stickers.forEach((sticker, index) => {
        const size = Math.max(12, Number(sticker.size || 0.08) * minSide);
        const bob = Math.sin((time || 0) / 850 + index * 1.7) * minSide * 0.008;
        ctx.font = `${Math.round(size)}px "Apple Color Emoji", "Segoe UI Emoji", "Noto Color Emoji", sans-serif`;
        ctx.fillText(String(sticker.emoji || ''), Number(sticker.x ?? 0.5) * w, Number(sticker.y ?? 0.5) * h + bob);
      });
    }
    ctx.restore();
  };

  const drawFrame = (time = typeof performance !== 'undefined' ? performance.now() : Date.now()) => {
    const vw = videoEl?.videoWidth || 0;
    const vh = videoEl?.videoHeight || 0;
    ctx.save();
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';
    ctx.fillStyle = '#000';
    ctx.fillRect(0, 0, w, h);
    if (vw && vh) {
      const scale = Math.max(w / vw, h / vh);
      const sw = w / scale;
      const sh = h / scale;
      const css = lens?.cssFilter && lens.cssFilter !== 'none' ? lens.cssFilter : 'none';
      if (css !== 'none') ctx.filter = css;
      ctx.drawImage(videoEl, (vw - sw) / 2, (vh - sh) / 2, sw, sh, 0, 0, w, h);
      ctx.filter = 'none';
    }
    drawOverlays(lens?.overlays, time);
    ctx.restore();
  };

  let lastFrameAt = 0;
  const frame = (time) => {
    if (!live) return;
    const t = time || (typeof performance !== 'undefined' ? performance.now() : Date.now());
    // 30fps compositor is enough for the 30fps capture track and cuts phone CPU load in half.
    if (t - lastFrameAt >= 28) {
      lastFrameAt = t;
      drawFrame(t);
    }
    raf = window.requestAnimationFrame(frame);
  };
  raf = window.requestAnimationFrame(frame);

  return {
    get width() { return w; },
    get height() { return h; },
    setLens: (next) => {
      lens = next || DEFAULT_LENS;
      drawFrame();
    },
    setSize: (shortSideOrWidth, height) => {
      const next = height !== undefined ? [shortSideOrWidth, height] : resolutionForAspect(aspect, shortSideOrWidth);
      const nw = Math.max(2, Math.round(next[0]) & ~1);
      const nh = Math.max(2, Math.round(next[1]) & ~1);
      if (nw === w && nh === h) return;
      w = nw;
      h = nh;
      canvasEl.width = w;
      canvasEl.height = h;
      drawFrame();
    },
    stream: () => {
      if (typeof canvasEl.captureStream !== 'function') {
        throw new Error('Is browser me live camera capture support nahi hai. Studio upload use karein.');
      }
      if (!captureStream) captureStream = canvasEl.captureStream(30);
      return captureStream;
    },
    stop: () => {
      live = false;
      if (raf) window.cancelAnimationFrame(raf);
      try { captureStream?.getTracks?.().forEach((track) => track.stop()); } catch { /* ignore */ }
      captureStream = null;
    },
    snapshot: () => new Promise((resolve) => {
      drawFrame();
      const out = document.createElement('canvas');
      out.width = w;
      out.height = h;
      const octx = out.getContext('2d');
      octx.drawImage(canvasEl, 0, 0, w, h);
      out.toBlob(resolve, 'image/jpeg', 0.82);
    }),
  };
}

export function createMicMix(ctx, stream) {
  const dest = ctx.createMediaStreamDestination();
  let source = null;
  let gain = null;
  let micTrack = null;

  const attach = (nextStream) => {
    try { source?.disconnect(); } catch { /* ignore */ }
    micTrack = nextStream?.getAudioTracks?.()[0] || null;
    if (!micTrack) return;
    source = ctx.createMediaStreamSource(new MediaStream([micTrack]));
    if (!gain) {
      gain = ctx.createGain();
      gain.connect(dest);
    }
    source.connect(gain);
  };
  attach(stream);

  return {
    dest,
    attach,
    setEnabled(on) {
      if (gain) gain.gain.value = on ? 1 : 0;
      if (micTrack) micTrack.enabled = Boolean(on);
    },
    hasMic: () => Boolean(micTrack),
    stop() {
      try { source?.disconnect(); } catch { /* ignore */ }
      try { gain?.disconnect(); } catch { /* ignore */ }
    },
  };
}

export function createClipRecorder(stream, { bitsPerSecond = 1400000 } = {}) {
  if (!window.MediaRecorder) {
    throw new Error('Is browser me camera recording support nahi hai. Studio upload use karein.');
  }
  const mime = ['video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm']
    .find((type) => window.MediaRecorder.isTypeSupported?.(type));
  const recorder = new MediaRecorder(stream, {
    ...(mime ? { mimeType: mime } : {}),
    videoBitsPerSecond: bitsPerSecond,
    audioBitsPerSecond: 64000,
  });
  const chunks = [];
  recorder.ondataavailable = (event) => {
    if (event.data && event.data.size > 0) chunks.push(event.data);
  };
  return {
    recorder,
    start(timeslice = 250) {
      recorder.start(timeslice);
    },
    stop() {
      return new Promise((resolve) => {
        const finalize = () => resolve(new Blob(chunks, { type: recorder.mimeType || 'video/webm' }));
        if (recorder.state === 'inactive') finalize();
        else {
          recorder.onstop = finalize;
          recorder.stop();
        }
      });
    },
  };
}
