import { scanElementForAdult } from './adultScan.js';

const FIRST_DELAY_MS = 8000;
const INTERVAL_MS = 12000;
const REPORT_COOLDOWN_MS = 60000;

// Live 18+ guard: samples the broadcaster's own camera frames on-device and
// reports a flagged frame to the server, which alerts the official admin.
export function startLiveGuard(postId, stream, source = 'host') {
  if (!postId || !stream) return () => {};
  let stopped = false;
  let timer = null;
  let video = null;
  let lastReportAt = 0;

  const ensureVideo = () => {
    if (video) return video;
    video = document.createElement('video');
    video.muted = true;
    video.playsInline = true;
    video.srcObject = stream;
    video.style.display = 'none';
    document.body.appendChild(video);
    video.play().catch(() => {});
    return video;
  };

  const tick = async () => {
    if (stopped || document.hidden) return;
    try {
      const el = ensureVideo();
      if (el.readyState < 2 || !el.videoWidth) return;
      const result = await scanElementForAdult(el);
      if (stopped || !result.flagged) return;
      const now = Date.now();
      if (now - lastReportAt < REPORT_COOLDOWN_MS) return;
      lastReportAt = now;
      fetch(`/api/live/${postId}/nsfw-report`, {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        keepalive: true,
        body: JSON.stringify({ score: result.score, source }),
      }).catch(() => {});
    } catch {
      // model or frame errors stay silent; guard retries next tick
    }
  };

  const loop = async (delay) => {
    if (stopped) return;
    timer = setTimeout(async () => {
      await tick();
      loop(INTERVAL_MS);
    }, delay);
  };
  loop(FIRST_DELAY_MS);

  return () => {
    stopped = true;
    if (timer) clearTimeout(timer);
    timer = null;
    if (video) {
      try {
        video.pause();
        video.srcObject = null;
        video.remove();
      } catch { /* ignore */ }
      video = null;
    }
  };
}
