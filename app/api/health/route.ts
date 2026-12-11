import fs from "node:fs";
import path from "node:path";
import { connection } from "next/server";
import { EPHEMERAL_STORAGE, HOSTING, INBOX_DIR, MAX_REQUEST_BYTES, OCR_CACHE_DIR, OCR_LANGS, REMOTE_DB } from "@/lib/config";
import { dbHealth } from "@/lib/db";

/** Is the database reachable, is OCR language data present, is storage permanent? */
export async function GET() {
  await connection();
  const ocrLangs = OCR_LANGS.split("+").map((l) => ({
    lang: l,
    cached: fs.existsSync(path.join(OCR_CACHE_DIR, `${l}.traineddata`)),
  }));
  const storage = {
    hosting: HOSTING,
    ephemeral: EPHEMERAL_STORAGE,
    files: REMOTE_DB ? "database" : "filesystem",
    maxUploadBytes: MAX_REQUEST_BYTES,
  };
  try {
    const database = await dbHealth();
    return Response.json({
      ok: true,
      database,
      storage,
      ocr: { langs: ocrLangs },
      inbox: { path: INBOX_DIR, exists: fs.existsSync(INBOX_DIR) },
    });
  } catch (e) {
    return Response.json({ ok: false, error: (e as Error).message, storage, ocr: { langs: ocrLangs } }, { status: 503 });
  }
}
