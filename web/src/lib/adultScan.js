// On-device 18+ detector (NSFWJS MobileNetV2, model vendored in /models/nsfw).
// Runs entirely in the browser; nothing is uploaded except a score when it flags.

const BLOCK_SCORE = 0.75;
let modelPromise = null;

function loadModel() {
  if (!modelPromise) {
    modelPromise = import('nsfwjs/core').then(async ({ NSFWJS }) => {
      const model = new NSFWJS('/models/nsfw/model.json', { size: 224, type: 'layers' });
      await model.load();
      return model;
    });
    modelPromise.catch(() => { modelPromise = null; });
  }
  return modelPromise;
}

function imageFromFile(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      resolve(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('Image read failed.'));
    };
    img.src = url;
  });
}

function frameFromVideo(file, at = 0.6) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const video = document.createElement('video');
    const fail = () => {
      URL.revokeObjectURL(url);
      reject(new Error('Video read failed.'));
    };
    video.muted = true;
    video.playsInline = true;
    video.preload = 'auto';
    video.src = url;
    video.onloadedmetadata = () => {
      try {
        video.currentTime = Math.min(at, Math.max(0, (video.duration || at) / 3));
      } catch {
        fail();
      }
    };
    video.onseeked = () => {
      try {
        const canvas = document.createElement('canvas');
        canvas.width = video.videoWidth || 224;
        canvas.height = video.videoHeight || 224;
        canvas.getContext('2d').drawImage(video, 0, 0, canvas.width, canvas.height);
        URL.revokeObjectURL(url);
        resolve(canvas);
      } catch {
        fail();
      }
    };
    video.onerror = fail;
  });
}

function scorePredictions(predictions) {
  const scores = {};
  for (const item of predictions) scores[item.className] = item.probability;
  const explicit = (scores.Porn || 0) + (scores.Hentai || 0);
  const suggestive = scores.Sexy || 0;
  const score = Math.min(1, explicit + suggestive * 0.5);
  return {
    score,
    flagged: score >= BLOCK_SCORE,
    explicit: Math.round(explicit * 100),
    suggestive: Math.round(suggestive * 100),
  };
}

export async function scanMediaForAdult(file) {
  const nsfw = await loadModel();
  const subject = file.type.startsWith('video/')
    ? await frameFromVideo(file)
    : await imageFromFile(file);
  return scorePredictions(await nsfw.classify(subject));
}

// Classify whatever is currently visible on a live <video> (camera stream) frame.
export async function scanElementForAdult(element) {
  const nsfw = await loadModel();
  const canvas = document.createElement('canvas');
  canvas.width = 224;
  canvas.height = 224;
  canvas.getContext('2d').drawImage(element, 0, 0, canvas.width, canvas.height);
  return scorePredictions(await nsfw.classify(canvas));
}
