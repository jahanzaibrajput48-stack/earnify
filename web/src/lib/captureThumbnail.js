const cache = new Map();

export function captureThumbnail(videoUrl) {
  if (!videoUrl) return Promise.resolve(null);
  if (cache.has(videoUrl)) return Promise.resolve(cache.get(videoUrl));

  const job = new Promise((resolve) => {
    const video = document.createElement('video');
    video.muted = true;
    video.playsInline = true;
    video.preload = 'auto';
    video.src = videoUrl;

    let settled = false;
    const finish = (value) => {
      if (settled) return;
      settled = true;
      video.removeAttribute('src');
      video.load();
      resolve(value);
    };

    video.addEventListener('error', () => finish(null));
    video.addEventListener('loadedmetadata', () => {
      // Seek slightly in so the very first (often black) frame is skipped.
      const target = Math.min(0.12, (video.duration || 1) * 0.5);
      video.currentTime = Math.max(0.05, target);
    });
    video.addEventListener('seeked', () => {
      try {
        const width = 360;
        const ratio = video.videoWidth ? video.videoHeight / video.videoWidth : 16 / 9;
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = Math.round(width * ratio);
        canvas.getContext('2d').drawImage(video, 0, 0, canvas.width, canvas.height);
        canvas.toBlob((blob) => finish(blob), 'image/jpeg', 0.72);
      } catch {
        finish(null);
      }
    });
    setTimeout(() => finish(null), 12000);
  });

  cache.set(videoUrl, job);
  job.then((blob) => {
    if (!blob) cache.delete(videoUrl);
  });
  return job;
}
