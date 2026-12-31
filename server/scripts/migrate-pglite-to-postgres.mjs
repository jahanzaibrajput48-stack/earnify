import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { PGlite } from '@electric-sql/pglite';
import dotenv from 'dotenv';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SERVER_ROOT = path.resolve(__dirname, '..');
dotenv.config({ path: path.join(SERVER_ROOT, '.env') });

const target = (process.env.MIGRATE_TARGET || '').trim();
if (!target) {
  console.error('MIGRATE_TARGET connection string is required');
  process.exit(1);
}
const pgliteDir = path.resolve(SERVER_ROOT, process.env.PGLITE_DIR || '.pglite');
const schemaPath = path.join(SERVER_ROOT, 'src', 'seed', 'schema.sql');

const src = new PGlite(pgliteDir);
const dst = new pg.Client({ connectionString: target, connectionTimeoutMillis: 8000 });
const quote = (id) => `"${String(id).replace(/"/g, '""')}"`;

try {
  await src.waitReady;
  await dst.connect();
  await dst.query(await fs.readFile(schemaPath, 'utf8'));

  const { rows: srcTables } = await src.query(
    "SELECT table_name FROM information_schema.tables WHERE table_schema = 'public' AND table_type = 'BASE TABLE' ORDER BY table_name",
  );
  const { rows: dstTables } = await dst.query(
    "SELECT table_name FROM information_schema.tables WHERE table_schema = 'public' AND table_type = 'BASE TABLE' ORDER BY table_name",
  );
  const dstSet = new Set(dstTables.map((r) => r.table_name));
  const tables = srcTables.map((r) => r.table_name).filter((t) => dstSet.has(t));

  const srcCols = async (table) => {
    const { rows } = await src.query(
      'SELECT column_name FROM information_schema.columns WHERE table_schema = $1 AND table_name = $2 ORDER BY ordinal_position',
      ['public', table],
    );
    return rows.map((r) => r.column_name);
  };

  await dst.query('BEGIN');
  await dst.query('SET LOCAL session_replication_role = replica');
  if (tables.length) {
    await dst.query(`TRUNCATE ${tables.map(quote).join(', ')} RESTART IDENTITY CASCADE`);
  }

  let totalRows = 0;
  const report = [];
  for (const table of tables) {
    const dcols = new Set(await srcCols(table));
    const { rows: dcolRows } = await dst.query(
      "SELECT column_name FROM information_schema.columns WHERE table_schema='public' AND table_name=$1 ORDER BY ordinal_position",
      [table],
    );
    const colInfo = await dst.query("SELECT column_name, data_type FROM information_schema.columns WHERE table_schema='public' AND table_name=$1",[table]);
    const jsonCols = new Set(colInfo.rows.filter(r=>r.data_type==='json'||r.data_type==='jsonb').map(r=>r.column_name));
    const cols = dcolRows.map((r) => r.column_name).filter((c) => dcols.has(c));
    if (!cols.length) continue;
    const colList = cols.map(quote).join(', ');
    const { rows } = await src.query(`SELECT ${colList} FROM ${quote(table)}`);
    const batchSize = Math.max(1, Math.min(500, Math.floor(60000 / cols.length)));
    for (let i = 0; i < rows.length; i += batchSize) {
      const chunk = rows.slice(i, i + batchSize);
      const params = [];
      const tuples = chunk.map((row) => {
        const holders = cols.map((c) => {
          const val = row[c];
          params.push(jsonCols.has(c) && val !== null && typeof val !== 'string' ? JSON.stringify(val) : val);
          return `$${params.length}`;
        });
        return `(${holders.join(', ')})`;
      });
      await dst.query(`INSERT INTO ${quote(table)} (${colList}) VALUES ${tuples.join(', ')}`, params);
    }
    const { rows: cnt } = await dst.query(`SELECT COUNT(*)::int AS c FROM ${quote(table)}`);
    report.push({ table, rows: rows.length, target: cnt[0].c });
    totalRows += rows.length;
  }

  const seqTables = ['user_levels', 'hashtags', 'stock_price_history', 'admin_audit_logs'];
  for (const table of seqTables) {
    if (!tables.includes(table)) continue;
    await dst.query(
      `SELECT setval(pg_get_serial_sequence($1, 'id'), COALESCE((SELECT MAX(id) FROM ${quote(table)}), 1), (SELECT MAX(id) FROM ${quote(table)}) IS NOT NULL)`,
      [table],
    );
  }

  await dst.query('COMMIT');
  const mismatches = report.filter((r) => r.rows !== r.target);
  for (const r of report) console.log(`${r.table.padEnd(24)} ${String(r.rows).padStart(6)} -> ${String(r.target).padStart(6)}`);
  console.log(`Tables copied: ${report.length}, total rows: ${totalRows}, mismatches: ${mismatches.length}`);
  if (mismatches.length) process.exitCode = 1;
} catch (error) {
  await dst.query('ROLLBACK').catch(() => {});
  console.error('MIGRATION FAILED:', error.message);
  process.exitCode = 1;
} finally {
  await dst.end().catch(() => {});
  await src.close().catch(() => {});
}
