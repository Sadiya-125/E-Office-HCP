import { connection } from "next/server";
import { handle, idParam } from "@/lib/http";
import { processScan } from "@/lib/scans";

export const maxDuration = 60;

/**
 * Continue OCR on a scan: reads pages until the per-request time budget runs out and
 * reports progress. Call repeatedly until `done` — keeps every request short enough for
 * function-time-limited hosts.
 */
export async function POST(_req: Request, ctx: RouteContext<"/api/scans/[id]/process">) {
  await connection();
  return handle(async () => Response.json(await processScan(idParam((await ctx.params).id))));
}
