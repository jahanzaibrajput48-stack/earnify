export class ApiError extends Error {
  constructor(message, code, details, status) {
    super(message);
    this.code = code;
    this.details = details;
    this.status = status;
  }
}

async function request(path, { method = 'GET', body, headers = {}, raw = false, timeoutMs = 0 } = {}) {
  const options = {
    method,
    credentials: 'include',
    headers: { ...headers },
  };
  if (body instanceof FormData) {
    options.body = body;
  } else if (body !== undefined) {
    options.headers['Content-Type'] = 'application/json';
    options.body = JSON.stringify(body);
  }
  let timer = null;
  if (timeoutMs > 0 && typeof AbortController !== 'undefined') {
    const controller = new AbortController();
    options.signal = controller.signal;
    timer = setTimeout(() => controller.abort(), timeoutMs);
  }
  let response;
  try {
    response = await fetch(`/api${path}`, options);
  } catch (err) {
    if (err?.name === 'AbortError') {
      throw new ApiError('Request time out ho gayi — internet dheemi lag rahi hai. Dobara try karein.', 'TIMEOUT', null, 0);
    }
    throw new ApiError('Cannot reach the Earnify server. Is the API running?', 'NETWORK_ERROR', null, 0);
  } finally {
    if (timer) clearTimeout(timer);
  }
  let data = null;
  const type = response.headers.get('content-type') || '';
  if (type.includes('application/json')) {
    data = await response.json().catch(() => null);
  }
  if (!response.ok) {
    const authPath = path.startsWith('/auth/login') || path.startsWith('/auth/register') || path.startsWith('/auth/otp');
    if (response.status === 401 && path !== '/auth/me' && !authPath) {
      window.dispatchEvent(new CustomEvent('earnify:unauth'));
    }
    throw new ApiError(
      data?.error?.message || 'Something went wrong. Please try again.',
      data?.error?.code || 'REQUEST_FAILED',
      data?.error?.details,
      response.status,
    );
  }
  return raw ? response : data;
}

export const api = {
  get: (path, opts) => request(path, opts || {}),
  post: (path, body) => request(path, { method: 'POST', body }),
  put: (path, body) => request(path, { method: 'PUT', body }),
  patch: (path, body) => request(path, { method: 'PATCH', body }),
  delete: (path, body) => request(path, { method: 'DELETE', body }),
  upload: (path, formData, opts = {}) => request(path, { method: 'POST', body: formData, ...opts }),
  uploadPatch: (path, formData) => request(path, { method: 'PATCH', body: formData }),
};

export function qs(params) {
  const search = new URLSearchParams();
  Object.entries(params || {}).forEach(([key, value]) => {
    if (value !== undefined && value !== null && value !== '') search.set(key, value);
  });
  const text = search.toString();
  return text ? `?${text}` : '';
}

// When the frontend is hosted separately (e.g. Vercel static deployment), REST
// calls and /uploads still go through same-origin rewrites, but WebSockets must
// connect straight to the API host with a short-lived ticket from /auth/ws-ticket.
const WS_ORIGIN = (() => {
  if (typeof window === 'undefined') return '';
  const configured = String(import.meta.env.VITE_API_ORIGIN || '').trim().replace(/\/+$/, '');
  if (configured) return configured;
  if (/\.vercel\.app$/i.test(window.location.hostname)) return 'https://earnify.dpdns.org';
  return '';
})();

export async function buildWsUrl(path) {
  const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  if (!WS_ORIGIN) return `${proto}//${window.location.host}${path}`;
  const { ticket } = await api.get('/auth/ws-ticket');
  const target = new URL(path, `${WS_ORIGIN}/`);
  target.protocol = WS_ORIGIN.startsWith('https:') ? 'wss:' : 'ws:';
  if (ticket) target.searchParams.set('ticket', ticket);
  return target.toString();
}
