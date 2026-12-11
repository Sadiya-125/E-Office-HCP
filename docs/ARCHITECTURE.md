# Requisition Desk: architecture and technology stack

## What it does

```
 Paper requisition
       │  scanner "scan to folder" → data/inbox      ─┐
       │  upload (drag & drop, multi-file)            ├─►  1. Ingest
       │  phone/tablet camera                         ─┘     file-type check by magic bytes, SHA-256 (duplicates),
       ▼                                                     original stored, scanned date recorded
 2. OCR      digital PDF → pdf.js text layer (exact, instant)
             image / scanned PDF → sharp clean-up (orient, upscale, greyscale, median denoise, normalise)
                                → Tesseract (LSTM): words + confidence + bounding boxes
 3. Extract  rules for letters and forms: Rc.No / Letter No / Requisition No, Date / Dated / Dt (day-first),
             Subject / Sub, To-block, From / signature block, Department / letterhead unit, Ref, priority words,
             phone / e-mail, body text; every other "Label: value" becomes an extra searchable parameter.
             Each field carries its OCR confidence and page location.
 4. Review   operator sees page + fields side by side, clicks a field to see where it was read,
             doubtful words boxed, low-confidence / missing values marked, duplicate warning
 5. Ticket   REQ-YYYY-NNNNN, both dates, all fields, tags, notes, status, assignee, audit history;
             full-text indexed (every field + complete OCR text)
 6. Find     search, filter, facets, sort, paging, CSV export; original always one click away
```

## Stack (all open source)

| Layer | Choice | Licence | Why |
|---|---|---|---|
| App framework | **Next.js 16** (App Router, Route Handlers), **React 19**, **TypeScript** | MIT / Apache-2.0 | One codebase for UI and API; runs as a single Node process |
| UI | **Tailwind CSS 4**, **Inter** font self-hosted from `@fontsource-variable/inter` | MIT / OFL | Responsive from phone to desktop; no CDN or Google Fonts calls |
| OCR | **Tesseract.js 7** (Tesseract LSTM compiled to WebAssembly) | Apache-2.0 | No native install; 100+ languages incl. Hindi, Telugu and Urdu; word-level confidence and boxes |
| Image pre-processing | **sharp** (libvips) | Apache-2.0 | Fast orientation fix, resize, denoise, normalise; multi-page TIFF |
| PDF | **pdf.js** (`pdfjs-dist`) + **@napi-rs/canvas** | Apache-2.0 / MIT | Reads the text layer of digital PDFs; renders scanned PDFs for OCR |
| Date parsing | **chrono-node** (en-GB, day-first) | MIT | "14-11-2026", "Dt.03/10/2026" and "21 November 2026" all parse |
| Database and search | **SQLite** through Node's built-in `node:sqlite`, **FTS5** full-text index; on serverless hosts the same SQLite dialect runs on **Turso (libSQL)** behind an async facade (`lib/db.ts`) | Public domain | Zero setup locally; free hosted database on Vercel; ranked prefix search with stemming (bm25) and highlighted snippets |
| Storage | Local file system (`data/uploads`, `data/pages`); on serverless, file blobs live in the `files` table of the same database (`lib/store.ts`) | – | Originals kept byte for byte; easy to back up |

Measured on the sample documents: about 2 s OCR per scanned page, about 0.2 s for a digital PDF, and 93–94 % mean word confidence on the generated sample scans (real scans of worn paper will score lower; that is what the review step is for). Searches over the POC data take about 30 ms.

## Data model (SQLite)

