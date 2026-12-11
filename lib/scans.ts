import "server-only";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { ACCEPTED_TYPES, LOW_CONFIDENCE, MAX_UPLOAD_BYTES, PAGE_DIR, UPLOAD_DIR, ensureDirs } from "./config";
import { db } from "./db";
import { extractFields } from "./extract";
import { runOcr } from "./ocr";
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
  status: "pending" | "ticketed" | "discarded";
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

function findDuplicate(sha: string, excludeScanId?: number) {
  const row = db()
    .prepare(
      `SELECT t.id, t.ticket_no AS ticketNo FROM tickets t JOIN scans s ON s.id = t.scan_id
       WHERE s.sha256 = ? AND s.id <> ? ORDER BY t.id LIMIT 1`,
    )
    .get(sha, excludeScanId ?? -1) as { id: number; ticketNo: string } | undefined;
  return row ?? null;
}

export function rowToScan(r: ScanRow): ScanResult {
  return {
    id: r.id,
    fileName: r.file_name,
    mimeType: r.mime_type,
    fileSize: r.file_size,
    sha256: r.sha256,
    scannedAt: r.scanned_at,
    source: r.source,
    status: r.status,
    ocrText: r.ocr_text,
    ocrConfidence: r.ocr_confidence,
    ocrEngine: r.ocr_engine,
    processingMs: r.processing_ms,
    pages: JSON.parse(r.pages_json) as ScanPage[],
    lowConfidenceWords: JSON.parse(r.low_words_json) as OcrWord[],
    fields: JSON.parse(r.fields_json) as ExtractedFields,
    extras: JSON.parse(r.extras_json) as ExtraParam[],
    allDates: JSON.parse(r.dates_json),
    duplicateOf: findDuplicate(r.sha256, r.id),
    fileUrl: `/api/scans/${r.id}/file`,
  };
}

export function getScanRow(id: number) {
  return db().prepare("SELECT * FROM scans WHERE id = ?").get(id) as ScanRow | undefined;
}

export function getScan(id: number): ScanResult | null {
  const row = getScanRow(id);
  return row ? rowToScan(row) : null;
}

export function listPendingScans() {
  const rows = db()
    .prepare("SELECT * FROM scans WHERE status = 'pending' ORDER BY scanned_at DESC LIMIT 200")
    .all() as ScanRow[];
  return rows.map(rowToScan);
}

export function discardScan(id: number) {
  db().prepare("UPDATE scans SET status = 'discarded' WHERE id = ? AND status = 'pending'").run(id);
}

/**
 * Store the original, OCR it, extract the requisition fields and record a pending scan
 * that the operator reviews before it becomes a ticket.
 */
export async function ingestDocument(opts: {
  buffer: Buffer;
  fileName: string;
  source: "upload" | "inbox";
  /** When the paper was scanned. Defaults to now; inbox files use the scanner's file time. */
  scannedAt?: Date;
}): Promise<ScanResult> {
  ensureDirs();
  const { buffer, fileName, source } = opts;
  if (!buffer.length) throw new UserError("The file is empty.");
  if (buffer.length > MAX_UPLOAD_BYTES) throw new UserError("The file is larger than 40 MB.", 413);
  const mime = sniffMime(buffer);
  if (!mime || !ACCEPTED_TYPES[mime]) throw new UserError("Unsupported file. Use PDF, JPG, PNG, TIFF, WEBP or BMP.", 415);

  const started = Date.now();
  const sha256 = crypto.createHash("sha256").update(buffer).digest("hex");
  const scannedAt = (opts.scannedAt ?? new Date()).toISOString();

  const now = new Date();
  const dir = path.join(UPLOAD_DIR, String(now.getFullYear()), String(now.getMonth() + 1).padStart(2, "0"));
  fs.mkdirSync(dir, { recursive: true });
  const storedPath = path.join(dir, `${now.getTime()}-${sha256.slice(0, 12)}.${ACCEPTED_TYPES[mime]}`);
  fs.writeFileSync(storedPath, buffer);

  const ocr = await runOcr(buffer, mime);
  const lines = ocr.pages.flatMap((p) => p.lines);
  const { fields, extras, allDates } = extractFields(lines);
  const lowWords = lines
    .flatMap((l) => l.words)
    .filter((w) => w.confidence < LOW_CONFIDENCE && /[\p{L}\p{N}]{2,}/u.test(w.text))
    .slice(0, 400);

  const insert = db()
    .prepare(
      `INSERT INTO scans (file_name, mime_type, file_size, sha256, stored_path, source, status, scanned_at,
         ocr_text, ocr_confidence, ocr_engine, processing_ms, low_words_json, fields_json, extras_json, dates_json)
       VALUES (?, ?, ?, ?, ?, ?, 'pending', ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING id`,
    )
    .get(
      fileName.slice(0, 200),
      mime,
      buffer.length,
      sha256,
      path.relative(UPLOAD_DIR, storedPath),
      source,
      scannedAt,
      ocr.text,
      ocr.confidence,
      ocr.engine,
      Date.now() - started,
      JSON.stringify(lowWords),
      JSON.stringify(fields),
      JSON.stringify(extras),
      JSON.stringify(allDates),
    ) as { id: number };

  const pageDir = path.join(PAGE_DIR, String(insert.id));
  fs.mkdirSync(pageDir, { recursive: true });
  const pages: ScanPage[] = ocr.pages.map((p) => {
    fs.writeFileSync(path.join(pageDir, `${p.page}.jpg`), p.displayImage);
    return {
      page: p.page,
      width: p.width,
      height: p.height,
      method: p.method,
      confidence: p.confidence,
      imageUrl: `/api/scans/${insert.id}/pages/${p.page}`,
    };
  });
  db()
    .prepare("UPDATE scans SET pages_json = ?, processing_ms = ? WHERE id = ?")
    .run(JSON.stringify(pages), Date.now() - started, insert.id);

  return getScan(insert.id)!;
}

export function scanFilePath(row: { stored_path: string }) {
  const p = path.resolve(UPLOAD_DIR, row.stored_path);
  if (!p.startsWith(path.resolve(UPLOAD_DIR))) throw new UserError("Invalid path", 400);
  return p;
}

export function pageImagePath(scanId: number, page: number) {
  return path.join(PAGE_DIR, String(scanId), `${page}.jpg`);
}
