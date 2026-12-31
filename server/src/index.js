import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import express from 'express';
import helmet from 'helmet';
import cors from 'cors';
import compression from 'compression';
import cookieParser from 'cookie-parser';
import rateLimit from 'express-rate-limit';
import { ZodError } from 'zod';
import { config, SERVER_ROOT, UPLOAD_DIR } from './config.js';
import { initDb, query, applySchema, dbMode, closeDb } from './db.js';
import { attachUser } from './middleware/auth.js';
import { snapshotDataDir } from './backup.js';
import { backupPostgres } from './pg-backup.js';
import { seedDatabase, DEMO_PASSWORD } from './seed/seed.js';
import { ApiError } from './utils.js';
import authRoutes from './routes/auth.js';
import postRoutes from './routes/posts.js';
import userRoutes from './routes/users.js';
import leaderboardRoutes from './routes/leaderboard.js';
import watchRoutes from './routes/watch.js';
import walletRoutes from './routes/wallet.js';
import messageRoutes from './routes/messages.js';
import groupRoutes from './routes/groups.js';
import callRoutes from './routes/calls.js';
import settingsRoutes from './routes/settings.js';
import activityRoutes from './routes/activity.js';
import storyRoutes from './routes/stories.js';
import liveRoutes from './routes/live.js';
import { setupLiveRelay, closeLiveRelay } from './services/live-relay.js';
import boostRoutes from './routes/boosts.js';
import agencyRoutes from './routes/agency.js';
import adminRoutes from './routes/admin.js';
import prelaunchRoutes from './routes/prelaunch.js';
import monitorRoutes from './routes/monitor.js';
import emailRoutes from './routes/email.js';
import appRoutes from './routes/app.js';
import { adminLensRouter, publicLensRouter } from './routes/lenses.js';
import liveAdminRoutes from './routes/liveAdmin.js';
import { createAlert } from './services/alerts.js';
import { startSentinel, stopSentinel } from './services/sentinel.js';
import { runMaintenance } from './services/maintenance.js';
import { ensureHashtagChains } from './services/hashtags.js';
import { parseAdsterraBanner } from './services/economy.js';
import { cloudStorageEnabled, isMediaName, publicMediaUrl } from './services/storage.js';

async function bootstrapDatabase() {
  await initDb();
  if (!config.autoSetup) return;
  await applySchema();
  const chained = await ensureHashtagChains();
  if (chained) console.log(`[hashtags] built chains for ${chained} legacy hashtag(s)`);
  const { rows } = await query('SELECT COUNT(*)::int AS c FROM users');
  if (Number(rows[0].c) === 0 && process.env.SEED_DEMO === '1') {
    await seedDatabase({ silent: true });
    console.log(`[db] Demo data seeded (${dbMode}). Every demo account uses ${DEMO_PASSWORD}`);
  }
}

