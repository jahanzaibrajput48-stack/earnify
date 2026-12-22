import jwt from 'jsonwebtoken';
import { config } from '../config.js';
import { query } from '../db.js';
import { createAlert } from './alerts.js';

export const SENTINEL_ROLES = {
  app_qa: {
    label: 'App QA',
    duty: 'API probes, server 5xx aur client runtime errors/glitches pakar kar report karta hai.',
    count: 4000,
  },
  live_guard: {
    label: 'Live security',
    duty: 'Live par 18+ content detect hote hi critical alert admin ko bhejta hai.',
    count: 3000,
  },
  algo_audit: {
    label: 'Algorithm audit',
    duty: 'Feed/reels ranking, duplicates aur author diversity check karta hai.',
    count: 3000,
  },
};

const state = {
  lastQa: null,
  lastAlgo: null,
  qaRunning: false,
  algoRunning: false,
};

let qaTimer = null;
let algoTimer = null;
let started = false;

const agentCache = new Map();

async function agentFor(role) {
  if (agentCache.has(role)) return agentCache.get(role);
  try {
    const { rows } = await query(
      "SELECT id, username, token_version FROM users WHERE sentinel_role = $1 AND status = 'active' ORDER BY username ASC LIMIT 1",
      [role],
    );
    if (!rows[0]) return null;
    agentCache.set(role, rows[0]);
    return rows[0];
  } catch {
    return null;
  }
}

function tokenFor(agent) {
  return jwt.sign({ sub: agent.id, tv: Number(agent.token_version || 0) }, config.jwtSecret, { expiresIn: '2h' });
}

function baseUrl() {
  return `http://127.0.0.1:${config.port}`;
}

async function probeCheck(name, path, { token = null, maxMs = 4500, validate } = {}) {
  const startedAt = Date.now();
  try {
    const res = await fetch(`${baseUrl()}${path}`, {
      headers: token ? { Cookie: `${config.cookieName}=${token}` } : {},
      signal: AbortSignal.timeout(9000),
    });
    const ms = Date.now() - startedAt;
    let data = null;
    try {
      data = await res.json();
    } catch {
      data = null;
    }
    if (res.status !== 200) {
      return { name, ok: false, status: res.status, ms, issue: `HTTP ${res.status} ${data?.error?.code || ''}`.trim() };
    }
    if (validate && !validate(data)) {
      return { name, ok: false, status: res.status, ms, issue: 'invalid_response_shape' };
    }
    return { name, ok: true, status: res.status, ms, issue: ms > maxMs ? `slow_${ms}ms` : '' };
  } catch (error) {
    return { name, ok: false, status: 0, ms: Date.now() - startedAt, issue: error?.name || 'network_error' };
  }
}

