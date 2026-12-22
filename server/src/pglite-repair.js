import fs from 'node:fs';
import path from 'node:path';

// PGlite ships PostgreSQL 19 (control version 1905). When the process is killed
// hard, the WAL tail can lose its final checkpoint record and the next boot dies
// with "PGlite failed to initialize properly". This module finds the newest
// CRC-valid checkpoint record still on disk and re-points pg_control at it,
// which is what pg_resetwal would do.

const CONTROL_CRC_OFFSET = 308;
const CHECKPOINT_COPY_OFFSET = 40;
const CHECKPOINT_COPY_SIZE = 96;
const CONTROL_FILE_SIZE = 8192;
const CONTROL_VERSION = 1905;
const SEGMENT_SIZE = 16 * 1024 * 1024;
const MAX_RECORD = 2 * 1024 * 1024;
const EPOCH_2000 = 946684800;

const crcTable = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i += 1) {
    let c = i;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? (c >>> 1) ^ 0x82f63b78 : c >>> 1;
    table[i] = c >>> 0;
  }
  return table;
})();

function crc32c(bytes, init = 0xffffffff) {
  let c = init;
  for (let i = 0; i < bytes.length; i += 1) c = crcTable[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  return c >>> 0;
}

function recordCrcOk(buf, off, len) {
  let c = crc32c(buf.subarray(off + 24, off + len));
  c = crc32c(buf.subarray(off, off + 20), c);
  return ((c ^ 0xffffffff) >>> 0) === buf.readUInt32LE(off + 20);
}

function validateControl(buf) {
  if (buf.length < CONTROL_FILE_SIZE) return false;
  if (buf.readUInt32LE(8) !== CONTROL_VERSION) return false;
  if (buf.readUInt32LE(212) !== 8) return false; // maxAlign
  if (buf.readDoubleLE(216) !== 1234567) return false; // floatFormat
  const stored = buf.readUInt32LE(CONTROL_CRC_OFFSET);
  const actual = (crc32c(buf.subarray(0, CONTROL_CRC_OFFSET)) ^ 0xffffffff) >>> 0;
  return stored === actual;
}

function segmentBase(name) {
  const log = BigInt(`0x${name.slice(8, 16)}`);
  const seg = BigInt(`0x${name.slice(16, 24)}`);
  return (log << 32n) | (seg * BigInt(SEGMENT_SIZE));
}

function scanSegment(buf, base) {
  let best = null;
  const limit = buf.length - 24;
  for (let off = 0; off <= limit; off += 8) {
    if (buf[off + 17] !== 0) continue; // xl_rmid must be RM_XLOG_ID
    const info = buf[off + 16];
    if (info !== 0x00 && info !== 0x10) continue; // SHUTDOWN / ONLINE checkpoint
    const tot = buf.readUInt32LE(off);
    if (tot < 30 || tot > MAX_RECORD || off + tot > buf.length) continue;
    // Short-length page data header: byte 255 then 1-byte length (96 for checkpoints)
    if (buf[off + 24] !== 255 || buf[off + 25] !== CHECKPOINT_COPY_SIZE) continue;
    if (tot !== 24 + 2 + CHECKPOINT_COPY_SIZE) continue;
    const lsn = base + BigInt(off);
    const payload = buf.subarray(off + 26, off + 26 + CHECKPOINT_COPY_SIZE);
    if (payload.readBigUInt64LE(0) !== lsn) continue; // redo must equal record LSN
    if (!recordCrcOk(buf, off, tot)) continue;
    if (!best || lsn > best.lsn) best = { lsn, payload };
  }
  return best;
}

export function findRepairTarget(dataDir) {
  const walDir = path.join(dataDir, 'pg_wal');
  if (!fs.existsSync(walDir)) return null;
  const names = fs.readdirSync(walDir).filter((name) => /^[0-9A-F]{24}$/.test(name)).sort();
  let best = null;
  for (const name of names) {
    const file = path.join(walDir, name);
    let buf;
    try {
      buf = fs.readFileSync(file);
    } catch {
      continue;
    }
    if (buf.length < 40) continue;
    const found = scanSegment(buf, segmentBase(name));
    if (found && (!best || found.lsn > best.lsn)) best = { ...found, file: name };
  }
  return best;
}

export function repairCheckpoint(dataDir, { log = console } = {}) {
  const ctlPath = path.join(dataDir, 'global', 'pg_control');
  let buf;
  try {
    buf = fs.readFileSync(ctlPath);
  } catch {
    return null;
  }
  if (!validateControl(buf)) {
    log.warn('[repair] pg_control layout not recognised; refusing to patch.');
    return null;
  }
  const target = findRepairTarget(dataDir);
  if (!target) {
    log.warn('[repair] no CRC-valid checkpoint record found in pg_wal.');
    return null;
  }
  const nowSecs = Math.floor(Date.now() / 1000) - EPOCH_2000;
  buf.writeUInt32LE(6, 16); // ControlFileData->state = DB_IN_PRODUCTION
  buf.writeBigInt64LE(BigInt(nowSecs), 24); // time
  buf.writeBigUInt64LE(target.lsn, 32); // checkPoint
  target.payload.copy(buf, CHECKPOINT_COPY_OFFSET); // checkPointCopy
  buf.writeBigInt64LE(BigInt(nowSecs), CHECKPOINT_COPY_OFFSET + 72); // copy->time
  const crc = (crc32c(buf.subarray(0, CONTROL_CRC_OFFSET)) ^ 0xffffffff) >>> 0;
  buf.writeUInt32LE(crc, CONTROL_CRC_OFFSET);
  fs.writeFileSync(ctlPath, buf);
  log.warn(`[repair] pg_control re-pointed to checkpoint ${target.lsn.toString(16)} in ${target.file}`);
  return { lsn: target.lsn, file: target.file };
}