function createApp({ onShutdownRequest } = {}) {
  const app = express();
  // TRUST_PROXY=1 is set by the online tunnel launcher so req.ip reflects the real
  // visitor (cf-connecting-ip) instead of the loopback socket used by cloudflared.
  if (config.isProd || process.env.TRUST_PROXY === '1') app.set('trust proxy', 1);

  // Gzip API JSON and static bundles; the tunnel carries far fewer bytes per request.
  app.use(compression());

  // Adsterra rotates banner/push hosts across these domains (keys are public in the page source).
  const adsterraHosts = [
    'https://*.highperformanceformat.com',
    'https://*.profitableratecpm.com',
    'https://*.profitablecpmgate.com',
    'https://*.profitablecpmrate.com',
    'https://*.effectivecpmnetwork.com',
    'https://*.effectivegatecpm.com',
    'https://*.toprevenuecpmgate.com',
    'https://*.adsterra.com',
    'https://*.cloudfront.net',
    'https://bicea.org',
    'https://*.bicea.org',
    'https://show-sb.com',
    'https://*.show-sb.com',
    'https://static.nresystems.com',
    'https://*.nresystems.com',
  ];
  const cspDirectives = {
    defaultSrc: ["'self'"],
    scriptSrc: [
      "'self'",
      'https://*.googlesyndication.com',
      'https://*.doubleclick.net',
      'https://adservice.google.com',
      'https://*.google.com',
      'https://fundingchoicesmessages.google.com',
      ...adsterraHosts,
    ],
    scriptSrcAttr: ["'none'"],
    styleSrc: ["'self'", "'unsafe-inline'", 'https://fonts.googleapis.com'],
    fontSrc: ["'self'", 'https://fonts.gstatic.com', 'data:'],
    imgSrc: [
      "'self'", 'data:', 'blob:', 'https:',
      'https://*.googlesyndication.com', 'https://*.doubleclick.net',
      'https://*.gstatic.com', 'https://*.googleusercontent.com', 'https://*.google.com',
    ],
    mediaSrc: ["'self'", 'blob:', 'https:'],
    connectSrc: [
      "'self'", 'ws:', 'wss:',
      'https://*.googlesyndication.com', 'https://*.doubleclick.net',
      'https://*.google.com', 'https://*.gstatic.com',
      'https://*.adtrafficquality.google', 'https://*.google-analytics.com',
      'https://*.googletagmanager.com',
      ...adsterraHosts,
    ],
    frameSrc: [
      "'self'",
      'https://googleads.g.doubleclick.net',
      'https://tpc.googlesyndication.com',
      'https://*.googlesyndication.com',
      'https://*.doubleclick.net',
      'https://*.google.com',
      ...adsterraHosts,
    ],
    objectSrc: ["'none'"],
    baseUri: ["'self'"],
    formAction: ["'self'"],
    frameAncestors: ["'self'"],
    upgradeInsecureRequests: config.isProd ? [] : null,
  };
  app.use(
    helmet({
      contentSecurityPolicy: { directives: cspDirectives },
      crossOriginEmbedderPolicy: false,
      crossOriginResourcePolicy: { policy: 'cross-origin' },
    }),
  );
  app.use(cors({ origin: config.clientOrigin, credentials: true }));
  app.use((_req, res, next) => {
    // Camera/mic are needed by live + reels; everything else stays off.
    res.setHeader('Permissions-Policy', 'camera=(self), microphone=(self), geolocation=(), payment=(), usb=()');
    next();
  });
  app.use(express.json({ limit: '2mb' }));
  app.use(express.urlencoded({ extended: false }));
  app.use(cookieParser());
  if (cloudStorageEnabled()) {
    app.get('/uploads/:file', (req, res, next) => {
      const file = String(req.params.file || '');
      if (!isMediaName(file)) return next();
      res.setHeader('Cache-Control', 'public, max-age=604800');
      res.redirect(302, publicMediaUrl(file));
    });
  }
  app.use(
    '/uploads',
    express.static(UPLOAD_DIR, {
      maxAge: '7d',
      setHeaders: (res) => {
        res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
        res.setHeader('X-Content-Type-Options', 'nosniff');
      },
    }),
  );
  // Tiny reachability signal used by the client watchdog. Registered before the
  // auth middleware and never touches the database, so it answers the moment the
  // HTTP server is back — clients then auto-reload without a manual refresh.
  app.get('/api/signal', (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.json({ ok: true, time: Date.now(), uptime: Math.round(process.uptime()) });
  });

  app.use('/api', attachUser);

  const authLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 80,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    message: { error: { code: 'RATE_LIMITED', message: 'Too many attempts. Try again in a few minutes.' } },
  });
  const otpLimiter = rateLimit({
    windowMs: 10 * 60 * 1000,
    limit: 30,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    message: { error: { code: 'RATE_LIMITED', message: 'Too many code requests. Try again shortly.' } },
  });
  const loginLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 30,
    skipSuccessfulRequests: true,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    message: { error: { code: 'RATE_LIMITED', message: 'Too many wrong attempts. Try again in 15 minutes.' } },
  });
  app.use('/api/auth/login', loginLimiter);
  app.use('/api/auth/admin-unlock', loginLimiter);
  app.use('/api/auth/login', authLimiter);
  app.use('/api/auth/register', authLimiter);
  app.use('/api/auth/otp', otpLimiter);
  app.use('/api/auth/admin-otp', otpLimiter);
  app.use('/api/auth/password', otpLimiter);
  const prelaunchLimiter = rateLimit({
    windowMs: 10 * 60 * 1000,
    limit: 30,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    message: { error: { code: 'RATE_LIMITED', message: 'Too many saves. Try again shortly.' } },
  });
  app.use('/api/prelaunch', prelaunchLimiter);

  const clientErrorLimiter = rateLimit({
    windowMs: 5 * 60 * 1000,
    limit: 30,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    message: { error: { code: 'RATE_LIMITED', message: 'Too many error reports. Please wait a moment.' } },
  });
  app.use('/api/client-errors', clientErrorLimiter);

  const isLiveStreamPath = (req) => /^\/live\/[0-9a-f-]{36}\/(stream|stream-chunk)$/i.test(req.path);
  const apiLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 1200,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    skip: (req) => req.path === '/signal' || req.path === '/health' || isLiveStreamPath(req),
    message: { error: { code: 'RATE_LIMITED', message: 'Too many requests. Please slow down.' } },
  });
  const writeLimiter = rateLimit({
    windowMs: 5 * 60 * 1000,
    limit: 300,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    skip: (req) => ['GET', 'HEAD', 'OPTIONS'].includes(req.method) || req.path.startsWith('/auth/') || isLiveStreamPath(req),
    keyGenerator: (req) => (req.user?.id ? `user:${req.user.id}` : req.ip),
    validate: false,
    message: { error: { code: 'RATE_LIMITED', message: 'Too many actions. Please wait a moment.' } },
  });
  app.use('/api', apiLimiter);
  app.use('/api', writeLimiter);

  app.get('/api/health', async (_req, res) => {
    try {
      await query('SELECT 1');
      res.json({ ok: true, database: dbMode, uptime: process.uptime() });
    } catch {
      res.status(503).json({ ok: false });
    }
  });

  app.use('/api/auth', authRoutes);
  app.use('/api', prelaunchRoutes);
  app.use('/api', postRoutes);
  app.use('/api', userRoutes);
  app.use('/api', leaderboardRoutes);
  app.use('/api', watchRoutes);
  app.use('/api', walletRoutes);
    app.use('/api', messageRoutes);
  app.use('/api', groupRoutes);
  app.use('/api', callRoutes);
  app.use('/api', settingsRoutes);
  app.use('/api', activityRoutes);
  app.use('/api', storyRoutes);
  app.use('/api', publicLensRouter);
  app.use('/api', liveRoutes);
  app.use('/api', boostRoutes);
  app.use('/api', agencyRoutes);
  app.use('/api', monitorRoutes);
  app.use('/api', emailRoutes);
  app.use('/api', appRoutes);
  app.use('/api/admin/lenses', adminLensRouter);
  app.use('/api/admin/live', liveAdminRoutes);
  app.use('/api/admin', adminRoutes);

  app.post('/api/system/shutdown', (req, res) => {
    // Local-only: refuse anything that arrived through the Cloudflare tunnel so a
    // remote visitor can never stop the server.
    const host = String(req.headers.host || '').toLowerCase();
    const proxied = req.headers['x-forwarded-for']
      || req.headers['cf-connecting-ip']
      || req.headers['cf-ray']
      || req.headers['x-forwarded-proto'];
    const localHost = host.startsWith('localhost') || host.startsWith('127.0.0.1') || host.startsWith('[::1]');
    const remote = req.socket.remoteAddress || '';
    const loopback = remote === '127.0.0.1' || remote === '::1' || remote === '::ffff:127.0.0.1';
    if (proxied || !localHost || !loopback) {
      return res.status(403).json({ error: { code: 'FORBIDDEN', message: 'Shutdown is only available locally.' } });
    }
    res.json({ ok: true, message: 'Shutting down.' });
    setTimeout(() => onShutdownRequest?.(), 150);
  });

  app.use('/api', (_req, res) => {
    res.status(404).json({ error: { code: 'NOT_FOUND', message: 'API route not found.' } });
  });

  // Live traffic serves the published release folder. Building the web app only
  // touches web/dist; a release arrives here when publish.bat copies it in.
  const releaseDir = path.resolve(SERVER_ROOT, '..', 'releases', 'live');
  const dist = fs.existsSync(path.join(releaseDir, 'index.html'))
    ? releaseDir
    : path.resolve(SERVER_ROOT, '..', 'web', 'dist');

  app.get('/version.json', (_req, res) => {
    let version = 'unpublished';
    try {
      version = fs.readFileSync(path.join(dist, 'VERSION'), 'utf8').trim() || version;
    } catch {
      // initial fallback build has no VERSION file yet
    }
    res.setHeader('Cache-Control', 'no-store');
    res.json({ version });
  });

  // AdSense requires ads.txt at the domain root with the publisher's authorized seller line.
  app.get('/ads.txt', async (_req, res) => {
    res.type('text/plain');
    res.setHeader('Cache-Control', 'public, max-age=3600');
    try {
      const { rows } = await query('SELECT adsense_client FROM platform_settings WHERE id = 1');
      const pub = String(rows[0]?.adsense_client || '').replace(/^ca-/, '').trim();
      if (/^pub-\d{10,20}$/.test(pub)) return res.send(`google.com, ${pub}, DIRECT, f08c47fec0942fa0\n`);
    } catch { /* fall through */ }
    res.send('# Earnify ads.txt — set your AdSense publisher ID in Admin → Engine settings.\n');
  });

  // Adsterra banner frame: a real same-origin document per slot (srcdoc runs on
  // about:srcdoc and Adsterra's script checks location.hostname, so it never filled).
  const ADSTERRA_FRAME_SIZES = {
    '300x250': [300, 250],
    '320x50': [320, 50],
    '728x90': [728, 90],
    '160x600': [160, 600],
    '468x60': [468, 60],
  };
  app.get('/ads-frame.html', (req, res) => {
    const keyParam = String(req.query.key || '').trim();
    const srcParam = String(req.query.src || '').trim();
    const size = ADSTERRA_FRAME_SIZES[String(req.query.size || '')];
    const parsedSrc = srcParam ? parseAdsterraBanner(srcParam) : null;
    const adSrc = parsedSrc?.src || '';
    const key = parsedSrc?.key || (/^[a-zA-Z0-9]{8,64}$/.test(keyParam) ? keyParam : '');
    if (!size || !key || (srcParam && !adSrc)) {
      res.status(400).type('text/plain').send('Invalid ad frame');
      return;
    }
    const [width, height] = size;
    const scriptSrc = adSrc || `https://www.highperformanceformat.com/${key}/invoke.js`;
    res.setHeader('Cache-Control', 'public, max-age=300');
    // Dedicated policy for the ad-only document: the inline atOptions snippet must
    // run and Adsterra creatives rotate arbitrary third-party domains, so https: is
    // allowed here (this frame renders nothing but the ad). Main app CSP stays strict.
    res.setHeader('Content-Security-Policy', [
      "default-src 'none'",
      "script-src 'unsafe-inline' 'unsafe-eval' https:",
      "connect-src https:",
      'frame-src https:',
      "worker-src 'self' blob: https:",
      "img-src 'self' data: blob: https:",
      "style-src 'unsafe-inline' https:",
      "font-src https: data:",
      "media-src https: data: blob:",
      "frame-ancestors 'self'",
    ].join('; '));
    res.type('html').send(
      '<!doctype html><html><head><meta charset="utf-8">'
      + '<style>html,body{margin:0;padding:0;overflow:hidden;background:transparent}</style>'
      + '</head><body>'
      + `<script type="text/javascript">atOptions = ${JSON.stringify({ key, format: 'iframe', height, width, params: {} })};</script>`
      + `<script data-cfasync="false" type="text/javascript" src="${scriptSrc.replace(/&/g, '&amp;')}"></script>`
      + '</body></html>',
    );
  });

  // Digital Asset Links: proves the Earnify Android app (TWA) is ours so it opens the site
  // full-screen, without the Chrome address bar.
  app.get('/.well-known/assetlinks.json', (_req, res) => {
    res.setHeader('Cache-Control', 'public, max-age=3600');
    const sha256 = String(process.env.TWA_SHA256 || '').trim();
    if (!/^([0-9A-F]{2}:){31}[0-9A-F]{2}$/i.test(sha256)) return res.json([]);
    res.json([
      {
        relation: ['delegate_permission/common.handle_all_urls'],
        target: {
          namespace: 'android_app',
          package_name: process.env.TWA_PACKAGE_ID || 'org.dpdns.earnify',
          sha256_cert_fingerprints: [sha256],
        },
      },
    ]);
  });

  // Direct APK download (sideload): serves earnify/downloads/Earnify*.apk when present.
  const downloadsDir = path.resolve(SERVER_ROOT, '..', 'downloads');
  app.get('/downloads/:file', (req, res, next) => {
    const file = String(req.params.file || '');
    if (!/^Earnify(?:-[0-9A-Za-z._-]+)?\.apk$/.test(file)) return next();
    const apk = path.join(downloadsDir, file);
    if (file === 'Earnify.apk') {
      // Unversioned alias must never be edge-cached: always resolve the current release.
      res.setHeader('Cache-Control', 'no-store');
      try {
        const meta = JSON.parse(fs.readFileSync(path.join(downloadsDir, 'app-version.json'), 'utf8'));
        const target = String(meta?.apkUrl || '');
        if (/^\/downloads\/Earnify-[0-9A-Za-z._-]+\.apk$/.test(target) && fs.existsSync(path.join(downloadsDir, path.basename(target)))) {
          return res.redirect(302, target);
        }
      } catch { /* fall through to plain file */ }
    }
    if (!fs.existsSync(apk)) {
      return res.status(404).json({ error: { code: 'NOT_FOUND', message: 'APK not available yet.' } });
    }
    res.setHeader('Content-Type', 'application/vnd.android.package-archive');
    res.setHeader('Content-Disposition', `attachment; filename="${file}"`);
    res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
    res.sendFile(apk);
  });

  app.get('/robots.txt', (_req, res) => {
    res.type('text/plain');
    res.setHeader('Cache-Control', 'public, max-age=3600');
    res.send(
      [
        'User-agent: *',
        'Allow: /',
        'Disallow: /api/',
        'Disallow: /admin',
        'Disallow: /wallet',
        'Disallow: /settings',
        'Disallow: /messages',
        'Disallow: /accounts',
        'Disallow: /activity',
        'Disallow: /studio',
        'Disallow: /analytics',
        'Disallow: /boost',
        'Disallow: /monetization',
        'Disallow: /collab/',
        'Disallow: /go-live',
        'Disallow: /live/',
        'Disallow: /auth',
        '',
        `Sitemap: ${config.siteUrl}/sitemap.xml`,
        '',
      ].join('\n'),
    );
  });

  app.get('/sitemap.xml', (_req, res) => {
    res.type('application/xml');
    res.setHeader('Cache-Control', 'public, max-age=3600');
    const today = new Date().toISOString().slice(0, 10);
    const pages = [
      { path: '/', freq: 'daily', priority: '1.0' },
      { path: '/terms', freq: 'monthly', priority: '0.5' },
      { path: '/privacy', freq: 'monthly', priority: '0.5' },
      { path: '/guidelines', freq: 'monthly', priority: '0.5' },
      { path: '/cookies', freq: 'monthly', priority: '0.5' },
      { path: '/contact', freq: 'monthly', priority: '0.4' },
    ];
    const urls = pages
      .map(
        (p) =>
          `  <url>\n    <loc>${config.siteUrl}${p.path}</loc>\n    <lastmod>${today}</lastmod>\n    <changefreq>${p.freq}</changefreq>\n    <priority>${p.priority}</priority>\n  </url>`,
      )
      .join('\n');
    res.send(
      `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls}\n</urlset>\n`,
    );
  });

  if (fs.existsSync(path.join(dist, 'index.html'))) {
    app.use(express.static(dist, {
      setHeaders: (res, filePath) => {
        // Hashed bundles never change; let the browser skip revalidation entirely.
        if (/[\\/]assets[\\/]/.test(filePath)) {
          res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
        } else if (filePath.endsWith('index.html')) res.setHeader('Cache-Control', 'no-store');
        else if (filePath.endsWith('manifest.webmanifest') || /icon[^\\/]*\.(svg|png)$/.test(filePath)) {
          res.setHeader('Cache-Control', 'no-cache');
        }
      },
    }));
    app.get('*', (_req, res) => {
      res.setHeader('Cache-Control', 'no-store');
      res.sendFile(path.join(dist, 'index.html'));
    });
  } else {
    app.get('/', (_req, res) => {
      res.type('text/plain').send(
        `Earnify API is running on port ${config.port}.\nBuild the web app with "npm run build" or run the Vite dev server on ${config.clientOrigin}.`,
      );
    });
  }

  app.use((err, req, res, _next) => {
    if (err instanceof ZodError) {
      return res.status(422).json({
        error: {
          code: 'VALIDATION_ERROR',
          message: 'Please check the highlighted fields.',
          details: err.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
        },
      });
    }
    if (err?.code === 'LIMIT_FILE_SIZE') {
      return res.status(413).json({
        error: { code: 'FILE_TOO_LARGE', message: 'Uploads are limited to 120 MB.' },
      });
    }
    if (err?.code === '23505') {
      return res.status(409).json({
        error: { code: 'DUPLICATE', message: 'That record already exists.' },
      });
    }
    if (err instanceof ApiError) {
      return res.status(err.status).json({
        error: { code: err.code, message: err.message, details: err.details },
      });
    }
    if (err?.name === 'MulterError') {
      return res.status(400).json({ error: { code: 'INVALID_UPLOAD', message: err.message } });
    }
    if (typeof err?.message === 'string' && (err.message.startsWith('Only ') || err.message.includes('Server storage is full'))) {
      return res.status(400).json({ error: { code: 'INVALID_FILE', message: err.message } });
    }
    console.error('[api error]', err);
    const errMessage = String(err?.message || 'Internal error').slice(0, 240);
    const routePath = String(req.originalUrl || req.url || '').split('?')[0].slice(0, 120);
    createAlert({
      category: 'error',
      severity: 'critical',
      title: `Server 5xx: ${req.method} ${routePath}`,
      detail: JSON.stringify({ method: req.method, path: routePath, message: errMessage, code: err?.code || '' }),
      fingerprint: `server5xx:${req.method}:${routePath}:${err?.code || errMessage}`,
      sourceRole: 'app_qa',
      reportedBy: req.user?.id || null,
      referenceType: 'api',
      referenceId: `${req.method} ${routePath}`.slice(0, 120),
      dedupeMs: 60 * 1000,
    }).catch(() => {});
    res.status(500).json({
      error: {
        code: 'INTERNAL_ERROR',
        message: config.isProd ? 'Something went wrong on our side.' : err?.message || 'Internal error',
      },
    });
  });

  return app;
}

