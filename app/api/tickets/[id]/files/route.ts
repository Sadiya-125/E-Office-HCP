import { connection } from "next/server";
import { handle, idParam } from "@/lib/http";
import { UserError } from "@/lib/scans";
import { addTicketFile } from "@/lib/tickets";

export const maxDuration = 60;

/** Attach an extra document to a ticket (multipart field "file"): a corrected scan,
 *  a sanction letter, a second page that arrived separately. */
export async function POST(request: Request, ctx: RouteContext<"/api/tickets/[id]/files">) {
  await connection();
  return handle(async () => {
    const ticketId = idParam((await ctx.params).id);
    const form = await request.formData();
    const file = form.get("file");
    if (!(file instanceof File)) throw new UserError("Attach a file in the 'file' field.");
    const actor = typeof form.get("actor") === "string" ? String(form.get("actor")) : undefined;
    const added = await addTicketFile(ticketId, {
      buffer: Buffer.from(await file.arrayBuffer()),
      fileName: file.name,
      actor,
    });
    return Response.json(added, { status: 201 });
  });
}
