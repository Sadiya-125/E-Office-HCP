import fs from "node:fs";
import { connection } from "next/server";
import { handle, idParam } from "@/lib/http";
import { UserError, getScanRow, scanFilePath } from "@/lib/scans";

/** The original scanned document, exactly as uploaded. */
export async function GET(_req: Request, ctx: RouteContext<"/api/scans/[id]/file">) {
  await connection();
  return handle(async () => {
    const row = getScanRow(idParam((await ctx.params).id));
    if (!row) throw new UserError("Scan not found", 404);
    const data = fs.readFileSync(scanFilePath(row));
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
