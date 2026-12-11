import { connection } from "next/server";
import { handle, idParam } from "@/lib/http";
import { UserError } from "@/lib/scans";
import { getTicket, updateTicket } from "@/lib/tickets";

export async function GET(_req: Request, ctx: RouteContext<"/api/tickets/[id]">) {
  await connection();
  return handle(async () => {
    const ticket = await getTicket(idParam((await ctx.params).id));
    if (!ticket) throw new UserError("Ticket not found", 404);
    return Response.json(ticket);
  });
}

export async function PATCH(request: Request, ctx: RouteContext<"/api/tickets/[id]">) {
  return handle(async () => {
    const body = (await request.json()) as Record<string, unknown>;
    const actor = typeof body.actor === "string" ? body.actor : undefined;
    return Response.json(await updateTicket(idParam((await ctx.params).id), body, actor));
  });
}
