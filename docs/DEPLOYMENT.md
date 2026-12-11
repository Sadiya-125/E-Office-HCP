# Deploying the Requisition Desk

## First, what the app needs from a host

| Need | Why |
|---|---|
| **A persistent disk** | The SQLite database, the original scans and the page images live in `DATA_DIR`. They must survive restarts and redeploys. |
| **A long-running Node.js process** (Node 22.13+) | OCR takes 2–3 s a page, and a 10-page PDF about 30 s. Tesseract keeps a warm worker in memory. |
| **About 1 GB RAM, 1 vCPU** | Enough for one operator scanning steadily. |
| **Login protection** | Requisitions are internal documents. Set `BASIC_AUTH_USER` and `BASIC_AUTH_PASSWORD` on every deployment that can be reached from a network (see `proxy.ts`). |

### Vercel: production-capable with a Turso database

Vercel runs Next.js as serverless functions — no writable disk, capped request time — so the app switches to **Turso** (hosted SQLite/libSQL, free tier, no card required) for everything that must persist:

- tickets, scans, OCR state and the full-text index live in the Turso database;
- the original files and page images are stored as blobs in the same database;
- OCR runs in short page batches across several requests (`POST /api/scans/:id/process`), so no request ever nears the function-time cap;
- `tessdata/eng.traineddata` is bundled, so cold instances don't download language data.

**Setup:**

1. Create a free account at https://turso.tech → **Create database** (region closest to the office). Copy the database URL and create an auth token.
2. In the Vercel project → **Settings → Environment Variables**:
   - `TURSO_DATABASE_URL` = `libsql://your-db-xxx.turso.io`
   - `TURSO_AUTH_TOKEN` = the token
3. Deploy. Check `https://<app>.vercel.app/api/health` — it reports `"engine": "libsql"`, `"files": "database"`, `"ephemeral": false`.

