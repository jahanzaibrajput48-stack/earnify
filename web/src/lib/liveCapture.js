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

export const WALLPAPERS = [
  { key: 'midnight', label: 'Midnight', emoji: '🌌' },
  { key: 'sunset', label: 'Sunset', emoji: '🌅' },
  { key: 'ocean', label: 'Ocean', emoji: '🌊' },
  { key: 'aurora', label: 'Aurora', emoji: '🌠' },
  { key: 'rose', label: 'Rose', emoji: '🌹' },
  { key: 'forest', label: 'Forest', emoji: '🌲' },
  { key: 'gold', label: 'Gold', emoji: '✨' },
  { key: 'neon', label: 'Neon', emoji: '💜' },
];

export const DEFAULT_WALLPAPER = 'midnight';

export async function openMicStream() {
  if (!navigator.mediaDevices?.getUserMedia) throw new Error('Microphone is not available in this browser.');
  return navigator.mediaDevices.getUserMedia({
    audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
    video: false,
  });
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

const WALLPAPER_PALETTES = {
  midnight: ['#0b1220', '#1e293b', '#3b2f8f'],
  sunset: ['#4a1020', '#c2410c', '#f59e0b'],
  ocean: ['#052e3f', '#0e7490', '#38bdf8'],
  aurora: ['#04221a', '#0f766e', '#8b5cf6'],
  rose: ['#3f0a1d', '#be123c', '#fb7185'],
  forest: ['#0a2412', '#166534', '#a3e635'],
  gold: ['#2c1604', '#b45309', '#fcd34d'],
  neon: ['#160f33', '#7c3aed', '#06b6d4'],
};

const imageCache = new Map();

function cachedImage(url) {
  if (!url || typeof Image === 'undefined') return null;
  let entry = imageCache.get(url);
  if (!entry) {
    const img = new Image();
    entry = { img, ready: false };
    imageCache.set(url, entry);
    img.onload = () => { entry.ready = true; };
    img.onerror = () => { entry.ready = false; };
    img.src = url;
  }
  return entry.ready && entry.img.naturalWidth > 0 ? entry.img : null;
}

function drawCoverImage(ctx, img, w, h) {
  const iw = img.naturalWidth || img.width || 0;
  const ih = img.naturalHeight || img.height || 0;
  if (!iw || !ih) return false;
  const scale = Math.max(w / iw, h / ih);
  const sw = w / scale;
  const sh = h / scale;
  ctx.drawImage(img, (iw - sw) / 2, (ih - sh) / 2, sw, sh, 0, 0, w, h);
  return true;
}

function wallpaperImageFor(key, wallpapers) {
  if (!Array.isArray(wallpapers)) return '';
  const def = wallpapers.find((item) => item && item.key === key);
  return def?.imageUrl ? String(def.imageUrl) : '';
}

function drawWallpaper(ctx, w, h, key, time = 0, wallpapers = null) {
  const customUrl = wallpaperImageFor(key, wallpapers);
  if (customUrl) {
    const img = cachedImage(customUrl);
    if (img) {
      ctx.save();
      ctx.globalAlpha = 1;
      ctx.globalCompositeOperation = 'source-over';
      ctx.filter = 'none';
      drawCoverImage(ctx, img, w, h);
      ctx.restore();
      const minSide = Math.min(w, h);
      const shade = ctx.createRadialGradient(w / 2, h / 2, minSide * 0.35, w / 2, h / 2, Math.hypot(w, h) * 0.62);
      shade.addColorStop(0, 'rgba(0,0,0,0)');
      shade.addColorStop(1, 'rgba(0,0,0,0.35)');
      ctx.fillStyle = shade;
      ctx.fillRect(0, 0, w, h);
      return;
    }
  }
  const colors = WALLPAPER_PALETTES[key] || WALLPAPER_PALETTES.midnight;
  const t = time / 1000;
  const minSide = Math.min(w, h);
  const bg = ctx.createLinearGradient(0, 0, w, h);
  bg.addColorStop(0, colors[0]);
  bg.addColorStop(0.55, colors[1]);
  bg.addColorStop(1, colors[2]);
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, w, h);
  const blobs = [
    { x: 0.2 + Math.sin(t * 0.21) * 0.12, y: 0.24 + Math.cos(t * 0.17) * 0.1, r: 0.5, c: colors[2], a: 0.4 },
    { x: 0.82 + Math.cos(t * 0.19) * 0.1, y: 0.74 + Math.sin(t * 0.23) * 0.1, r: 0.55, c: colors[1], a: 0.5 },
    { x: 0.5 + Math.sin(t * 0.13 + 1.4) * 0.2, y: 0.5 + Math.cos(t * 0.15 + 0.6) * 0.16, r: 0.36, c: '#ffffff', a: 0.08 },
  ];
  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  blobs.forEach((b) => {
    const radius = b.r * Math.max(w, h) * 0.7;
    const g = ctx.createRadialGradient(b.x * w, b.y * h, 0, b.x * w, b.y * h, radius);
    g.addColorStop(0, hexToRgba(b.c, b.a));
    g.addColorStop(1, hexToRgba(b.c, 0));
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, w, h);
  });
  ctx.restore();
  const vignette = ctx.createRadialGradient(w / 2, h / 2, minSide * 0.3, w / 2, h / 2, Math.hypot(w, h) * 0.62);
  vignette.addColorStop(0, 'rgba(0,0,0,0)');
  vignette.addColorStop(1, 'rgba(0,0,0,0.45)');
  ctx.fillStyle = vignette;
  ctx.fillRect(0, 0, w, h);
  ctx.save();
  for (let i = 0; i < 14; i += 1) {
    const seed = i * 1.618;
    const px = (Math.sin(seed * 3.1) * 0.5 + 0.5 + Math.sin(t * 0.1 + i) * 0.015) * w;
    const py = (Math.cos(seed * 2.3) * 0.5 + 0.5 + Math.cos(t * 0.12 + i * 0.7) * 0.02) * h;
    const pr = (0.004 + (i % 3) * 0.003) * minSide;
    ctx.globalAlpha = 0.14 + 0.12 * Math.abs(Math.sin(t * 0.5 + i));
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.arc(px, py, pr, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
}

export function createStageRenderer(videoEl, canvasEl, aspect, opts = {}) {
  let [w, h] = resolutionForAspect(aspect, opts.shortSide || 720);
  canvasEl.width = w;
  canvasEl.height = h;
  const ctx = canvasEl.getContext('2d', { alpha: false });
  let lens = opts.lens || DEFAULT_LENS;
  let cameraOn = opts.cameraOn !== false;
  let wallpaper = opts.wallpaper || DEFAULT_WALLPAPER;
  let wallpapers = Array.isArray(opts.wallpapers) ? opts.wallpapers : null;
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
    const vw = cameraOn ? (videoEl?.videoWidth || 0) : 0;
    const vh = cameraOn ? (videoEl?.videoHeight || 0) : 0;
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
    } else if (!cameraOn) {
      drawWallpaper(ctx, w, h, wallpaper, time, wallpapers);
    }
    drawOverlays(lens?.overlays, time);
    if (lens?.imageUrl) {
      const lensImg = cachedImage(String(lens.imageUrl));
      if (lensImg) {
        ctx.save();
        ctx.globalAlpha = 1;
        ctx.globalCompositeOperation = 'source-over';
        ctx.filter = 'none';
        drawCoverImage(ctx, lensImg, w, h);
        ctx.restore();
      }
    }
    ctx.restore();
  };

  let lastFrameAt = 0;
  const frame = (time) => {
    if (!live) return;
    const t = time || (typeof performance !== 'undefined' ? performance.now() : Date.now());
    // 30fps compositor is enough for the 30fps capture track and cuts phone CPU load in half.
    // Voice-only wallpapers animate slower, which keeps low-end phones cool.
    if (t - lastFrameAt >= (cameraOn ? 28 : 48)) {
      lastFrameAt = t;
      drawFrame(t);
    }
    raf = window.requestAnimationFrame(frame);
  };
  raf = window.requestAnimationFrame(frame);

  return {
    get width() { return w; },
    get height() { return h; },
    get cameraOn() { return cameraOn; },
    get wallpaper() { return wallpaper; },
    setLens: (next) => {
      lens = next || DEFAULT_LENS;
      drawFrame();
    },
    setCameraOn: (on) => {
      cameraOn = Boolean(on);
      drawFrame();
    },
    setWallpaper: (key) => {
      wallpaper = key || DEFAULT_WALLPAPER;
      if (!cameraOn) drawFrame();
    },
    setWallpapers: (list) => {
      wallpapers = Array.isArray(list) ? list : null;
      if (!cameraOn) drawFrame();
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
        throw new Error('Live capture is not supported in this browser. Use Studio upload instead.');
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
    throw new Error('Recording is not supported in this browser. Use Studio upload instead.');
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