- **scans**: one row per uploaded file: name, type, size, `sha256`, stored path / blob key, source (upload or inbox), **`scanned_at`**, OCR text, confidence, engine, timing, page images, low-confidence words, extracted fields (JSON, with confidence and box per field), extra parameters, every date found, and status (`processing`, `pending`, `ticketed` or `discarded`).
- **scan_pages**: per-page OCR state so a long document is processed a few pages per request — page, method, status, the prepared image key, and the OCR lines once read. Digital-PDF pages are already `done` at ingest (text layer); Tesseract pages flip to `done` one call at a time until the scan becomes `pending`.
- **files**: on hosts without a persistent filesystem, file blobs (originals + page images) keyed by path; on self-hosted deployments the same keys point under `DATA_DIR` and this table is unused.
- **tickets**:
  - `ticket_no` and a link to its scan;
  - status, priority, requisition no., subject, requested by, addressed to, department, reference, contact, description;
  - **`document_date`** (`yyyy-mm-dd`, from the paper) and **`scanned_at`** (UTC timestamp, from the scan);
  - created/updated times, created by, assigned to, tags, notes, extra parameters;
  - OCR confidence, a `needs_review` flag, and the fields accepted despite low confidence.
- **ticket_events**: audit history (created, each field change with old → new, review flag).
- **tickets_fts**: FTS5 index of all ticket fields, extra parameters and the full OCR text; `rowid = tickets.id`.
- **counters**: per-year ticket numbering.

## API

| Method and path | Purpose |
|---|---|
| `POST /api/scans` (multipart `file`, repeatable) | Store + render pages, start OCR, return scans with per-file errors |
| `POST /api/scans/:id/process` | OCR the next batch of pages; repeat until `done` (keeps each request inside function-time limits) |
| `GET /api/scans` | Review queue (pending, plus scans still being read) |
| `GET` and `DELETE /api/scans/:id` | Scan detail, or discard |
| `GET /api/scans/:id/file`, `/pages/:n` | Original file, rendered page image |
| `GET` and `POST /api/inbox` | Scanner-folder status, or import |
| `GET /api/tickets` | `q, status, priority, department, docFrom, docTo, scanFrom, scanTo, needsReview, noDocDate, sort, dir, page, pageSize` → items, total, facets |
| `POST /api/tickets` | Create a ticket from a reviewed scan |
| `GET` and `PATCH /api/tickets/:id` | Detail with history, or update (audited) |
| `GET /api/tickets/export` | CSV of the current filter |
| `GET /api/stats`, `GET /api/health` | Dashboard counters, or database and OCR health |

## Design decisions

- **Two separate dates.** `document_date` is a calendar date with no time zone, so 14 Nov stays 14 Nov everywhere. `scanned_at` is a UTC instant shown in local time. The two are filtered, sorted and exported independently.
- **Human-in-the-loop.** OCR never creates a ticket on its own. The operator confirms the fields, and any value they change is recorded in the audit history.
- **Confidence is kept, not hidden.** A field accepted despite low confidence is remembered on the ticket. Tickets missing a requisition no., subject or document date are flagged for review automatically.
- **Search covers everything on the paper.** The full OCR text is indexed, not only the extracted fields, so a requisition can be found by any word on the page.

## Path to production

The POC runs on a single machine. For a multi-user office deployment:

| Concern | Upgrade (still open source) |
|---|---|
| Database and search | PostgreSQL with `tsvector` + `pg_trgm`; add Meilisearch or OpenSearch for typo-tolerant search at scale |
| OCR quality | Add the Tesseract languages actually on the papers (`OCR_LANGS=eng+tel+urd+hin`); for handwriting and stamps, run **PaddleOCR** or **docTR** as a Python microservice behind the same `runOcr()` interface |
| Throughput | Move OCR to a job queue (BullMQ on Redis, or pg-boss) so uploads return immediately and several pages OCR in parallel |
| Field extraction | Keep the rules; add a layout model (LayoutLMv3 / Donut) trained on corrected tickets once a few hundred exist (every operator correction is already stored as training data) |
| Users and roles | Keycloak (OIDC) with operator, supervisor and viewer roles; the operator name then comes from the login instead of a text box |
| Files | MinIO (S3-compatible) object storage, with retention and backup policies |
| Scanners | NAPS2 (open source) scan profiles saving to the hot folder, or a TWAIN/WIA bridge |
| Deploy | Docker Compose (app, Postgres, Redis, MinIO, Keycloak) behind Nginx with HTTPS |
