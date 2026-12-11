import fs from "node:fs";
import path from "node:path";
import { connection } from "next/server";
import { INBOX_DIR, OCR_CACHE_DIR, OCR_LANGS } from "@/lib/config";
import { dbHealth } from "@/lib/db";

/** Is the database reachable, is OCR language data present, is the scanner folder there? */
export async function GET() {
  await connection();
  const ocrLangs = OCR_LANGS.split("+").map((l) => ({
    lang: l,
    cached: fs.existsSync(path.join(OCR_CACHE_DIR, `${l}.traineddata`)),
  }));
  try {
    const database = dbHealth();
    return Response.json({ ok: true, database, ocr: { langs: ocrLangs }, inbox: { path: INBOX_DIR, exists: fs.existsSync(INBOX_DIR) } });
  } catch (e) {
    return Response.json({ ok: false, error: (e as Error).message, ocr: { langs: ocrLangs } }, { status: 503 });
  }
}
