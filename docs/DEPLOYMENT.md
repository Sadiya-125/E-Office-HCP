# Deploying the Requisition Desk

## First, what the app needs from a host

| Need | Why |
|---|---|
| **A persistent disk** | The SQLite database, the original scans and the page images live in `DATA_DIR`. They must survive restarts and redeploys. |
| **A long-running Node.js process** (Node 22.13+) | OCR takes 2–3 s a page, and a 10-page PDF about 30 s. Tesseract keeps a warm worker in memory. |
| **About 1 GB RAM, 1 vCPU** | Enough for one operator scanning steadily. |
| **Login protection** | Requisitions are internal documents. Set `BASIC_AUTH_USER` and `BASIC_AUTH_PASSWORD` on every deployment that can be reached from a network (see `proxy.ts`). |

### Vercel: works as a demo, not for real records

Vercel runs Next.js as serverless functions:
- the file system is read-only apart from a temporary `/tmp` that is wiped;
- each request may run on a fresh instance;
- function time is capped.

On Vercel the app detects the platform and keeps its data in `/tmp`. It runs, and you can scan, review and search, but **tickets and scans are lost whenever Vercel recycles the instance** (typically within hours), and separate instances don't share data. The app shows no warning about this; `/api/health` reports it as `"ephemeral": true`. Two more Vercel limits:

- Each upload request must be under **4.5 MB**. The app sends one file per request and explains when a file is too big; scan at 200–300 dpi in greyscale to stay under the limit.
- The scanner hot folder does not apply, because there is no shared folder on Vercel.

For permanent records on Vercel you would need to:

1. Replace SQLite with hosted PostgreSQL (Vercel Postgres / Neon) using `tsvector` full-text search.
2. Store originals and page images in Vercel Blob or S3.
3. Run OCR in a background job (Inngest, QStash, or a separate worker) and raise the function `maxDuration`.

That is a worthwhile production step (see ARCHITECTURE.md), but it is a rewrite of `lib/db.ts`, `lib/tickets.ts` and `lib/scans.ts`, not a configuration change.

**Recommended instead:** a host that runs a Docker container with a mounted volume. All of the following use the `Dockerfile` in this repo unchanged.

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

- [ ] `DATA_DIR` is on a persistent volume, and **only one instance** runs against it.
- [ ] `BASIC_AUTH_USER` and `BASIC_AUTH_PASSWORD` are set (or the server is reachable only inside the office network).
- [ ] HTTPS is in front of it (managed platforms do this automatically).
- [ ] `/api/health` returns `"ok": true`.
- [ ] Back up the volume (the database plus `uploads/`) daily.
- [ ] The first OCR run downloads `eng.traineddata` (about 5 MB) from the jsDelivr CDN. On a server with no internet access, copy `.ocr-cache/eng.traineddata` into `$OCR_CACHE_DIR` beforehand.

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
