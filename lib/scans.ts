import "server-only";
import crypto from "node:crypto";
import { ACCEPTED_TYPES, LOW_CONFIDENCE, MAX_UPLOAD_BYTES, OCR_LANGS } from "./config";
import { db, type Db } from "./db";
import { extractFields } from "./extract";
import { ocrPageImage, prepareDocument, type OcrLine } from "./ocr";
import { delBlob, getBlob, pageKey, pageOcrKey, putBlob } from "./store";
import type { ExtractedFields, ExtraParam, OcrWord, ScanPage, ScanResult } from "./types";

export class UserError extends Error {
  constructor(message: string, readonly status = 400) {
    super(message);
  }
}

/** Trust the file's bytes, not its extension or the browser's Content-Type. */
export function sniffMime(buf: Buffer): string | null {
  if (buf.subarray(0, 5).toString("latin1") === "%PDF-") return "application/pdf";
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return "image/jpeg";
  if (buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return "image/png";
  const tiff = buf.subarray(0, 4).toString("latin1");
  if (tiff === "II*\0" || tiff === "MM\0*") return "image/tiff";
  if (buf.subarray(0, 4).toString("latin1") === "RIFF" && buf.subarray(8, 12).toString("latin1") === "WEBP") return "image/webp";
  if (buf.subarray(0, 2).toString("latin1") === "BM") return "image/bmp";
  return null;
}

type ScanRow = {
  id: number;
  file_name: string;
  mime_type: string;
  file_size: number;
  sha256: string;
  stored_path: string;
  source: "upload" | "inbox";
  status: "processing" | "pending" | "ticketed" | "discarded";
  scanned_at: string;
  ocr_text: string;
  ocr_confidence: number;
  ocr_engine: string;
  processing_ms: number;
  pages_json: string;
  low_words_json: string;
  fields_json: string;
  extras_json: string;
  dates_json: string;
};

type ScanPageRow = {
  scan_id: number;
  page: number;
  method: "text-layer" | "tesseract";
  status: "waiting" | "done";
  width: number;
  height: number;
  confidence: number;
  lines_json: string;
  display_key: string;
  ocr_key: string;
};

async function findDuplicate(conn: Db, sha: string, excludeScanId?: number) {
  const row = await conn.get<{ id: number; ticketNo: string }>(
    `SELECT t.id, t.ticket_no AS ticketNo FROM tickets t JOIN scans s ON s.id = t.scan_id
     WHERE s.sha256 = ? AND s.id <> ? ORDER BY t.id LIMIT 1`,
    sha,
    excludeScanId ?? -1,
  );
  return row ?? null;
}

export async function rowToScan(conn: Db, r: ScanRow): Promise<ScanResult> {
  let progress: { done: number; total: number } | null = null;
  if (r.status === "processing") {
    const c = await conn.get<{ total: number; done: number }>(
      "SELECT COUNT(*) AS total, COALESCE(SUM(status = 'done'), 0) AS done FROM scan_pages WHERE scan_id = ?",
      r.id,
    );
    progress = { done: c?.done ?? 0, total: c?.total ?? 0 };
  }
  return {
    id: r.id,
    fileName: r.file_name,
    mimeType: r.mime_type,
    fileSize: r.file_size,
    sha256: r.sha256,
    scannedAt: r.scanned_at,
    source: r.source,
    status: r.status,
    progress,
    ocrText: r.ocr_text,
    ocrConfidence: r.ocr_confidence,
    ocrEngine: r.ocr_engine,
    processingMs: r.processing_ms,
    pages: JSON.parse(r.pages_json) as ScanPage[],
    lowConfidenceWords: JSON.parse(r.low_words_json) as OcrWord[],
    fields: JSON.parse(r.fields_json) as ExtractedFields,
    extras: JSON.parse(r.extras_json) as ExtraParam[],
    allDates: JSON.parse(r.dates_json),
    duplicateOf: await findDuplicate(conn, r.sha256, r.id),
    fileUrl: `/api/scans/${r.id}/file`,
  };
}

export async function getScanRow(conn: Db, id: number) {
  return conn.get<ScanRow>("SELECT * FROM scans WHERE id = ?", id);
}

export async function getScan(id: number): Promise<ScanResult | null> {
  const conn = await db();
  const row = await getScanRow(conn, id);
  return row ? rowToScan(conn, row) : null;
}

/** The review queue: scans ready to review plus ones still being read. */
export async function listPendingScans() {
  const conn = await db();
  const rows = await conn.all<ScanRow>(
    "SELECT * FROM scans WHERE status IN ('pending', 'processing') ORDER BY CASE status WHEN 'pending' THEN 0 ELSE 1 END, scanned_at DESC LIMIT 200",
  );
  return Promise.all(rows.map((r) => rowToScan(conn, r)));
}

export async function discardScan(id: number) {
  await (await db()).run("UPDATE scans SET status = 'discarded' WHERE id = ? AND status IN ('pending', 'processing')", id);
}

// ---------------------------------------------------------------- ingest

/**
 * Store the original and render every page — fast, no OCR yet. The scan comes back as
 * "processing"; processScan() finishes the job a few pages at a time.
 */
export async function createScan(opts: {
  buffer: Buffer;
  fileName: string;
  source: "upload" | "inbox";
  /** When the paper was scanned. Defaults to now; inbox files use the scanner's file time. */
  scannedAt?: Date;
}): Promise<ScanResult> {
  const { buffer, fileName, source } = opts;
  if (!buffer.length) throw new UserError("The file is empty.");
  if (buffer.length > MAX_UPLOAD_BYTES) throw new UserError("The file is larger than 40 MB.", 413);
  const mime = sniffMime(buffer);
  if (!mime || !ACCEPTED_TYPES[mime]) throw new UserError("Unsupported file. Use PDF, JPG, PNG, TIFF, WEBP or BMP.", 415);

  const started = Date.now();
  const sha256 = crypto.createHash("sha256").update(buffer).digest("hex");
  const scannedAt = (opts.scannedAt ?? new Date()).toISOString();

  // render + clean every page before writing anything, so an unreadable file fails without leaving a row
  const prepared = await prepareDocument(buffer, mime);
  if (!prepared.length) throw new UserError("No readable pages in this document.", 415);

  const now = new Date();
  const storedKey = `uploads/${now.getFullYear()}/${String(now.getMonth() + 1).padStart(2, "0")}/${now.getTime()}-${sha256.slice(0, 12)}.${ACCEPTED_TYPES[mime]}`;
  await putBlob(storedKey, buffer, mime);

  const conn = await db();
  const { lastId: id } = await conn.run(
    `INSERT INTO scans (file_name, mime_type, file_size, sha256, stored_path, source, status, scanned_at, processing_ms)
     VALUES (?, ?, ?, ?, ?, ?, 'processing', ?, ?)`,
    fileName.slice(0, 200),
    mime,
    buffer.length,
    sha256,
    storedKey,
    source,
    scannedAt,
    Date.now() - started,
  );

  const pages: ScanPage[] = [];
  for (const p of prepared) {
    const displayKey = pageKey(id, p.page);
    const ocrKey = p.ocrImage ? pageOcrKey(id, p.page) : "";
    await putBlob(displayKey, p.displayImage, "image/jpeg");
    if (p.ocrImage) await putBlob(ocrKey, p.ocrImage, "image/png");
    const done = p.method === "text-layer"; // text-layer pages were already read during rendering
    await conn.run(
      `INSERT INTO scan_pages (scan_id, page, method, status, width, height, confidence, lines_json, display_key, ocr_key)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      id,
      p.page,
      p.method,
      done ? "done" : "waiting",
      p.width,
      p.height,
      p.confidence,
      JSON.stringify(p.lines),
      displayKey,
      ocrKey,
    );
    pages.push({ page: p.page, width: p.width, height: p.height, method: p.method, confidence: p.confidence, imageUrl: `/api/scans/${id}/pages/${p.page}` });
  }
  await conn.run("UPDATE scans SET pages_json = ? WHERE id = ?", JSON.stringify(pages), id);

  // a purely digital PDF needs no Tesseract pass at all
  const waiting = await conn.get<{ n: number }>("SELECT COUNT(*) AS n FROM scan_pages WHERE scan_id = ? AND status = 'waiting'", id);
  if (!waiting?.n) await finalizeScan(conn, id);

  return (await rowToScan(conn, (await getScanRow(conn, id))!))!;
}

/**
 * OCR pending pages of a scan until `budgetMs` elapses, then report progress. Repeat the
 * call until `done` — a few pages per request keeps every call inside function-time limits.
 */
export async function processScan(id: number, budgetMs = 25_000) {
  const conn = await db();
  const scan = await getScanRow(conn, id);
  if (!scan) throw new UserError("Scan not found", 404);
  const t0 = Date.now();

  if (scan.status === "processing") {
    for (;;) {
      const page = await conn.get<ScanPageRow>(
        "SELECT * FROM scan_pages WHERE scan_id = ? AND status = 'waiting' ORDER BY page LIMIT 1",
        id,
      );
      if (!page) break;
      const png = page.ocr_key ? await getBlob(page.ocr_key) : null;
      // a missing page image is not a reason to fail the document — record an empty page and move on
      const { lines, confidence } = png ? await ocrPageImage(png, page.page) : { lines: [], confidence: 0 };
      await conn.run(
        "UPDATE scan_pages SET status = 'done', lines_json = ?, confidence = ? WHERE scan_id = ? AND page = ?",
        JSON.stringify(lines),
        confidence,
        id,
        page.page,
      );
      if (Date.now() - t0 > budgetMs) break;
    }
    await conn.run("UPDATE scans SET processing_ms = processing_ms + ? WHERE id = ?", Date.now() - t0, id);
  }

  const c = (await conn.get<{ total: number; done: number }>(
    "SELECT COUNT(*) AS total, COALESCE(SUM(status = 'done'), 0) AS done FROM scan_pages WHERE scan_id = ?",
    id,
  ))!;
  if (c.done >= c.total && scan.status === "processing") await finalizeScan(conn, id);

  return {
    scan: await rowToScan(conn, (await getScanRow(conn, id))!),
    done: c.done >= c.total,
    processed: c.done,
    total: c.total,
  };
}

/** Every page read: extract fields, total up confidence and flip the scan to "pending". */
async function finalizeScan(conn: Db, id: number) {
  const rows = await conn.all<ScanPageRow>("SELECT * FROM scan_pages WHERE scan_id = ? ORDER BY page", id);
  const pagesLines = rows.map((r) => JSON.parse(r.lines_json) as OcrLine[]);
  const lines = pagesLines.flat();
  const { fields, extras, allDates } = extractFields(lines);
  const lowWords = lines
    .flatMap((l) => l.words)
    .filter((w) => w.confidence < LOW_CONFIDENCE && /[\p{L}\p{N}]{2,}/u.test(w.text))
    .slice(0, 400);
  const text = pagesLines.map((pl) => pl.map((l) => l.text).join("\n")).join("\n\n");
  const allWords = lines.flatMap((l) => l.words);
  const confidence = allWords.length ? Math.round(allWords.reduce((s, w) => s + w.confidence, 0) / allWords.length) : 0;
  const methods = new Set(rows.map((r) => r.method));
  const engine = [...methods].map((m) => (m === "tesseract" ? `tesseract.js (${OCR_LANGS})` : "pdf.js text layer")).join(" + ");
  const pages: ScanPage[] = rows.map((r) => ({
    page: r.page,
    width: r.width,
    height: r.height,
    method: r.method,
    confidence: Math.round(r.confidence),
    imageUrl: `/api/scans/${id}/pages/${r.page}`,
  }));
  await conn.run(
    `UPDATE scans SET status = 'pending', ocr_text = ?, ocr_confidence = ?, ocr_engine = ?, pages_json = ?,
       low_words_json = ?, fields_json = ?, extras_json = ?, dates_json = ? WHERE id = ?`,
    text,
    confidence,
    engine,
    JSON.stringify(pages),
    JSON.stringify(lowWords),
    JSON.stringify(fields),
    JSON.stringify(extras),
    JSON.stringify(allDates),
    id,
  );
  // the OCR-ready images served their purpose — keep only the display JPEGs
  for (const r of rows) if (r.ocr_key) await delBlob(r.ocr_key);
}

/** Ingest a document end to end (scanner-inbox imports on a self-hosted server). */
export async function ingestDocument(opts: Parameters<typeof createScan>[0]): Promise<ScanResult> {
  const scan = await createScan(opts);
  await processScan(scan.id, Number.POSITIVE_INFINITY);
  return (await getScan(scan.id))!;
}

/** The blob-store key of the stored original (stored_path column). */
export function scanBlobKey(row: { stored_path: string }) {
  if (row.stored_path.includes("..")) throw new UserError("Invalid path", 400);
  return row.stored_path;
}

/** Read a rendered page image from the blob store. */
export async function pageImage(scanId: number, page: number) {
  return getBlob(pageKey(scanId, page));
}
