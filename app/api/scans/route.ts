import { connection } from "next/server";
import { handle } from "@/lib/http";
import { UserError, ingestDocument, listPendingScans } from "@/lib/scans";

/** Pending scans waiting for operator review. */
export async function GET() {
  await connection();
  return handle(() => Response.json(listPendingScans()));
}

/** Upload one or more scanned documents (multipart field "file"); each is OCR'd and returned for review. */
export async function POST(request: Request) {
  return handle(async () => {
    const form = await request.formData();
    const files = form.getAll("file").filter((f): f is File => f instanceof File);
    if (!files.length) throw new UserError("Attach at least one file in the 'file' field.");
    const scans = [];
    const errors: { fileName: string; error: string }[] = [];
    for (const file of files.slice(0, 20)) {
      try {
        scans.push(await ingestDocument({ buffer: Buffer.from(await file.arrayBuffer()), fileName: file.name, source: "upload" }));
      } catch (e) {
        if (!(e instanceof UserError)) console.error(e);
        errors.push({ fileName: file.name, error: e instanceof UserError ? e.message : "Could not read this document." });
      }
    }
    return Response.json({ scans, errors }, { status: scans.length ? 201 : 422 });
  });
}
