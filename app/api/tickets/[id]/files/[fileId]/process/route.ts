import { connection } from "next/server";
import { handle, idParam } from "@/lib/http";
import { processTicketFile } from "@/lib/tickets";

export const maxDuration = 60;

/**
 * Continue OCR on an attached document: reads pages until the per-request time
 * budget runs out and reports progress. Call repeatedly until the file's status
 * is "done" — keeps every request short enough for function-time-limited hosts.
 */
export async function POST(_req: Request, ctx: RouteContext<"/api/tickets/[id]/files/[fileId]/process">) {
  await connection();
  return handle(async () => {
    const { id, fileId } = await ctx.params;
    return Response.json(await processTicketFile(idParam(id), idParam(fileId)));
  });
}
