# Earnify

Earnify is a full-stack social video and creator-rewards platform: vertical Reels, Live streaming (co-hosting, gift race), Stories, a personalised For You feed, hashtags, direct messages and group chats with WebRTC voice/video calls, an EFY wallet with a full ledger, daily streak & tasks, levels/XP, referrals, leaderboard, creator ad-revenue earnings, content boosts, and a complete admin panel.

Live app: **https://earnify.dpdns.org**

---

## Tech stack

| Part | Stack |
| --- | --- |
| Frontend (`web/`) | React 18, Vite 6, React Router, lucide-react, Firebase Web SDK (push), TensorFlow.js + nsfwjs (18+ detection, loaded lazily) |
| Backend (`server/`) | Node.js 20+, Express 4, PostgreSQL (`pg`) or embedded PGlite, WebSockets (`ws`), JWT cookie sessions, multer uploads, nodemailer (Gmail OTP), firebase-admin (push), helmet/rate-limit/compression |
| Realtime | `/ws/chat` (messages, calls signalling), `/ws/live` (live relay + WebRTC signalling), `/ws/admin` (admin alerts) |

The backend serves the built frontend, uploads, `/downloads/*.apk`, `/ads-frame.html` (Adsterra banner frame), `robots.txt` and `sitemap.xml` from one Node process.

---

## Repository layout

```
earnify/
├─ package.json            # root scripts (install both apps, run dev/build/start)
├─ docker-compose.yml      # optional local PostgreSQL 17
├─ server/
│  ├─ .env.example         # all server environment variables
│  ├─ package.json
│  └─ src/
│     ├─ index.js          # Express app, static serving, ws upgrade, shutdown
│     ├─ config.js         # env config
│     ├─ db.js             # pg pool + PGlite fallback
│     ├─ middleware/       # auth, RBAC
│     ├─ routes/           # auth, posts, live, wallet, messages, groups, calls,
│     │                    # stories, boosts, admin, monitors, app, ...
│     ├─ services/         # economy, chat-realtime, live-relay, sentinel, ...
│     └─ seed/             # schema.sql + demo seed
└─ web/
   ├─ vercel.json          # Vercel frontend config (rewrites proxy to the API)
   ├─ .env.example         # optional VITE_API_ORIGIN
   ├─ index.html
   ├─ vite.config.js
   ├─ public/              # icons, manifest, promo-ad, og-image, nsfw model
   └─ src/
      ├─ pages/            # Home, Reels, Live, Messages, Wallet, Profile, Admin…
      ├─ components/
      ├─ context/
      ├─ lib/              # api.js (REST + WebSocket URL helper), liveStream.js…
      └─ styles/
```

Not in this repo: signing keystores, Firebase service-account keys, server `.env`, local databases, user uploads, APK binaries and the Android Capacitor wrapper. The Android APK is published from the server's `/downloads/` folder.

---

## Local development

Requirements: **Node.js 20+** (developed on Node 24). No database server needed for development — the API boots with **PGlite**, an embedded PostgreSQL engine stored in `server/.pglite`, applies `server/src/seed/schema.sql` on first boot and seeds demo data.

```bash
npm run install:all      # installs root, server and web dependencies
cp server/.env.example server/.env
npm run dev              # API on :4000 + Vite dev server on :5173
```

Open **http://localhost:5173** (Vite proxies `/api`, `/uploads` and `/ws` to `:4000`).

### Production-style run (single process)

```bash
npm run build            # builds web/ into web/dist
npm start                # serves API + built frontend on http://localhost:4000
```

Use a real PostgreSQL by setting `DATABASE_URL` (e.g. `docker compose up -d` then `DATABASE_URL=postgres://earnify:earnify@localhost:5432/earnify`). Run `npm run db:reset` to drop and reseed the embedded database (stop the API first).

### Production environment essentials

See `server/.env.example` for every variable. Minimum for a real deployment:

```env
NODE_ENV=production
PORT=4000
PUBLIC_SITE_URL=https://your-domain.example
CLIENT_ORIGIN=https://your-domain.example
JWT_SECRET=<long random string>
DATABASE_URL=postgres://user:pass@host:5432/earnify
SMTP_HOST=smtp.gmail.com
SMTP_PORT=587
SMTP_USER=you@gmail.com
SMTP_PASS=<app password>
SMTP_FROM=you@gmail.com
OTP_DEV_MODE=false
OTP_MOBILE_ENABLED=false
SANDBOX_DEPOSITS=false
ADMIN_PANEL_PASSWORD=<admin panel gate password>
```

