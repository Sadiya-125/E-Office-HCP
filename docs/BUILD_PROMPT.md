# Prompt to build the Requisition Desk

Give the prompt below to an AI coding assistant (or use it as a specification for a developer). It describes the system this repository implements.

---

Build a **Commission Seat Requisition Management System**. It is a web app where an operator scans paper requisition documents. OCR extracts their details, the operator verifies them, and each requisition becomes a searchable digital ticket. Use only free, open-source components, and make it run on one Windows or Linux machine with Node.js and no other installs.

## Stack

- Next.js (App Router, Route Handlers) + React + TypeScript + Tailwind CSS. Use the Inter font, self-hosted from `@fontsource-variable/inter` (no Google Fonts or CDN calls).
- OCR: Tesseract.js (LSTM engine). Language data is cached locally after the first download; languages are configurable (`OCR_LANGS=eng+tel+urd`).
- Image clean-up: sharp. Apply EXIF orientation, upscale small images so the longest side is at least 1800 px, flatten to white, greyscale, a 3 px median filter (removes scanner speckle; do not sharpen, which amplifies it), then normalise.
- PDFs: pdfjs-dist with @napi-rs/canvas. If a page has a text layer, use it (confidence 100). Otherwise render it at about 216 dpi and OCR it.
- Dates: chrono-node with the en-GB parser (day-first, Indian usage).
- Database: SQLite through Node's built-in `node:sqlite` in WAL mode with a busy timeout, and an FTS5 full-text index (porter + unicode61).
- Files: store originals under `data/uploads/YYYY/MM/` and rendered page JPEGs under `data/pages/<scanId>/`.

## Core requirement: two dates on every ticket

1. **Document date**: the date printed or handwritten on the paper, extracted by OCR, stored as `yyyy-mm-dd` without a time zone.
   - First try labelled dates ("Date:", "Dated", "Dt."). Ignore dates on "Ref:" lines, which belong to the referenced letter.
   - Otherwise use the first full date in the top 40 % of page 1.
   - Show every other date found on the page as one-click alternatives.
2. **Scanned date**: when the document was uploaded and processed, stored as a UTC timestamp and shown in local time. For files from the scanner folder, use the file's modified time.

Both dates must be filterable by range, sortable, shown in the ticket list, and exported.

## Workflow

1. **Intake**:
   - drag-and-drop or a multi-file picker (PDF, JPG, PNG, TIFF incl. multi-page, WEBP, BMP; up to 40 MB);
   - phone/tablet camera (`capture="environment"`);
   - a **scanner hot folder** (`data/inbox`), imported on demand or automatically every few seconds. Processed files move to `inbox/processed`, failed ones to `inbox/failed`.

   Detect the file type from its magic bytes. Compute SHA-256 and warn when the same file was already ticketed.
2. **OCR + extraction.** Keep word-level text, confidence and bounding boxes. Extract with rules:
   - requisition / letter no.: "Requisition No", "Req No", "Indent No", "Letter/Memo/Order/File No", "Rc.No", "L.R.No", "C.No", "No." — the label opens the line and is followed by punctuation, the value must contain a digit, and it is cut at "Dt"/"Date";
   - subject: "Subject:", "Sub.", "Re:", plus up to 2 continuation lines; if there is none, use the first sentence of the details at 50 % confidence;
   - addressed to: a "To," block (next 1–3 lines) or "To: …";
   - requested by: "From" block, "Requested by", "Indenter", "Applicant", "Name", or the signature block after "Yours faithfully";
   - department: a labelled value, else the unit named in the letterhead (Wing, Section, Zone, Division, …);
   - reference: "Ref", "Read";
   - priority: Most Urgent / Immediate / Urgent / Normal, tolerant of OCR slips like "Inmediate";
   - contact: Indian mobile and landline numbers, e-mail;
   - description: a labelled details block, or the body between the salutation and the sign-off.

   Every other "Label: value" line becomes an **extra searchable parameter** (for example Vehicle No, Budget Head, Cost Centre). Each field stores its value, confidence (the mean of its words), source, and page bounding box.
3. **Review screen**:
   - the page image on one side, the fields on the other;
   - clicking a field highlights and scrolls to where it was read;
   - words below the confidence threshold (default 75) are boxed in amber;
   - each field shows a confidence pill ("Check · 52 %", "Not found", "Edited");
   - edited fields show what OCR read, with a restore link;
   - an extracted-text tab;
   - editable extra parameters, tags, notes, status, assignee, and the operator name (remembered in the browser);
   - a "flag for supervisor review" checkbox, a duplicate warning, and *Create ticket* (Ctrl+Enter) or *Discard*.
4. **Ticket creation**:
   - number `REQ-YYYY-NNNNN`, kept in a per-year counter table;
   - copy the scan's `scanned_at`;
   - flag `needs_review` automatically when requisition no., subject or document date is missing;
   - remember the fields accepted unchanged despite low confidence;
   - log a "created" audit event naming the corrected fields;
   - index the ticket in FTS5 (all fields + extra parameters + full OCR text).
5. **Ticket list**:
   - stat cards: total, open, scanned today, flagged, scans awaiting review;
   - full-text search, where every word must match as a prefix, results are ranked by bm25 and a highlighted snippet is shown;
   - status and priority facets with counts, a department dropdown, document-date and scanned-date ranges (quick Today / 7 / 30 days), and toggles for flagged and missing-date tickets;
   - sorting by any column (priority by severity, undated documents last), paging, rows per page, and CSV export of the current filter (UTF-8 BOM, local times, protected against spreadsheet formula injection).

   All of this state lives in the URL.
6. **Ticket detail**:
   - original document viewer (pages, zoom, open original);
   - OCR text with a find box;
   - editable fields, both dates, status, assignee, tags, notes and extra parameters;
   - mark as verified or flag for review;
   - an activity timeline. Every change is audited as field: old → new, with the actor.

## API

`POST/GET /api/scans`, `GET/DELETE /api/scans/:id`, `GET /api/scans/:id/file`, `GET /api/scans/:id/pages/:n`, `GET/POST /api/inbox`, `GET/POST /api/tickets`, `GET/PATCH /api/tickets/:id`, `GET /api/tickets/export`, `GET /api/stats`, `GET /api/health` (database, OCR language data, inbox).

Validate every input. Return JSON errors (`{ error }`) with 4xx codes for user mistakes. Let framework control-flow errors through (`unstable_rethrow`). Mark the native and WASM packages as `serverExternalPackages`.

## UI and quality bar

- Responsive from 360 px phones to wide desktops:
  - card list instead of the table below 1024 px;
  - filter panel collapsible below 1280 px;
  - the review screen stacks on small screens;
  - the document viewer is sticky on large ones.
- Accessible labels, keyboard shortcut, clear empty, loading and error states (a database error shows a banner with Retry, never an endless spinner).
- Provide:
  - a sample-document generator (a scanned-look PNG letter, a JPG form, an image-only PDF and a digital PDF, all fictional);
  - a smoke test that uploads them, checks the extracted fields, creates tickets and searches;
  - a README with setup, configuration, backup and troubleshooting, and an architecture document with a path to production (PostgreSQL, a job queue, PaddleOCR for handwriting, Keycloak, MinIO, Docker).
