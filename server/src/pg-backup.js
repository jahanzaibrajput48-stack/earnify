import fs from 'node:fs/promises';
import fsSync from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { promisify } from 'node:util';
import { query } from './db.js';
import { SERVER_ROOT } from './config.js';

const gzip = promisify(zlib.gzip);
const BACKUP_DIR = path.join(SERVER_ROOT, 'backups');
const KEEP_BY_LABEL = { clean: 5, auto: 12 };
const MIN_FREE_BYTES = 600 * 1024 * 1024;
let inFlight = false;

export async function backupPostgres(label = 'clean') {
  if (inFlight) return null;
  inFlight = true;
  try {
    await fs.mkdir(BACKUP_DIR, { recursive: true });
    const stat = fsSync.statfsSync ? fsSync.statfsSync(BACKUP_DIR) : null;
    if (stat && Number(stat.bavail) * Number(stat.bsize) < MIN_FREE_BYTES) return null;
    const { rows: tableRows } = await query(
      "SELECT table_name FROM information_schema.tables WHERE table_schema = 'public' AND table_type = 'BASE TABLE' ORDER BY table_name",
    );
    const dump = { createdAt: new Date().toISOString(), tables: {} };
    for (const { table_name: table } of tableRows) {
      const { rows } = await query(`SELECT * FROM "${String(table).replace(/"/g, '""')}"`);
      dump.tables[table] = rows;
    }
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const prefix = `postgres-${label}-`;
    const file = path.join(BACKUP_DIR, `${prefix}${stamp}.json.gz`);
    await fs.writeFile(file, await gzip(Buffer.from(JSON.stringify(dump))));
    const files = (await fs.readdir(BACKUP_DIR)).filter((f) => f.startsWith(prefix)).sort();
    const keep = KEEP_BY_LABEL[label] ?? 5;
    for (const old of files.slice(0, Math.max(0, files.length - keep))) {
      await fs.rm(path.join(BACKUP_DIR, old), { force: true });
    }
    console.log(`[backup] postgres ${label} saved (${path.basename(file)})`);
    return file;
  } catch (error) {
    console.warn('[backup] postgres backup failed:', error.message);
    return null;
  } finally {
    inFlight = false;
  }
}
