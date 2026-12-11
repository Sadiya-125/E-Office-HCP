import "server-only";
import fs from "node:fs";
import path from "node:path";
import { DATA_DIR, REMOTE_DB, ensureDirs } from "./config";
import { db } from "./db";

/**
 * Binary storage for originals and rendered page images.
 * - Local / self-hosted: files under DATA_DIR (keys are relative paths like
 *   "uploads/2026/12/….pdf" and "pages/12/3.jpg"), which keeps existing data readable.
 * - Serverless + remote DB: rows in the `files` table, so a Vercel deployment keeps
 *   its documents without an always-on disk.
 */

function fsPath(key: string) {
  const p = path.resolve(DATA_DIR, key);
  if (!p.startsWith(path.resolve(DATA_DIR))) throw new Error(`Invalid storage key: ${key}`);
  return p;
}

export async function putBlob(key: string, data: Buffer, mime: string): Promise<void> {
  if (REMOTE_DB) {
    await (await db()).run("INSERT INTO files(key, mime, data) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET data = excluded.data", key, mime, new Uint8Array(data));
    return;
  }
  ensureDirs();
  const p = fsPath(key);
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, data);
}

export async function getBlob(key: string): Promise<Buffer | null> {
  if (REMOTE_DB) {
    const row = await (await db()).get<{ data: ArrayBuffer | Uint8Array }>("SELECT data FROM files WHERE key = ?", key);
    if (!row) return null;
    return row.data instanceof ArrayBuffer ? Buffer.from(row.data) : Buffer.from(row.data.buffer, row.data.byteOffset, row.data.byteLength);
  }
  const p = fsPath(key);
  return fs.existsSync(p) ? fs.readFileSync(p) : null;
}

export async function delBlob(key: string): Promise<void> {
  if (REMOTE_DB) {
    await (await db()).run("DELETE FROM files WHERE key = ?", key);
    return;
  }
  const p = fsPath(key);
  if (fs.existsSync(p)) fs.unlinkSync(p);
}

export const pageKey = (scanId: number, page: number) => `pages/${scanId}/${page}.jpg`;
export const pageOcrKey = (scanId: number, page: number) => `pages/${scanId}/${page}.ocr.png`;
export const ticketFilePageKey = (fileId: number, page: number) => `pages/tf-${fileId}/${page}.jpg`;
export const ticketFilePageOcrKey = (fileId: number, page: number) => `pages/tf-${fileId}/${page}.ocr.png`;
