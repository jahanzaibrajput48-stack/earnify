import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

export const BACKUP_DIR = path.join(__dirname, '..', 'backups');
const KEEP_BACKUPS = 5;
const MIN_FREE_BYTES = 600 * 1024 * 1024;
export const BOOT_BACKUP_STALE_MS = 24 * 60 * 60 * 1000;

function stamp() {
  return new Date().toISOString().replace(/[-:]/g, '').replace(/\..+/, '').replace('T', '-');
}

export function newestBackupAgeMs() {
  try {
    const entries = fs.readdirSync(BACKUP_DIR);
    if (!entries.length) return Infinity;
    let newest = 0;
    for (const entry of entries) {
      const stat = fs.statSync(path.join(BACKUP_DIR, entry));
      if (stat.mtimeMs > newest) newest = stat.mtimeMs;
    }
    return Date.now() - newest;
  } catch {
    return Infinity;
  }
}

export async function snapshotDataDir(dataDir, reason) {
  try {
    if (!fs.existsSync(path.join(dataDir, 'global', 'pg_control'))) return null;
    const stat = fs.statfsSync(dataDir);
    const free = Number(stat.bavail) * Number(stat.bsize);
    if (free < MIN_FREE_BYTES) {
      console.warn('[backup] skipped: low disk space');
      return null;
    }
    await fsp.mkdir(BACKUP_DIR, { recursive: true });
    const dest = path.join(BACKUP_DIR, `${reason}-${stamp()}`);
    await fsp.cp(dataDir, dest, { recursive: true });
    const entries = (await fsp.readdir(BACKUP_DIR)).sort();
    while (entries.length > KEEP_BACKUPS) {
      const oldest = entries.shift();
      await fsp.rm(path.join(BACKUP_DIR, oldest), { recursive: true, force: true });
    }
    console.log(`[backup] ${reason} snapshot saved: ${path.basename(dest)}`);
    return dest;
  } catch (error) {
    console.warn('[backup] failed:', error.message);
    return null;
  }
}
