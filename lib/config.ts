import path from "node:path";
import fs from "node:fs";

const root = process.cwd();

/**
 * Serverless hosts (Vercel, AWS Lambda) have a read-only code folder; only /tmp is writable,
 * and /tmp is wiped whenever the instance is recycled. There we fall back to /tmp and report
 * the storage as temporary so the UI can warn that tickets will not persist.
 */
const SERVERLESS = !!(process.env.VERCEL || process.env.AWS_LAMBDA_FUNCTION_NAME);
const defaultDir = (local: string, tmp: string) => (SERVERLESS ? path.join("/tmp", tmp) : local);

/**
 * Remote database: when TURSO_DATABASE_URL (and TURSO_AUTH_TOKEN for a remote DB) is set,
 * records and file blobs live in libSQL instead of the local SQLite file and disk —
 * this is what makes a serverless deployment (Vercel) keep its data. `file:` URLs also
 * work for testing the same code path locally.
 */
export const TURSO_URL = process.env.TURSO_DATABASE_URL;
export const TURSO_TOKEN = process.env.TURSO_AUTH_TOKEN;
export const REMOTE_DB = !!TURSO_URL;

/** True when records will be lost: a serverless host with no remote database configured. */
export const EPHEMERAL_STORAGE = SERVERLESS && !REMOTE_DB;
export const HOSTING = process.env.VERCEL ? "vercel" : SERVERLESS ? "serverless" : "server";

export const DATA_DIR = path.resolve(/*turbopackIgnore: true*/ root, process.env.DATA_DIR ?? defaultDir("data", "requisition-data"));
export const UPLOAD_DIR = path.join(DATA_DIR, "uploads");
export const PAGE_DIR = path.join(DATA_DIR, "pages");
/** Hot folder: point the scanner software's "scan to folder" at this directory. */
export const INBOX_DIR = path.resolve(/*turbopackIgnore: true*/ root, process.env.SCANNER_INBOX_DIR ?? path.join(DATA_DIR, "inbox"));
export const DB_PATH = path.join(DATA_DIR, "requisitions.db");
/** Tesseract language data is downloaded here once, then OCR runs fully offline. */
export const OCR_CACHE_DIR = path.resolve(/*turbopackIgnore: true*/ root, process.env.OCR_CACHE_DIR ?? defaultDir(".ocr-cache", "ocr-cache"));
/** Traineddata bundled with the repo is copied into OCR_CACHE_DIR on first use, so a cold
 *  serverless instance does not need the CDN (or internet access) to start OCR. */
export const TESSDATA_SEED_DIR = path.resolve(/*turbopackIgnore: true*/ root, "tessdata");
/** Largest request body the host accepts (Vercel functions reject bodies over 4.5 MB).
 *  Set MAX_REQUEST_BYTES when something in front of the server lowers the real limit —
 *  e.g. the API runs on Render but uploads still pass through Vercel's 4.5 MB cap. */
export const MAX_REQUEST_BYTES = Number(
  process.env.MAX_REQUEST_BYTES ?? (process.env.VERCEL ? 4.5 * 1024 * 1024 : 40 * 1024 * 1024),
);
/** Tesseract languages, e.g. "eng", "eng+hin", "eng+tel+urd". */
export const OCR_LANGS = process.env.OCR_LANGS ?? "eng";
/** Fields whose OCR confidence is below this are flagged for review. */
export const LOW_CONFIDENCE = Number(process.env.OCR_LOW_CONFIDENCE ?? 75);
export const MAX_UPLOAD_BYTES = 40 * 1024 * 1024;
export const MAX_PDF_PAGES = Number(process.env.OCR_MAX_PDF_PAGES ?? 10);

export const ACCEPTED_TYPES: Record<string, string> = {
  "application/pdf": "pdf",
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/tiff": "tif",
  "image/webp": "webp",
  "image/bmp": "bmp",
};

export function ensureDirs() {
  for (const d of [DATA_DIR, UPLOAD_DIR, PAGE_DIR, INBOX_DIR, OCR_CACHE_DIR]) {
    fs.mkdirSync(d, { recursive: true });
  }
}
