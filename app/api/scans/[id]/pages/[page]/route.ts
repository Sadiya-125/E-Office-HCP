import fs from "node:fs";
import { connection } from "next/server";
import { handle, idParam } from "@/lib/http";
import { UserError, pageImagePath } from "@/lib/scans";

/** Rendered page image that OCR word boxes are positioned against. */
export async function GET(_req: Request, ctx: RouteContext<"/api/scans/[id]/pages/[page]">) {
  await connection();
  return handle(async () => {
    const { id, page } = await ctx.params;
    const file = pageImagePath(idParam(id), idParam(page));
    if (!fs.existsSync(file)) throw new UserError("Page not found", 404);
    return new Response(new Uint8Array(fs.readFileSync(file)), {
      headers: { "Content-Type": "image/jpeg", "Cache-Control": "private, max-age=86400, immutable" },
    });
  });
}
