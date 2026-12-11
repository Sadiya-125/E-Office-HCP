import "server-only";
import { unstable_rethrow } from "next/navigation";
import { UserError } from "./scans";

/** Wrap a route handler: user errors become JSON 4xx, everything else a logged 500. */
export async function handle(fn: () => Promise<Response> | Response): Promise<Response> {
  try {
    return await fn();
  } catch (e) {
    unstable_rethrow(e); // let Next.js control-flow errors (prerender bail-out etc.) through
    if (e instanceof UserError) return Response.json({ error: e.message }, { status: e.status });
    console.error(e);
    const msg = e instanceof Error && /database/i.test(e.message) ? `Database error: ${e.message}` : "Something went wrong while processing the request.";
    return Response.json({ error: msg }, { status: 500 });
  }
}

export function idParam(raw: string) {
  const id = Number(raw);
  if (!Number.isInteger(id) || id <= 0) throw new UserError("Invalid id", 400);
  return id;
}
