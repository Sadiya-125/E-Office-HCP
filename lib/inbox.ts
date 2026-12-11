import "server-only";
import fs from "node:fs";
import path from "node:path";
import { INBOX_DIR, ensureDirs } from "./config";
import { ingestDocument } from "./scans";

const EXT = /\.(pdf|jpe?g|png|tiff?|webp|bmp)$/i;

declare global {
  var __inboxBusy: boolean | undefined;
}

/**
 * Import documents that the scanner's "scan to folder" profile dropped into the inbox.
 * Processed files move to inbox/processed, unreadable ones to inbox/failed.
 * The file's modified time is used as the scanned date.
 */
export async function importInbox() {
  ensureDirs();
  if (globalThis.__inboxBusy) return { imported: [], failed: [], busy: true };
  globalThis.__inboxBusy = true;
  const imported: { file: string; scanId: number }[] = [];
  const failed: { file: string; error: string }[] = [];
  try {
    const entries = fs.readdirSync(INBOX_DIR, { withFileTypes: true }).filter((e) => e.isFile() && EXT.test(e.name));
    for (const entry of entries) {
      const full = path.join(INBOX_DIR, entry.name);
      const stat = fs.statSync(full);
      if (Date.now() - stat.mtimeMs < 2000) continue; // scanner may still be writing it
      try {
        const scan = await ingestDocument({
          buffer: fs.readFileSync(full),
          fileName: entry.name,
          source: "inbox",
          scannedAt: stat.mtime,
        });
        moveTo(full, "processed");
        imported.push({ file: entry.name, scanId: scan.id });
      } catch (e) {
        moveTo(full, "failed");
        failed.push({ file: entry.name, error: e instanceof Error ? e.message : String(e) });
      }
    }
  } finally {
    globalThis.__inboxBusy = false;
  }
  return { imported, failed, busy: false };
}

function moveTo(file: string, sub: string) {
  const dir = path.join(INBOX_DIR, sub);
  fs.mkdirSync(dir, { recursive: true });
  const target = path.join(dir, `${Date.now()}-${path.basename(file)}`);
  fs.renameSync(file, target);
}

export function inboxInfo() {
  ensureDirs();
  const waiting = fs.readdirSync(INBOX_DIR).filter((f) => EXT.test(f)).length;
  return { path: INBOX_DIR, waiting };
}
