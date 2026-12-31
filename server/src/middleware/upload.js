import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import multer from 'multer';
import { config, UPLOAD_DIR } from '../config.js';
import { accessMode, getPlatformSettings } from '../services/economy.js';
import { cloudStorageEnabled, persistUploadedFiles } from '../services/storage.js';
import { ApiError, isAdminRole } from '../utils.js';

const IMAGE_MIMES = new Set(['image/jpeg', 'image/png', 'image/gif', 'image/webp', 'image/avif', 'image/heic', 'image/heif']);
const VIDEO_MIMES = new Set(['video/mp4', 'video/webm', 'video/quicktime', 'video/x-m4v', 'video/3gpp']);

const DEFAULT_QUOTA = { bytes: 500 * 1024 * 1024, files: 80, requests: 40 };
const usage = new Map();

const nonNegativeInt = (value, fallback) => {
  const n = Number(value);
  return Number.isFinite(n) && n >= 0 ? Math.floor(n) : fallback;
};

async function currentQuota() {
  try {
    const settings = await getPlatformSettings();
    return {
      requests: nonNegativeInt(settings.upload_daily_requests, DEFAULT_QUOTA.requests),
      files: nonNegativeInt(settings.upload_daily_files, DEFAULT_QUOTA.files),
      bytes: nonNegativeInt(settings.upload_daily_mb, DEFAULT_QUOTA.bytes / (1024 * 1024)) * 1024 * 1024,
      mode: accessMode(settings.upload_access_mode),
    };
  } catch {
    return { ...DEFAULT_QUOTA, mode: 'auto' };
  }
}

function mimeOf(file) {
  return String(file.mimetype || '').split(';')[0].trim().toLowerCase();
}

function baseName(file) {
  return file.filename.replace(/\.[^.]+$/, '');
}

function today() {
  return new Date().toISOString().slice(0, 10);
}

function getUserUsage(userId) {
  const day = today();
  const current = usage.get(userId);
  if (current && current.day === day) return current;
  const fresh = { day, bytes: 0, files: 0, requests: 0 };
  usage.set(userId, fresh);
  if (usage.size > 5000) {
    for (const [key, value] of usage) {
      if (value.day !== day) usage.delete(key);
    }
  }
  return fresh;
}

const storage = multer.diskStorage({
  destination: (_req, _file, cb) => {
    try {
      const st = fs.statfsSync(UPLOAD_DIR);
      const freeBytes = Number(st.bavail) * Number(st.bsize);
      if (Number.isFinite(freeBytes) && freeBytes < 1024 * 1024 * 1024) {
        return cb(new Error('Server storage is full. Try again later.'));
      }
    } catch {
      /* statfs not available on this platform */
    }
    cb(null, UPLOAD_DIR);
  },
  filename: (_req, file, cb) => {
    const ext = path.extname(file.originalname || '').toLowerCase().slice(0, 12);
    cb(null, `${Date.now()}-${crypto.randomUUID()}${ext}`);
  },
});

function fileFilter(_req, file, cb) {
  const mime = mimeOf(file);
  if (!IMAGE_MIMES.has(mime) && !VIDEO_MIMES.has(mime)) {
    return cb(new Error('Only JPG, PNG, GIF, WEBP images or MP4, WEBM videos are allowed.'));
  }
  cb(null, true);
}

function imageFilter(_req, file, cb) {
  if (!IMAGE_MIMES.has(mimeOf(file))) {
    return cb(new Error('Only JPG, PNG, GIF or WEBP image uploads are allowed.'));
  }
  cb(null, true);
}

const rawUpload = multer({
  storage,
  fileFilter,
  limits: { fileSize: 120 * 1024 * 1024, files: 17 },
});

const rawStoryUpload = multer({
  storage,
  fileFilter,
  limits: { fileSize: 60 * 1024 * 1024, files: 1 },
});

const rawImageUpload = multer({
  storage,
  fileFilter: imageFilter,
  limits: { fileSize: 8 * 1024 * 1024, files: 1 },
});

function sniff(buf) {
  if (!buf || buf.length < 12) return null;
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    return { ext: 'jpg', mime: 'image/jpeg', kind: 'image' };
  }
  if (buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) {
    return { ext: 'png', mime: 'image/png', kind: 'image' };
  }
  const gif = buf.toString('ascii', 0, 6);
  if (gif === 'GIF87a' || gif === 'GIF89a') {
    return { ext: 'gif', mime: 'image/gif', kind: 'image' };
  }
  if (buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP') {
    return { ext: 'webp', mime: 'image/webp', kind: 'image' };
  }
  if (buf.toString('ascii', 4, 8) === 'ftyp') {
    const brand = buf.toString('ascii', 8, 12);
    if (brand === 'avif' || brand === 'avis') return { ext: 'avif', mime: 'image/avif', kind: 'image' };
    if (['heic', 'heix', 'hevc', 'hevx', 'mif1', 'msf1'].includes(brand)) {
      return { ext: 'heic', mime: 'image/heic', kind: 'image' };
    }
    return { ext: 'mp4', mime: 'video/mp4', kind: 'video' };
  }
  if (buf[0] === 0x1a && buf[1] === 0x45 && buf[2] === 0xdf && buf[3] === 0xa3) {
    return { ext: 'webm', mime: 'video/webm', kind: 'video' };
  }
  return null;
}