async function start() {
  try {
    await bootstrapDatabase();
  } catch (error) {
    console.error('Database bootstrap failed. If using PostgreSQL, check DATABASE_URL.', error);
    process.exit(1);
  }
  const app = createApp({ onShutdownRequest: () => shutdown() });
  const server = http.createServer(app);
  // Keep tunnel sockets warm between live chunks and allow long-lived stream GETs.
  server.keepAliveTimeout = 65000;
  server.headersTimeout = 66000;
  server.requestTimeout = 0;
  setupLiveRelay(server);
  server.listen(config.port, () => {
    console.log('');
    console.log('  ███████╗ █████╗ ██████╗ ███╗   ██╗██╗███████╗██╗   ██╗');
    console.log('  ██╔════╝██╔══██╗██╔══██╗████╗  ██║██║██╔════╝╚██╗ ██╔╝');
    console.log('  █████╗  ███████║██████╔╝██╔██╗ ██║██║█████╗   ╚████╔╝ ');
    console.log('  ██╔══╝  ██╔══██║██╔══██╗██║╚██╗██║██║██╔══╝    ╚██╔╝  ');
    console.log('  ███████╗██║  ██║██║  ██║██║ ╚████║██║██║        ██║   ');
    console.log('  ╚══════╝╚═╝  ╚═╝╚═╝  ╚═╝╚═╝  ╚═══╝╚═╝╚═╝        ╚═╝   ');
    console.log('');
    console.log(`  API      http://localhost:${config.port}/api`);
    console.log(`  Client   ${config.clientOrigin}`);
    const lanIps = Object.values(os.networkInterfaces())
      .flat()
      .filter((iface) => iface && iface.family === 'IPv4' && !iface.internal)
      .map((iface) => iface.address);
    for (const ip of lanIps) {
      console.log(`  LAN      http://${ip}:${config.port}  (open on another device on this Wi-Fi)`);
    }
    console.log(`  Database ${dbMode}${dbMode === 'pglite' ? ' (embedded, zero-setup)' : ''}`);
    console.log('');
    startSentinel();
  });

  const backupMs = Math.max(1, config.backupIntervalHours) * 60 * 60 * 1000;
  const bootBackupTimer = dbMode === 'postgres'
    ? setTimeout(() => { backupPostgres('auto'); }, 60 * 1000)
    : null;
  const backupTimer = dbMode === 'postgres'
    ? setInterval(() => { backupPostgres('auto'); }, backupMs)
    : null;
  bootBackupTimer?.unref?.();
  backupTimer?.unref?.();
  runMaintenance().catch(() => {});
  const maintenanceTimer = setInterval(() => { runMaintenance().catch(() => {}); }, 6 * 60 * 60 * 1000);
  maintenanceTimer.unref?.();

  let shuttingDown = false;
  const shutdown = async () => {
    if (shuttingDown) return;
    shuttingDown = true;
    if (bootBackupTimer) clearTimeout(bootBackupTimer);
    if (backupTimer) clearInterval(backupTimer);
    clearInterval(maintenanceTimer);
    stopSentinel();
    closeLiveRelay();
    server.close(async () => {
      if (dbMode === 'postgres') await backupPostgres('clean');
      await closeDb().catch(() => {});
      if (dbMode === 'pglite') await snapshotDataDir(config.pgliteDir, 'clean');
      process.exit(0);
    });
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

start();