export async function runQaProbe() {
  if (state.qaRunning) return state.lastQa;
  state.qaRunning = true;
  try {
    const agent = await agentFor('app_qa');
    if (!agent) return null;
    const token = tokenFor(agent);
    const checks = await Promise.all([
      probeCheck('signal', '/api/signal', { maxMs: 2500, validate: (d) => d?.ok === true }),
      probeCheck('health', '/api/health', { maxMs: 3500, validate: (d) => d?.ok === true && Boolean(d.database) }),
      probeCheck('auth_me', '/api/auth/me', { token, maxMs: 3500, validate: (d) => Boolean(d?.user?.id || d?.id) }),
      probeCheck('feed_foryou', '/api/feed?tab=foryou&limit=6', { token, maxMs: 5000, validate: (d) => Array.isArray(d?.items) }),
      probeCheck('feed_reels', '/api/feed?tab=foryou&kind=reels&limit=6', { token, maxMs: 5000, validate: (d) => Array.isArray(d?.items) }),
      probeCheck('feed_following', '/api/feed?tab=following&limit=6', { token, maxMs: 5000, validate: (d) => Array.isArray(d?.items) }),
      probeCheck('live_active', '/api/live/active', { token, maxMs: 5000, validate: (d) => d && (Array.isArray(d.items) || Array.isArray(d.lives) || Array.isArray(d.slides) || Array.isArray(d.rooms)) }),
      probeCheck('live_gifts', '/api/live/gifts', { token, maxMs: 3500, validate: (d) => Array.isArray(d?.items) }),
    ]);
    const failures = checks.filter((c) => !c.ok);
    const slow = checks.filter((c) => c.ok && c.issue);
    for (const check of failures) {
      await createAlert({
        category: 'glitch',
        severity: 'warning',
        title: `App glitch: ${check.name} fail (${check.issue})`,
        detail: JSON.stringify({ probe: 'qa', check: check.name, status: check.status, ms: check.ms, issue: check.issue }),
        fingerprint: `qa:${check.name}:${check.issue}`,
        sourceRole: 'app_qa',
        reportedBy: agent.id,
        referenceType: 'api',
        referenceId: check.name,
        dedupeMs: 5 * 60 * 1000,
      });
    }
    for (const check of slow) {
      await createAlert({
        category: 'glitch',
        severity: 'info',
        title: `App slow: ${check.name} (${check.ms}ms)`,
        detail: JSON.stringify({ probe: 'qa', check: check.name, ms: check.ms, issue: check.issue }),
        fingerprint: `qa:slow:${check.name}`,
        sourceRole: 'app_qa',
        reportedBy: agent.id,
        referenceType: 'api',
        referenceId: check.name,
        dedupeMs: 10 * 60 * 1000,
      });
    }
    state.lastQa = {
      at: new Date().toISOString(),
      ok: failures.length === 0,
      agent: { id: agent.id, username: agent.username },
      totalMs: checks.reduce((max, c) => Math.max(max, c.ms), 0),
      checks: checks.map((c) => ({ name: c.name, ok: c.ok, status: c.status, ms: c.ms, issue: c.issue })),
    };
    return state.lastQa;
  } catch (error) {
    state.lastQa = { at: new Date().toISOString(), ok: false, checks: [], error: error?.message || 'probe_crash' };
    return state.lastQa;
  } finally {
    state.qaRunning = false;
  }
}

function analyzeFeed(items, label) {
  const list = Array.isArray(items) ? items : [];
  const ids = list.map((item) => item?.id).filter(Boolean);
  const uniqueIds = new Set(ids);
  const duplicateIds = ids.filter((id, index) => ids.indexOf(id) !== index);
  const authorIds = list.map((item) => item?.author?.id || item?.userId || 'unknown');
  let maxRun = 0;
  let run = 0;
  let prev = null;
  for (const authorId of authorIds) {
    run = authorId === prev ? run + 1 : 1;
    prev = authorId;
    if (run > maxRun) maxRun = run;
  }
  const adCount = list.filter((item) => item?.type === 'ad' || item?.isAd || item?.ad).length;
  const liveCount = list.filter((item) => item?.type === 'live').length;
  return {
    label,
    count: list.length,
    uniqueIds: uniqueIds.size,
    duplicateCount: duplicateIds.length,
    uniqueAuthors: new Set(authorIds).size,
    maxAuthorRun: maxRun,
    adCount,
    liveCount,
  };
}

