import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

const LOG_FILE = fileURLToPath(new URL('../../live-debug.log', import.meta.url));

export function liveLog(event, data = {}) {
  try {
    fs.appendFileSync(LOG_FILE, `${JSON.stringify({ t: new Date().toISOString(), event, ...data })}\n`);
  } catch { /* logging must never break live */ }
}
