import path from "node:path";
import fs from "node:fs";

const root = process.cwd();

export const DATA_DIR = path.resolve(/*turbopackIgnore: true*/ root, process.env.DATA_DIR ?? "data");
export const UPLOAD_DIR = path.join(DATA_DIR, "uploads");
export const PAGE_DIR = path.join(DATA_DIR, "pages");
/** Hot folder: point the scanner software's "scan to folder" at this directory. */
export const INBOX_DIR = path.resolve(/*turbopackIgnore: true*/ root, process.env.SCANNER_INBOX_DIR ?? path.join("data", "inbox"));
export const DB_PATH = path.join(DATA_DIR, "requisitions.db");
/** Tesseract language data is downloaded here once, then OCR runs fully offline. */
export const OCR_CACHE_DIR = path.resolve(/*turbopackIgnore: true*/ root, process.env.OCR_CACHE_DIR ?? ".ocr-cache");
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
