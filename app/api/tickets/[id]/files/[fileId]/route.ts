import { connection } from "next/server";
import { handle, idParam } from "@/lib/http";
import { UserError } from "@/lib/scans";
import { getTicketFile, readTicketFile, removeTicketFile } from "@/lib/tickets";

type Ctx = RouteContext<"/api/tickets/[id]/files/[fileId]">;

/** Download an attached document. */
export async function GET(_req: Request, ctx: Ctx) {
  await connection();
  return handle(async () => {
    const { id, fileId } = await ctx.params;
    const row = await getTicketFile(idParam(id), idParam(fileId));
    if (!row) throw new UserError("File not found", 404);
    const data = await readTicketFile(row.key);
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

/** Remove an attachment (the audit history keeps a record of it). */
export async function DELETE(request: Request, ctx: Ctx) {
  await connection();
  return handle(async () => {
    const { id, fileId } = await ctx.params;
    const actor = new URL(request.url).searchParams.get("actor") ?? undefined;
    await removeTicketFile(idParam(id), idParam(fileId), actor);
    return new Response(null, { status: 204 });
  });
}