The admin panel is only accessible to the official admin username (`OFFICIAL_ADMIN_USERNAME`, default `earnify`) with the `SUPER_ADMIN` role.

---

## Deploying the frontend on Vercel

Vercel can host the **React frontend**. The Express backend (PostgreSQL, WebSockets, uploads, background monitors, APK downloads) cannot run on Vercel serverless functions, so the Vercel project proxies API traffic to the live backend at `https://earnify.dpdns.org`.

`web/vercel.json` already does this:

- `/api/*`, `/uploads/*`, `/downloads/*`, `/ads-frame.html`, `/ads.txt`, `/robots.txt`, `/sitemap.xml` → rewritten (proxied) to `https://earnify.dpdns.org/...`
- everything else → `/index.html` (SPA routing)
- REST calls and cookies stay **same-origin** on the Vercel domain, so login works through the proxy.
- WebSockets (`/ws/chat`, `/ws/live`, `/ws/admin`) cannot be proxied by rewrites, so the frontend connects directly to the API host using a short-lived ticket from `GET /api/auth/ws-ticket`. On `*.vercel.app` domains the API host defaults to `https://earnify.dpdns.org`; on a custom domain set `VITE_API_ORIGIN` in Vercel project settings.

### Steps

1. Push this repository to GitHub (see below).
2. In [Vercel](https://vercel.com/new), **Import** the GitHub repository.
3. Project settings:
   - **Root Directory**: `web`
   - **Framework Preset**: Vite (detected automatically)
   - **Build Command**: `npm run build`
   - **Output Directory**: `dist`
4. (Optional) Environment Variables → `VITE_API_ORIGIN` = `https://earnify.dpdns.org` — only needed if you use a custom domain instead of `*.vercel.app`.
5. **Deploy** and open the generated `https://<project>.vercel.app` URL.

Notes:

- The live backend (`earnify.dpdns.org`) must be online for the Vercel deployment to work; if you move the backend to another VM/domain, update the destinations in `web/vercel.json` and `VITE_API_ORIGIN` (and the fallback constant in `web/src/lib/api.js`).
- Large video uploads through the Vercel proxy may hit Vercel platform request limits; for full production traffic host the whole stack on a persistent server/VM (below) or serve videos from the main domain.
- Vercel's Hobby plan is intended for non-commercial projects — treat a Vercel deployment as a preview/test unless you are on a Pro plan.

### Push to GitHub

```bash
# create an empty repository on github.com first (without README/license)
git remote add origin https://github.com/<your-username>/<repo-name>.git
git branch -M main
git push -u origin main
```

Or with GitHub Desktop: **File → Add Local Repository** → select this folder → **Publish repository**.

---

## Full-stack deployment (persistent host)

The complete app needs a long-running Node process with WebSockets and a PostgreSQL database — use a VPS/VM, Docker host, or any Node-friendly PaaS (Render, Railway, Fly.io, Koyeb, etc.):

1. Provision PostgreSQL and set `DATABASE_URL`.
2. Copy `server/.env.example` → `server/.env` and fill production values.
3. Install and build: `npm run install:all && npm run build`.
4. Serve: `npm start` (Express serves the API, built frontend from `web/dist`, uploads, downloads and WebSockets on one port).
5. Put HTTPS in front (Caddy/Nginx/Cloudflare Tunnel). The app trusts proxy headers when `NODE_ENV=production` or `TRUST_PROXY=1`.

To serve a published release folder instead of `web/dist`, place the built frontend in `../releases/live` (the server prefers it when it contains `index.html`).

The Android APK downloads (`/downloads/Earnify-*.apk` + `downloads/app-version.json`) are read from the `downloads/` folder next to `server/` when present.

---

## Security notes

- Never commit `server/.env`, `firebase-service-account.json`, keystores, tunnel tokens or `private-accounts.txt` — `.gitignore` already excludes them.
- Ad network keys configured from the admin panel are public in the page source by design (AdSense/Adsterra), but the Adsterra API credentials and SMTP/Firebase keys must stay private.
- Set a strong `JWT_SECRET`, a real `ADMIN_PANEL_PASSWORD`, and disable `SANDBOX_DEPOSITS` / `OTP_DEV_MODE` in production.
