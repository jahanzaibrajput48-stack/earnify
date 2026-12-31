import fs from 'node:fs/promises';
import fsSync from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import dotenv from 'dotenv';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SERVER_ROOT = path.resolve(__dirname, '..');
dotenv.config({ path: path.join(SERVER_ROOT, '.env') });

const logPath = path.join(SERVER_ROOT, 'cloud-restore.log');
const writeLog = (line) => {
  try { fsSync.appendFileSync(logPath, `${line}\n`); } catch { /* ignore */ }
};

const file = process.argv[2];
const target = (process.env.DATABASE_URL || '').trim();
if (!file || !target) {
  console.error('Usage: DATABASE_URL=... node scripts/restore-postgres.mjs <backup.json.gz>');
  process.exit(1);
}
try { fsSync.writeFileSync(logPath, ''); } catch { /* ignore */ }
const quote = (id) => `"${String(id).replace(/"/g, '""')}"`;

let dst;
try {
  const dump = JSON.parse(zlib.gunzipSync(await fs.readFile(path.resolve(file))).toString('utf8'));
  dst = new pg.Client({ connectionString: target, connectionTimeoutMillis: 20000 });
  await dst.connect();
  writeLog('Connected to target database.');
  await dst.query(await fs.readFile(path.join(SERVER_ROOT, 'src', 'seed', 'schema.sql'), 'utf8'));

  const { rows: tableRows } = await dst.query(
    "SELECT table_name FROM information_schema.tables WHERE table_schema = 'public' AND table_type = 'BASE TABLE' ORDER BY table_name",
  );
  const dbTables = tableRows.map((r) => r.table_name);
  const dbTableSet = new Set(dbTables);
  const { rows: colRows } = await dst.query(
    "SELECT table_name, column_name, data_type FROM information_schema.columns WHERE table_schema = 'public' ORDER BY table_name, ordinal_position",
  );
  const colsByTable = new Map();
  const jsonByTable = new Map();
  for (const r of colRows) {
    if (!colsByTable.has(r.table_name)) colsByTable.set(r.table_name, []);
    colsByTable.get(r.table_name).push(r.column_name);
    if (r.data_type === 'json' || r.data_type === 'jsonb') {
      if (!jsonByTable.has(r.table_name)) jsonByTable.set(r.table_name, new Set());
      jsonByTable.get(r.table_name).add(r.column_name);
    }
  }

  const { rows: fkRows } = await dst.query(`
    SELECT tc.table_name AS child, ccu.table_name AS parent, kcu.column_name AS col
    FROM information_schema.table_constraints tc
    JOIN information_schema.key_column_usage kcu
      ON tc.constraint_name = kcu.constraint_name AND tc.table_schema = kcu.table_schema
    JOIN information_schema.constraint_column_usage ccu
      ON ccu.constraint_name = tc.constraint_name AND ccu.table_schema = tc.table_schema
    WHERE tc.constraint_type = 'FOREIGN KEY' AND tc.table_schema = 'public'
  `);
  const deps = new Map(dbTables.map((t) => [t, new Set()]));
  const selfCols = new Map();
  for (const r of fkRows) {
    if (r.child === r.parent) {
      if (!selfCols.has(r.child)) selfCols.set(r.child, new Set());
      selfCols.get(r.child).add(r.col);
    } else if (deps.has(r.child) && deps.has(r.parent)) {
      deps.get(r.child).add(r.parent);
    }
  }
  const indeg = new Map(dbTables.map((t) => [t, deps.get(t).size]));
  const queue = dbTables.filter((t) => indeg.get(t) === 0);
  const order = [];
  while (queue.length) {
    const table = queue.shift();
    order.push(table);
    for (const [child, parents] of deps) {
      if (!parents.has(table)) continue;
      indeg.set(child, indeg.get(child) - 1);
      if (indeg.get(child) === 0) queue.push(child);
    }
  }
  for (const t of dbTables) if (!order.includes(t)) order.push(t);

  const { rows: pkRows } = await dst.query(`
    SELECT tc.table_name, kcu.column_name
    FROM information_schema.table_constraints tc
    JOIN information_schema.key_column_usage kcu
      ON tc.constraint_name = kcu.constraint_name AND tc.table_schema = kcu.table_schema
    WHERE tc.constraint_type = 'PRIMARY KEY' AND tc.table_schema = 'public'
    ORDER BY tc.table_name, kcu.ordinal_position
  `);
  const pkByTable = new Map();
  for (const r of pkRows) {
    if (!pkByTable.has(r.table_name)) pkByTable.set(r.table_name, []);
    pkByTable.get(r.table_name).push(r.column_name);
  }

  await dst.query('BEGIN');
  await dst.query(`TRUNCATE ${dbTables.map((t) => quote(t)).join(', ')} RESTART IDENTITY CASCADE`);

  let totalRows = 0;
  const report = [];
  for (const table of order) {
    const rows = dump.tables?.[table] || [];
    const dbCols = new Set(colsByTable.get(table) || []);
    const cols = (rows.length ? Object.keys(rows[0]) : colsByTable.get(table) || []).filter((c) => dbCols.has(c));
    const selfSet = selfCols.get(table) || new Set();
    if (cols.length && rows.length) {
      const colList = cols.map(quote).join(', ');
      const jsonCols = jsonByTable.get(table) || new Set();
      const batchSize = Math.max(1, Math.min(500, Math.floor(60000 / cols.length)));
      for (let i = 0; i < rows.length; i += batchSize) {
        const params = [];
        const tuples = rows.slice(i, i + batchSize).map((row) => {
          const holders = cols.map((c) => {
            if (selfSet.has(c)) {
              params.push(null);
            } else {
              const val = row[c];
              params.push(jsonCols.has(c) && val !== null && typeof val !== 'string' ? JSON.stringify(val) : val);
            }
            return `$${params.length}`;
          });
          return `(${holders.join(', ')})`;
        });
        await dst.query(`INSERT INTO ${quote(table)} (${colList}) VALUES ${tuples.join(', ')}`, params);
      }
    }
    const { rows: cnt } = await dst.query(`SELECT COUNT(*)::int AS c FROM ${quote(table)}`);
    report.push({ table, rows: rows.length, target: cnt[0].c });
    totalRows += rows.length;
  }

  for (const table of order) {
    const selfSet = selfCols.get(table);
    if (!selfSet?.size) continue;
    const rows = dump.tables?.[table] || [];
    const pk = pkByTable.get(table) || [];
    if (pk.length !== 1) throw new Error(`Cannot restore self-references for ${table}: composite primary key`);
    for (const row of rows) {
      for (const col of selfSet) {
        if (row[col] === null || row[col] === undefined) continue;
        await dst.query(
          `UPDATE ${quote(table)} SET ${quote(col)} = $1 WHERE ${quote(pk[0])} = $2`,
          [row[col], row[pk[0]]],
        );
      }
    }
  }

  const { rows: seqCols } = await dst.query(
    "SELECT table_name, column_name FROM information_schema.columns WHERE table_schema = 'public' AND column_default LIKE 'nextval(%'",
  );
  for (const s of seqCols) {
    const { rows: seqRow } = await dst.query(
      "SELECT pg_get_serial_sequence(format('%I.%I', 'public', $1::text), $2::text) AS seq",
      [s.table_name, s.column_name],
    );
    const seq = seqRow[0]?.seq;
    if (!seq) continue;
    await dst.query(
      `SELECT setval($1::regclass, COALESCE((SELECT MAX(${quote(s.column_name)}) FROM ${quote(s.table_name)}), 1), (SELECT MAX(${quote(s.column_name)}) FROM ${quote(s.table_name)}) IS NOT NULL)`,
      [seq],
    );
  }
  await dst.query('COMMIT');

  const mismatches = report.filter((r) => r.rows !== r.target);
  const lines = report.map((r) => `${r.table.padEnd(24)} ${String(r.rows).padStart(6)} -> ${String(r.target).padStart(6)}`);
  lines.push(`Restored ${report.length} tables, ${totalRows} rows from ${path.basename(file)}. Mismatches: ${mismatches.length}`);
  for (const line of lines) { console.log(line); writeLog(line); }
  if (mismatches.length) process.exitCode = 1;
} catch (error) {
  await dst?.query('ROLLBACK').catch(() => {});
  const message = `RESTORE FAILED: ${error.message}`;
  console.error(message);
  writeLog(message);
  if (error.code) writeLog(`Code: ${error.code}`);
  process.exitCode = 1;
} finally {
  await dst?.end().catch(() => {});
}