**Test it locally first:** put the same two variables in `.env` (already prepared in the repo root — it's gitignored, so the token stays private) and restart — `npm run test:smoke` then exercises the identical code path. No account needed to try it: `TURSO_DATABASE_URL=file:.test-data/local.db` uses a local libSQL file instead.

Without `TURSO_*` variables the Vercel deployment still runs but keeps everything in `/tmp` — **records are lost whenever the instance is recycled**, and `/api/health` reports `"ephemeral": true`. Two Vercel limits apply either way:

- Each upload request must be under **4.5 MB** (the app explains when a file is too big; scan at 200–300 dpi in greyscale).
- The scanner hot folder does not apply — there is no shared folder on Vercel.

For a multi-user production deployment with heavier search/storage needs, see "Path to production" in ARCHITECTURE.md (PostgreSQL, object storage, job queue).

**Alternative:** a host that runs a Docker container with a mounted volume — the app then uses its embedded SQLite and the file system, no Turso needed. All of the following use the `Dockerfile` in this repo unchanged.

---

## Split deployment: pages on Vercel, API on Render

If the Vercel site is already in use and only the OCR/records half needs a bigger machine, keep it: `proxy.ts` forwards every `/api/*` call to the backend with a shared secret attached, so the browser only ever talks to the Vercel address and the Render address cannot be used to bypass the login.

**Backend (Render), once:**

1. In Render: **New → Blueprint** → pick this repo. `render.yaml` creates a Docker web service with a 5 GB persistent disk at `/data` and asks for `BASIC_AUTH_USER` / `BASIC_AUTH_PASSWORD` (the login for anyone who opens the Render URL directly). It generates `BACKEND_SECRET` itself.
2. When the service is live, copy the generated `BACKEND_SECRET` (Service → **Environment**) and note the URL, e.g. `https://e-office-hcp-api.onrender.com`.

**Frontend (Vercel):**

1. Project → **Settings → Environment Variables**, add:
   - `BACKEND_URL` = `https://e-office-hcp-api.onrender.com`
   - `BACKEND_SECRET` = the value Render generated
2. **Redeploy** so `proxy.ts` picks the variables up.

Then `https://e-office-hcp.vercel.app/api/health` answers from the Render machine (`"hosting": "server"`, `"ephemeral": false`).

Two things stay limited by Vercel even in this arrangement:

- **4.5 MB per upload** — requests pass through Vercel on the way to Render, so Vercel's request-size cap still applies. `render.yaml` sets `MAX_REQUEST_BYTES` on the backend so the upload UI keeps reporting the real limit.
- **Very long requests** — on the free Vercel plan a proxied call may be cut off after about a minute. Single-page and few-page scans finish well inside that; a 10-page PDF on a cold backend might not. If that becomes a problem, skip Vercel entirely — the whole app (pages included) also runs at the Render URL.

---

## Option A: Railway (simplest cloud option)

1. Push this repo to GitHub (see the end of this file).
2. Go to https://railway.com → **New Project → Deploy from GitHub repo** → pick the repo. Railway detects the `Dockerfile`.
3. Service → **Variables**:
   - `BASIC_AUTH_USER` = choose a user name
   - `BASIC_AUTH_PASSWORD` = a long random password
4. Service → **Settings → Volumes → Add volume** with mount path `/data`.
5. **Settings → Networking → Generate domain**. Open it, log in, and check `https://<domain>/api/health` returns `"ok": true`.

## Option B: Render

Fastest path: **New → Blueprint** and pick the repo — `render.yaml` sets all of the below up. Or by hand:

1. **New → Web Service** → connect the GitHub repo → Runtime **Docker**.
2. Instance type: at least *Starter* (persistent disks need a paid instance).
3. **Disks → Add disk**: mount path `/data`, size 5–10 GB.
4. **Environment**: `BASIC_AUTH_USER`, `BASIC_AUTH_PASSWORD`. Set the health check path to `/api/health`.
5. Deploy and open the `onrender.com` URL.

## Option C: Fly.io

```bash
fly launch --no-deploy                 # detects the Dockerfile; choose a region close to the office (e.g. bom)
fly volumes create reqdata --size 5    # same region as the app
# in fly.toml add:
#   [mounts]
#     source = "reqdata"
#     destination = "/data"
fly secrets set BASIC_AUTH_USER=office BASIC_AUTH_PASSWORD='<long random password>'
fly deploy
```

Keep one machine (`fly scale count 1`), because SQLite is a single-server database.

## Option D: an office server or VM (recommended for government data)

This keeps the documents inside the office network and lets the scanner save straight into the hot folder.

**With Docker:**

```bash
git clone https://github.com/Sadiya-125/E-Office-HCP.git
cd E-Office-HCP
docker build -t requisition-desk .
docker run -d --name requisition-desk --restart unless-stopped -p 3000:3000 \
  -v /srv/requisition-data:/data \
  -e BASIC_AUTH_USER=office -e BASIC_AUTH_PASSWORD='<long random password>' \
  requisition-desk
```

Point the scanner's "scan to folder" at the server's `/srv/requisition-data/inbox` (share it over SMB).

**Without Docker (Windows or Linux, Node 22.13+):**

```bash
npm ci
npm run build
# Windows PowerShell:  $env:DATA_DIR="D:\RequisitionData"; npx next start -p 3000
# Linux:               DATA_DIR=/srv/requisition-data npx next start -p 3000
```

To keep it running after logout, use a service manager: **NSSM** on Windows (`nssm install RequisitionDesk`), **systemd** or `pm2` on Linux. Put it behind IIS, Nginx or Caddy for HTTPS if other machines will use it.

---

## Checklist for any host

- [ ] Self-hosted/container: `DATA_DIR` is on a persistent volume, and **only one instance** runs against it. Vercel: `TURSO_DATABASE_URL` + `TURSO_AUTH_TOKEN` are set.
- [ ] `BASIC_AUTH_USER` and `BASIC_AUTH_PASSWORD` are set (or the server is reachable only inside the office network).
- [ ] HTTPS is in front of it (managed platforms do this automatically).
- [ ] `/api/health` returns `"ok": true` and `"ephemeral": false`.
- [ ] Back up the volume (the database plus `uploads/`) daily — or the Turso database (Turso has point-in-time restore on paid plans).
- [ ] `eng.traineddata` ships in `tessdata/`; other languages set via `OCR_LANGS` download on first OCR run from the jsDelivr CDN. On a server with no internet access, copy `tessdata/<lang>.traineddata` into `$OCR_CACHE_DIR` beforehand.

---

## Pushing to GitHub

This repository is set to commit as **Sadiya Maheen Siddiqui** and push to **github.com/Sadiya-125**. The identity is set for this repo only (`git config --local`), so the machine's global git identity is unchanged.

1. Create an **empty private** repository at https://github.com/new while signed in as `Sadiya-125` (this project lives at https://github.com/Sadiya-125/E-Office-HCP). Do not add a README, .gitignore or licence.
2. Push:

   ```bash
   git push -u origin main
   ```

   The remote URL includes the user name (`https://Sadiya-125@github.com/...`), so Git Credential Manager signs in as `Sadiya-125` even if another GitHub account is saved on this PC. A browser window may ask you to sign in the first time.

To undo the per-repo identity later: `git config --local --unset user.name && git config --local --unset user.email`.
