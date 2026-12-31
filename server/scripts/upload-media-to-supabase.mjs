import fs from 'node:fs/promises';
import fsSync from 'node:fs';
import path from 'node:path';
import { SERVER_ROOT, UPLOAD_DIR, config } from '../src/config.js';
import { checkStorageBucket, cloudStorageEnabled, listMediaObjects, uploadMedia } from '../src/services/storage.js';

const logPath = path.join(SERVER_ROOT, 'cloud-upload.log');
const logLines = [];
const log = (line) => {
  logLines.push(line);
  console.log(line);
  try {
    fsSync.appendFileSync(logPath, `${line}\n`);
  } catch { /* log write is best-effort */ }
};
const flushLog = async () => {
  await fs.writeFile(logPath, `${logLines.join('\n')}\n`).catch(() => {});
};

if (!cloudStorageEnabled()) {
  console.error('Supabase storage is not configured. Set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY first.');
  process.exit(1);
}

try { fsSync.writeFileSync(logPath, ''); } catch { /* ignore */ }

log(`Supabase URL: ${config.storage.supabaseUrl}`);
log(`Bucket: ${config.storage.bucket}`);
log(`Key type: ${String(config.storage.supabaseKey).startsWith('sb_secret_') ? 'sb_secret' : String(config.storage.supabaseKey).startsWith('sb_publishable_') ? 'sb_publishable (WRONG - use secret key)' : 'legacy JWT'}`);

try {
  const bucketCheck = await checkStorageBucket();
  log(`Bucket check: HTTP ${bucketCheck.status} ${bucketCheck.ok ? 'OK' : bucketCheck.body || 'failed'}`);
  const authFailed = /Unauthorized|AccessDenied|Invalid Compact JWS|JWS Protected Header is invalid/i.test(bucketCheck.body);
  if (!bucketCheck.ok || authFailed) {
    log('Bucket not accessible. Check the Secret/service_role key, the bucket name, and that the bucket exists.');
    await flushLog();
    process.exit(1);
  }
} catch (error) {
  log(`Bucket check network error: ${error?.message || error}${error?.cause?.code ? ` (${error.cause.code})` : ''}`);
  log('Check internet/VPN/firewall and rerun.');
  await flushLog();
  process.exit(1);
}

const limit = 2;
let entries = [];
try {
  entries = await fs.readdir(UPLOAD_DIR, { withFileTypes: true });
} catch (error) {
  log(`Cannot read ${UPLOAD_DIR}: ${error.message}`);
  await flushLog();
  process.exit(1);
}

const files = [];
for (const entry of entries) {
  if (!entry.isFile()) continue;
  if (entry.name.startsWith('.')) continue;
  const full = path.join(UPLOAD_DIR, entry.name);
  const stat = await fs.stat(full);
  if (stat.size <= 0) continue;
  files.push({ name: entry.name, full, size: stat.size });
}

const mimeByExt = {
  '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.gif': 'image/gif',
  '.webp': 'image/webp', '.avif': 'image/avif', '.heic': 'image/heic',
  '.mp4': 'video/mp4', '.webm': 'video/webm', '.mov': 'video/quicktime', '.m4v': 'video/x-m4v',
};

let existing = new Set();
try {
  existing = await listMediaObjects();
  log(`Already in bucket: ${existing.size}`);
} catch (error) {
  log(`Could not list existing files (will upload all): ${error.message}`);
}

let done = 0;
let already = 0;
const failed = [];
const skipped = [];
const maxBytes = config.storage.maxFileMb * 1024 * 1024;

async function worker(queue) {
  while (queue.length) {
    const file = queue.shift();
    if (existing.has(file.name)) {
      already += 1;
      log(`HAVE ${file.name}`);
      continue;
    }
    if (file.size > maxBytes) {
      skipped.push(file.name);
      log(`SKIP ${file.name} (${(file.size / 1024 / 1024).toFixed(1)} MB > ${config.storage.maxFileMb} MB limit)`);
      continue;
    }
    try {
      const buffer = await fs.readFile(file.full);
      await uploadMedia(file.name, buffer, mimeByExt[path.extname(file.name).toLowerCase()] || 'application/octet-stream');
      done += 1;
      log(`OK   ${file.name}`);
    } catch (error) {
      failed.push({ name: file.name, error: error.message });
      log(`FAIL ${file.name}: ${error.message}`);
    }
  }
}

log(`Files found: ${files.length}`);
const queue = [...files];
try {
  await Promise.all(Array.from({ length: limit }, () => worker(queue)));
} catch (error) {
  log(`Unexpected error: ${error?.stack || error}`);
}
log(`Done: ${done} uploaded, ${already} already there, ${skipped.length} skipped, ${failed.length} failed (total ${files.length}).`);
await flushLog();
process.exit(failed.length ? 1 : 0);
