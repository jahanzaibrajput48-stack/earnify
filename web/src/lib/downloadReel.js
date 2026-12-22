function roundRect(ctx, x, y, w, h, r) {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + w, y, x + w, y + h, radius);
  ctx.arcTo(x + w, y + h, x, y + h, radius);
  ctx.arcTo(x, y + h, x, y, radius);
  ctx.arcTo(x, y, x + w, y, radius);
  ctx.closePath();
}

function fileNameFor(post, extension) {
  return `earnify-${post.author.username}-${post.id.slice(0, 6)}.${extension}`;
}

function saveBlob(blob, name) {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = name;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

export function canWatermarkDownload() {
  return Boolean(
    typeof MediaRecorder !== 'undefined'
    && HTMLCanvasElement.prototype.captureStream
    && typeof HTMLVideoElement.prototype.captureStream === 'function',
  );
}

// Re-renders the reel frame-by-frame on a canvas with the Earnify mark, then records
// it locally. No server-side ffmpeg, so this runs in real time.
export async function downloadWatermarkedReel(post, { onProgress } = {}) {
  const response = await fetch(`/api/posts/${post.id}/media`, { credentials: 'same-origin' });
  if (!response.ok) {
    let message = 'Video download source is unavailable.';
    try {
      const data = await response.json();
      message = data?.error?.message || message;
    } catch { /* non-JSON body */ }
    throw new Error(message);
  }
  const sourceBlob = await response.blob();

  if (!canWatermarkDownload()) {
    saveBlob(sourceBlob, fileNameFor(post, 'mp4'));
    return { watermarked: false };
  }

  const sourceUrl = URL.createObjectURL(sourceBlob);
  const video = document.createElement('video');
  video.src = sourceUrl;
  video.playsInline = true;
  video.muted = true;
  video.preload = 'auto';

  try {
    await new Promise((resolve, reject) => {
      video.onloadedmetadata = resolve;
      video.onerror = () => reject(new Error('This video format cannot be processed in the browser.'));
    });

    const duration = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : 15;
    const maxWidth = 720;
    const scale = Math.min(1, maxWidth / (video.videoWidth || maxWidth));
    const width = Math.max(2, Math.round((video.videoWidth || 720) * scale));
    const height = Math.max(2, Math.round((video.videoHeight || 1280) * scale));

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');

    const logo = new Image();
    logo.src = '/icon-192.png';
    await logo.decode().catch(() => {});

    const drawWatermark = () => {
      const pad = Math.round(width * 0.04);
      const logoSize = Math.round(width * 0.1);
      const gap = Math.round(width * 0.024);
      const inner = Math.round(width * 0.02);
      const nameSize = Math.max(12, Math.round(width * 0.036));
      const handleSize = Math.max(10, Math.round(width * 0.028));

      ctx.save();
      ctx.font = `800 ${nameSize}px "Segoe UI", system-ui, sans-serif`;
      const nameWidth = ctx.measureText('Earnify').width;
      ctx.font = `600 ${handleSize}px "Segoe UI", system-ui, sans-serif`;
      const handleWidth = ctx.measureText(`@${post.author.username}`).width;
      const textWidth = Math.max(nameWidth, handleWidth);
      const boxWidth = logoSize + gap + textWidth + pad * 2;
      const boxHeight = logoSize + inner * 2;
      const x = pad;
      const y = height - pad - boxHeight;

      ctx.fillStyle = 'rgba(18, 13, 8, 0.55)';
      roundRect(ctx, x, y, boxWidth, boxHeight, boxHeight / 2);
      ctx.fill();

      const logoX = x + pad;
      const logoY = y + inner;
      ctx.save();
      roundRect(ctx, logoX, logoY, logoSize, logoSize, logoSize * 0.26);
      ctx.clip();
      if (logo.complete && logo.naturalWidth) ctx.drawImage(logo, logoX, logoY, logoSize, logoSize);
      ctx.restore();

      const textX = logoX + logoSize + gap;
      ctx.textBaseline = 'middle';
      ctx.fillStyle = '#FFF9EF';
      ctx.font = `800 ${nameSize}px "Segoe UI", system-ui, sans-serif`;
      ctx.fillText('Earnify', textX, y + boxHeight / 2 - handleSize * 0.55);
      ctx.fillStyle = '#F3CB8B';
      ctx.font = `600 ${handleSize}px "Segoe UI", system-ui, sans-serif`;
      ctx.fillText(`@${post.author.username}`, textX, y + boxHeight / 2 + nameSize * 0.6);
      ctx.restore();
    };

    const drawFrame = () => {
      if (video.readyState >= 2) ctx.drawImage(video, 0, 0, width, height);
      drawWatermark();
    };

    let audioContext = null;
    let audioDest = null;
    let audioSource = null;
    const stream = canvas.captureStream(30);
    try {
      const AudioCtor = window.AudioContext || window.webkitAudioContext;
      audioContext = new AudioCtor();
      audioSource = audioContext.createMediaElementSource(video);
      audioDest = audioContext.createMediaStreamDestination();
      const silent = audioContext.createGain();
      silent.gain.value = 0;
      audioSource.connect(audioDest);
      audioSource.connect(silent).connect(audioContext.destination);
      audioContext.resume().catch(() => {});
      const track = audioDest.stream.getAudioTracks()[0];
      if (track) stream.addTrack(track);
    } catch {
      audioContext = null;
    }

    const mimeType = [
      'video/webm;codecs=vp9,opus',
      'video/webm;codecs=vp8,opus',
      'video/webm',
      'video/mp4',
    ].find((type) => window.MediaRecorder?.isTypeSupported?.(type));

    if (!mimeType) {
      stream.getTracks().forEach((track) => track.stop());
      audioContext?.close?.();
      saveBlob(sourceBlob, fileNameFor(post, 'mp4'));
      return { watermarked: false };
    }

    const recorder = new MediaRecorder(stream, { mimeType, videoBitsPerSecond: 3_000_000 });
    const chunks = [];
    recorder.ondataavailable = (event) => {
      if (event.data.size) chunks.push(event.data);
    };
    const stopped = new Promise((resolve) => {
      recorder.onstop = resolve;
    });

    drawFrame();
    recorder.start(1000);
    video.playbackRate = 1;
    video.ontimeupdate = () => {
      onProgress?.(Math.min(99, Math.round((video.currentTime / duration) * 100)));
    };

    await video.play();
    // A timer drives the canvas (rAF pauses in hidden tabs, which would freeze the recording).
    const drawTimer = setInterval(drawFrame, 33);

    await new Promise((resolve) => {
      const safety = setTimeout(resolve, (duration + 20) * 1000);
      video.onended = () => {
        clearTimeout(safety);
        resolve();
      };
      video.onerror = () => {
        clearTimeout(safety);
        resolve();
      };
    });

    clearInterval(drawTimer);
    drawFrame();
    await new Promise((resolve) => setTimeout(resolve, 150));
    recorder.stop();
    await stopped;

    stream.getTracks().forEach((track) => track.stop());
    audioContext?.close?.().catch(() => {});
    onProgress?.(100);

    const extension = mimeType.includes('mp4') ? 'mp4' : 'webm';
    const blob = new Blob(chunks, { type: mimeType.split(';')[0] });
    if (!blob.size) throw new Error('Recording produced an empty file. Try again.');
    saveBlob(blob, fileNameFor(post, extension));
    return { watermarked: true };
  } finally {
    video.removeAttribute('src');
    video.load?.();
    URL.revokeObjectURL(sourceUrl);
  }
}
