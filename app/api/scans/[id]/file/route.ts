import { connection } from "next/server";
import { db } from "@/lib/db";
import { handle, idParam } from "@/lib/http";
import { UserError, getScanRow, scanBlobKey } from "@/lib/scans";
import { getBlob } from "@/lib/store";

/** The original scanned document, exactly as uploaded. */
export async function GET(_req: Request, ctx: RouteContext<"/api/scans/[id]/file">) {
  await connection();
  return handle(async () => {
    const conn = await db();
    const row = await getScanRow(conn, idParam((await ctx.params).id));
    if (!row) throw new UserError("Scan not found", 404);
    const data = await getBlob(scanBlobKey(row));
    if (!data) throw new UserError("File not found", 404);
    const name = encodeURIComponent(row.file_name);
    return new Response(new Uint8Array(data), {
      headers: {
        "Content-Type": row.mime_type,
        "Content-Disposition": `inline; filename*=UTF-8''${name}`,
        "Cache-Control": "private, max-age=3600",
        "X-Content-Type-Options": "nosniff",
      },
    });
  });
}
