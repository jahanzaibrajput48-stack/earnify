// Global client error reporter: crashes and unhandled rejections go to the
// server's alert stream so the admin panel's Monitors tab can surface them.

const COOLDOWN_MS = 60000;
const MAX_REPORTS = 12;

export function initErrorReporter() {
  if (typeof window === 'undefined' || window.__earnifyErrorReporter) return;
  window.__earnifyErrorReporter = true;

  const seen = new Map();
  let sent = 0;

  const shouldIgnore = (message) => {
    if (!message) return true;
    return /ResizeObserver loop|Script error\.?$|chunk.*failed|Failed to fetch dynamically imported module|Importing a module script failed|user aborted|AbortError|The play\(\) request was interrupted/i.test(message);
  };

  const report = (kind, message, stack = '') => {
    if (sent >= MAX_REPORTS) return;
    const clean = String(message || '').trim().slice(0, 300);
    if (shouldIgnore(clean)) return;
    const page = `${window.location.pathname}${window.location.hash || ''}`.slice(0, 200);
    const key = `${kind}:${clean.slice(0, 90)}:${page}`;
    const now = Date.now();
    const last = seen.get(key);
    if (last && now - last < COOLDOWN_MS) return;
    seen.set(key, now);
    sent += 1;
    try {
      fetch('/api/client-errors', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        keepalive: true,
        body: JSON.stringify({
          kind,
          message: clean,
          stack: String(stack || '').slice(0, 1500),
          page,
        }),
      }).catch(() => {});
    } catch { /* reporting must never throw */ }
  };

  window.addEventListener('error', (event) => {
    if (event?.target && event.target !== window && event.target.tagName) return;
    const err = event?.error;
    report('error', event?.message || err?.message || 'Unknown error', err?.stack || '');
  });

  window.addEventListener('unhandledrejection', (event) => {
    const reason = event?.reason;
    const message = reason?.message || (typeof reason === 'string' ? reason : '') || 'Unhandled promise rejection';
    report('unhandledrejection', message, reason?.stack || '');
  });
}
