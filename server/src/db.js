import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { PGlite } from '@electric-sql/pglite';
import { config } from './config.js';
import { BOOT_BACKUP_STALE_MS, newestBackupAgeMs, snapshotDataDir } from './backup.js';
import { repairCheckpoint } from './pglite-repair.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

let pool = null;
let pglite = null;

export const dbMode = config.databaseUrl ? 'postgres' : 'pglite';

export async function initDb() {
  if (pool || pglite) return;
  if (config.databaseUrl) {
    pool = new pg.Pool({
      connectionString: config.databaseUrl,
      max: 10,
      connectionTimeoutMillis: 8000,
    });
    await pool.query('SELECT 1');
    return;
  }
  if (newestBackupAgeMs() > BOOT_BACKUP_STALE_MS) {
    await snapshotDataDir(config.pgliteDir, 'preboot');
  }
  const pgliteOptions = { relaxedDurability: config.pgliteRelaxedDurability };
  try {
    pglite = new PGlite(config.pgliteDir, pgliteOptions);
    await pglite.waitReady;
  } catch (error) {
    const failed = pglite;
    pglite = null;
    await failed?.close().catch(() => {});
    await snapshotDataDir(config.pgliteDir, 'prerepair');
    const repaired = repairCheckpoint(config.pgliteDir);
    if (!repaired) throw error;
    pglite = new PGlite(config.pgliteDir, pgliteOptions);
    await pglite.waitReady;
    console.warn('[db] recovered automatically after checkpoint repair');
  }
}

function normalize(result) {
  const rows = result?.rows ?? [];
  return {
    rows,
    rowCount:
      typeof result?.affectedRows === 'number'
        ? result.affectedRows
        : typeof result?.rowCount === 'number'
          ? result.rowCount
          : rows.length,
  };
}

export async function query(sql, params = []) {
  if (pool) return normalize(await pool.query(sql, params));
  if (!pglite) throw new Error('Database not initialised');
  return normalize(await pglite.query(sql, params));
}

export async function execScript(sql) {
  if (pool) {
    await pool.query(sql);
    return;
  }
  if (!pglite) throw new Error('Database not initialised');
  await pglite.exec(sql);
}

export async function withTx(fn) {
  if (pool) {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const result = await fn({ query: async (sql, params = []) => normalize(await client.query(sql, params)) });
      await client.query('COMMIT');
      return result;
    } catch (error) {
      try {
        await client.query('ROLLBACK');
      } catch {
        /* connection already broken */
      }
      throw error;
    } finally {
      client.release();
    }
  }
  if (!pglite) throw new Error('Database not initialised');
  return pglite.transaction(async (tx) =>
    fn({ query: async (sql, params = []) => normalize(await tx.query(sql, params)) }),
  );
}

export async function applySchema() {
  const schema = await fs.readFile(path.join(__dirname, 'seed', 'schema.sql'), 'utf8');
  await execScript(schema);
}

export async function closeDb() {
  if (pool) await pool.end();
  if (pglite) await pglite.close();
  pool = null;
  pglite = null;
}
