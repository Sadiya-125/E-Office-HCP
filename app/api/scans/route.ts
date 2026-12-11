import { connection } from "next/server";
import { handle } from "@/lib/http";
import { UserError, createScan, listPendingScans, processScan } from "@/lib/scans";

export const maxDuration = 60;

/** Scans waiting for operator review, plus ones still being read. */
export async function GET() {
  await connection();
  return handle(async () => Response.json(await listPendingScans()));
}

/**
 * Upload one or more scanned documents (multipart field "file"). Each file is stored and
 * rendered at once, then OCR runs until the time budget runs out — scans that still need
 * pages come back as "processing" and the client keeps them going via POST .../process.
 */
export async function POST(request: Request) {
  return handle(async () => {
    const form = await request.formData();
    const files = form.getAll("file").filter((f): f is File => f instanceof File);
    if (!files.length) throw new UserError("Attach at least one file in the 'file' field.");
    const scans = [];
    const errors: { fileName: string; error: string }[] = [];
    for (const file of files.slice(0, 20)) {
      try {
        const scan = await createScan({ buffer: Buffer.from(await file.arrayBuffer()), fileName: file.name, source: "upload" });
        // OCR as many pages as the request budget allows — usually the whole document
        scans.push((await processScan(scan.id)).scan);
      } catch (e) {
        if (!(e instanceof UserError)) console.error(e);
        errors.push({ fileName: file.name, error: e instanceof UserError ? e.message : "Could not read this document." });
      }
    }
    return Response.json({ scans, errors }, { status: scans.length ? 201 : 422 });
  });
}