export async function runAlgoAudit() {
  if (state.algoRunning) return state.lastAlgo;
  state.algoRunning = true;
  try {
    const agent = await agentFor('algo_audit');
    if (!agent) return null;
    const token = tokenFor(agent);
    const startedAt = Date.now();
    const fetchFeed = async (path) => {
      const res = await fetch(`${baseUrl()}${path}`, {
        headers: { Cookie: `${config.cookieName}=${token}` },
        signal: AbortSignal.timeout(9000),
      });
      let data = null;
      try {
        data = await res.json();
      } catch {
        data = null;
      }
      return { status: res.status, data };
    };
    const [forYouRes, reelsRes, publishedRes] = await Promise.all([
      fetchFeed('/api/feed?tab=foryou&limit=20'),
      fetchFeed('/api/feed?tab=foryou&kind=reels&limit=20'),
      query("SELECT COUNT(*)::int AS c FROM posts WHERE status = 'published'"),
    ]);
    const latencyMs = Date.now() - startedAt;
    const publishedPosts = Number(publishedRes.rows[0]?.c || 0);
    const foryou = analyzeFeed(forYouRes.data?.items, 'foryou');
    const reels = analyzeFeed(reelsRes.data?.items, 'reels');
    const anomalies = [];

    if (forYouRes.status !== 200) anomalies.push({ code: `http_${forYouRes.status}`, message: `For You feed HTTP ${forYouRes.status}` });
    if (reelsRes.status !== 200) anomalies.push({ code: `reels_http_${reelsRes.status}`, message: `Reels feed HTTP ${reelsRes.status}` });
    if (forYouRes.status === 200 && foryou.count === 0 && publishedPosts > 0) {
      anomalies.push({ code: 'empty_foryou', message: `For You empty jabke ${publishedPosts} published posts hain` });
    }
    for (const feed of [foryou, reels]) {
      if (feed.duplicateCount > 0) {
        anomalies.push({ code: `${feed.label}_duplicates`, message: `${feed.label}: ${feed.duplicateCount} duplicate posts ek hi feed page me` });
      }
      if (feed.count >= 8 && feed.uniqueAuthors >= 2 && feed.maxAuthorRun >= 5) {
        anomalies.push({ code: `${feed.label}_author_run`, message: `${feed.label}: ek hi author ke ${feed.maxAuthorRun} lagataar posts` });
      }
      if (feed.count >= 8 && feed.adCount > feed.count / 2) {
        anomalies.push({ code: `${feed.label}_too_many_ads`, message: `${feed.label}: ${feed.adCount}/${feed.count} ads` });
      }
    }
    if (latencyMs > 7000) anomalies.push({ code: 'slow_feed', message: `Feed audit slow: ${latencyMs}ms` });

    for (const anomaly of anomalies) {
      await createAlert({
        category: 'algorithm',
        severity: 'warning',
        title: `Algorithm issue: ${anomaly.message}`,
        detail: JSON.stringify({ anomaly, foryou, reels, publishedPosts, latencyMs }),
        fingerprint: `algo:${anomaly.code}`,
        sourceRole: 'algo_audit',
        reportedBy: agent.id,
        referenceType: 'feed',
        referenceId: anomaly.code,
        dedupeMs: 10 * 60 * 1000,
      });
    }

    state.lastAlgo = {
      at: new Date().toISOString(),
      ok: anomalies.length === 0,
      agent: { id: agent.id, username: agent.username },
      latencyMs,
      publishedPosts,
      foryou,
      reels,
      anomalies: anomalies.map((a) => a.message),
    };
    return state.lastAlgo;
  } catch (error) {
    state.lastAlgo = { at: new Date().toISOString(), ok: false, anomalies: [`audit crash: ${error?.message || error}`] };
    await createAlert({
      category: 'algorithm',
      severity: 'warning',
      title: 'Algorithm audit crash',
      detail: String(error?.message || error).slice(0, 400),
      fingerprint: 'algo:crash',
      sourceRole: 'algo_audit',
      dedupeMs: 10 * 60 * 1000,
    });
    return state.lastAlgo;
  } finally {
    state.algoRunning = false;
  }
}

export function startSentinel() {
  if (started) return;
  started = true;
  const qaFirst = setTimeout(() => { runQaProbe().catch(() => {}); }, 6000);
  const algoFirst = setTimeout(() => { runAlgoAudit().catch(() => {}); }, 12000);
  qaFirst.unref?.();
  algoFirst.unref?.();
  qaTimer = setInterval(() => { runQaProbe().catch(() => {}); }, 60 * 1000);
  algoTimer = setInterval(() => { runAlgoAudit().catch(() => {}); }, 5 * 60 * 1000);
  qaTimer.unref?.();
  algoTimer.unref?.();
}

export function stopSentinel() {
  started = false;
  if (qaTimer) clearInterval(qaTimer);
  if (algoTimer) clearInterval(algoTimer);
  qaTimer = null;
  algoTimer = null;
  agentCache.clear();
}

export function getSentinelState() {
  return {
    roles: SENTINEL_ROLES,
    lastQa: state.lastQa,
    lastAlgo: state.lastAlgo,
  };
}
