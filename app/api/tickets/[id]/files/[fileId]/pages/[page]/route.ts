import { connection } from "next/server";
import { handle, idParam } from "@/lib/http";
import { UserError } from "@/lib/scans";
import { ticketFilePageImage } from "@/lib/tickets";

/** Rendered page image of a document attached to the ticket. */
export async function GET(_req: Request, ctx: RouteContext<"/api/tickets/[id]/files/[fileId]/pages/[page]">) {
  await connection();
  return handle(async () => {
    const { id, fileId, page } = await ctx.params;
    const data = await ticketFilePageImage(idParam(id), idParam(fileId), idParam(page));
    if (!data) throw new UserError("Page not found", 404);
    return new Response(new Uint8Array(data), {
      headers: { "Content-Type": "image/jpeg", "Cache-Control": "private, max-age=86400, immutable" },
    });
  });
}