function collectFiles(req) {
  const out = [];
  if (req.file) out.push(req.file);
  if (Array.isArray(req.files)) out.push(...req.files);
  else if (req.files && typeof req.files === 'object') {
    for (const list of Object.values(req.files)) {
      if (Array.isArray(list)) out.push(...list);
    }
  }
  return out;
}

async function cleanup(files) {
  await Promise.all(
    files.map((file) => fsp.unlink(file.path || path.join(UPLOAD_DIR, file.filename)).catch(() => {})),
  );
}

async function verifyRequestFiles(req) {
  const files = collectFiles(req);
  if (!files.length) return;
  if (cloudStorageEnabled() && files.some((file) => Number(file.size || 0) > config.storage.maxFileMb * 1024 * 1024)) {
    await cleanup(files);
    throw new ApiError(413, 'FILE_TOO_LARGE', `Cloud storage allows up to ${config.storage.maxFileMb} MB per file.`);
  }
  const userId = req.user?.id;
  if (!userId) {
    await cleanup(files);
    throw new ApiError(401, 'UNAUTHENTICATED', 'Sign in to upload files.');
  }
  const limit = await currentQuota();
  const routePath = String(req.originalUrl || req.url || '').split('?')[0];
  const isLiveUpload = /^\/api\/live(\/|$)/.test(routePath);
  const unlimited = isLiveUpload || limit.mode === 'on' || isAdminRole(req.user?.role);
  const quota = getUserUsage(userId);
  if (!unlimited && quota.requests >= limit.requests) {
    await cleanup(files);
    throw new ApiError(429, 'UPLOAD_LIMIT', 'Daily upload limit reached. Try again tomorrow.');
  }

  const checked = [];
  for (const file of files) {
    let handle = null;
    try {
      handle = await fsp.open(file.path, 'r');
      const buf = Buffer.alloc(32);
      const { bytesRead } = await handle.read(buf, 0, 32, 0);
      const type = sniff(buf.subarray(0, bytesRead));
      if (!type) {
        await cleanup(files);
        throw new ApiError(400, 'INVALID_FILE', 'File content is not a supported image or video.');
      }
      checked.push({ file, type });
    } catch (err) {
      if (err instanceof ApiError) throw err;
      await cleanup(files);
      throw new ApiError(400, 'INVALID_FILE', 'Could not verify the uploaded file.');
    } finally {
      await handle?.close().catch(() => {});
    }
  }

  let addedBytes = 0;
  for (const { file, type } of checked) {
    const nextName = `${baseName(file)}.${type.ext}`;
    if (file.filename !== nextName) {
      const oldPath = file.path || path.join(UPLOAD_DIR, file.filename);
      const newPath = path.join(UPLOAD_DIR, nextName);
      try {
        await fsp.rename(oldPath, newPath);
      } catch {
        await cleanup(files);
        throw new ApiError(500, 'UPLOAD_FAILED', 'Could not store the uploaded file.');
      }
      file.filename = nextName;
      file.path = newPath;
    }
    file.mimetype = type.mime;
    addedBytes += Number(file.size || 0);
  }

  if (!unlimited && (quota.bytes + addedBytes > limit.bytes || quota.files + files.length > limit.files)) {
    await cleanup(files);
    throw new ApiError(429, 'UPLOAD_LIMIT', 'Daily upload limit reached. Try again tomorrow.');
  }
  if (!unlimited) {
    quota.bytes += addedBytes;
    quota.files += files.length;
    quota.requests += 1;
  }
}

function secure(instance) {
  const build = (method) => (...args) => {
    const middleware = instance[method](...args);
    return (req, res, next) => {
      middleware(req, res, async (err) => {
        if (err) return next(err);
        try {
          await verifyRequestFiles(req);
          const files = collectFiles(req);
          try {
            await persistUploadedFiles(files);
          } catch {
            await cleanup(files);
            throw new ApiError(502, 'UPLOAD_FAILED', 'Cloud storage upload failed. Try again.');
          }
          next();
        } catch (error) {
          next(error);
        }
      });
    };
  };
  return {
    single: build('single'),
    array: build('array'),
    fields: build('fields'),
    any: build('any'),
    none: build('none'),
  };
}

export const upload = secure(rawUpload);
export const uploadImage = secure(rawImageUpload);
export const uploadStory = secure(rawStoryUpload);
