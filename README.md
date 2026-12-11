# Requisition Desk (Commission Seat)

Proof of concept: the commission seat scans a paper requisition and OCR reads it. The operator checks the extracted details against the page, and the requisition becomes a ticket that can be searched, filtered, sorted and exported.

Every ticket keeps two dates:

| Date | Where it comes from |
|---|---|
| **Document date** | The date printed or written on the paper. OCR finds it (for example "Date: 14-11-2026", "Dt. 03/10/2026" or "21 November 2026"), reading day first as in Indian usage. |
| **Scanned date** | Recorded automatically when the document is uploaded. For the scanner folder, it is the time the scanner saved the file. |

The original scan is kept with the ticket, so anyone can check the extracted values later.

Everything is open source. Locally it runs on one machine with no cloud services, no Docker, and nothing else to install; on serverless hosts (Vercel) it keeps the same feature set backed by a hosted SQLite (Turso) — see `docs/DEPLOYMENT.md`.

## Run it

Requirements: **Node.js 22.13 or later** (tested on Node 26) on Windows, Linux or macOS.

```bash
npm install
npm run dev          # http://localhost:3000
```

The English language data (`eng.traineddata`, about 5 MB) ships in `tessdata/` and is copied into `.ocr-cache/` on first use, so OCR runs offline from the start. Extra languages (`OCR_LANGS=eng+tel+urd`) download once into `.ocr-cache/` — on a machine with no internet access, copy the `*.traineddata` files over from a machine that has run it once.

To run in production mode: `npm run build && npm start`.

### Try it with sample documents

```bash
npm run samples          # writes 4 fictional requisitions to samples/ (PNG, JPG, scanned PDF, digital PDF)
npm run samples:inbox    # the same, and copies them into the scanner folder data/inbox
npm run test:smoke       # with the app running: uploads the samples, checks the extracted fields, creates tickets, searches
```

To run the smoke test against another port, set `BASE_URL`, for example `BASE_URL=http://localhost:3100 npm run test:smoke`.

## Operator workflow

1. **Scan & Review** (`/scan`). Bring documents in one of three ways:
   - drag and drop, or *Choose files* (PDF, JPG, PNG, TIFF, WEBP or BMP; several at once);
   - *Camera* on a phone or tablet;
   - **scanner folder**: set the scanner's "scan to folder" profile to `data/inbox`, then press *Import now* or tick *Import automatically*.
2. OCR reads the page in about 2 seconds. Digital PDFs are read from their text layer and need no OCR.
3. The review screen shows the page next to the extracted fields:
   - each field shows its OCR confidence;
   - clicking a field highlights where it was read on the page;
   - doubtful words are boxed in amber;
   - low-confidence and missing values are marked;
   - every date found on the page can be picked as the document date with one click;
   - a file that has been scanned before is flagged as a duplicate.
4. **Create ticket** (or Ctrl+Enter). The ticket is numbered `REQ-YYYY-NNNNN` and appears in the ticket list straight away.
5. **Tickets** (`/`):
   - full-text search across every field and the whole OCR text, with matches highlighted;
   - filters for status, priority and department, document date range, scanned date range, flagged tickets and tickets missing a document date;
   - sorting by any column;
   - paging, and CSV export of the current view.

   The filters are kept in the URL, so a view can be bookmarked or shared.
6. **Ticket page** (`/tickets/:id`) shows the original document, the OCR text with a find box, editable fields, status and assignee, and an activity history of every change.

## Configuration (environment variables, optional)

| Variable | Default | Purpose |
|---|---|---|
| `DATA_DIR` | `data` | Database, original scans and page images |
| `SCANNER_INBOX_DIR` | `data/inbox` | Hot folder the scanner saves into |
| `OCR_LANGS` | `eng` | Tesseract languages, for example `eng+hin`, `eng+tel`, `eng+urd` |
| `OCR_LOW_CONFIDENCE` | `75` | Values below this confidence are marked for checking |
| `OCR_MAX_PDF_PAGES` | `10` | Page limit per PDF |
| `OCR_CACHE_DIR` | `.ocr-cache` | Location of the Tesseract language data |

## Data and backups

Everything lives in `data/`:
- `requisitions.db`: the SQLite database, with its full-text index;
- `uploads/YYYY/MM/`: the original files;
- `pages/`: rendered page images.

To back up, copy that folder, ideally while the app is stopped.

## Health check and troubleshooting

`GET /api/health` reports whether the database opens, how many tickets are indexed, whether the OCR language data is present, and the inbox path.

- **The dashboard shows "Could not reach the ticket database".** Open `/api/health` to see the cause. Usually another copy of the app is running against the same `data/` folder. Run one server per data folder; the database waits up to 10 seconds for a lock before giving up.
- **Port 3000 is busy.** Run `npx next dev -p 3001`.
- **OCR is slow the first time.** That is the one-time language download; later runs take about 2 seconds a page.

## Project layout

```
app/                 pages (/, /scan, /tickets/[id]) and API routes (app/api/*)
components/          dashboard, scan & review workspace, ticket detail, document viewer
lib/ocr.ts           image clean-up (sharp), PDF text layer or rendering (pdf.js), Tesseract OCR
lib/extract.ts       rule-based field extraction with per-field confidence and page location
lib/scans.ts         ingestion: file-type check, SHA-256 duplicate check, storage, OCR
lib/tickets.ts       ticket creation, FTS5 search, filters, facets, sorting, audit trail, export
lib/db.ts            SQLite schema (node:sqlite, built into Node.js)
scripts/             sample generator and smoke test
docs/                architecture, stack and the prompt used to build this
```

## Deploying

See [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md): Railway, Render, Fly.io, an office server with Docker, or plain Node. It also explains why Vercel needs a database and storage change first. Set `BASIC_AUTH_USER` and `BASIC_AUTH_PASSWORD` on any deployment that can be reached from a network.

See [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) for the stack, data model and the path to production, and [docs/BUILD_PROMPT.md](docs/BUILD_PROMPT.md) for the build prompt.
