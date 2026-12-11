import { connection } from "next/server";
import { handle, idParam } from "@/lib/http";
import { UserError, discardScan, getScan } from "@/lib/scans";

export async function GET(_req: Request, ctx: RouteContext<"/api/scans/[id]">) {
  await connection();
  return handle(async () => {
    const scan = await getScan(idParam((await ctx.params).id));
    if (!scan) throw new UserError("Scan not found", 404);
    return Response.json(scan);
  });
}

/** Discard a pending scan (wrong page, blank page, duplicate). The stored original is kept. */
export async function DELETE(_req: Request, ctx: RouteContext<"/api/scans/[id]">) {
  return handle(async () => {
    await discardScan(idParam((await ctx.params).id));
    return new Response(null, { status: 204 });
  });
}
