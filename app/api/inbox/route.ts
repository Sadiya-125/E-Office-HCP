import { connection } from "next/server";
import { handle } from "@/lib/http";
import { importInbox, inboxInfo } from "@/lib/inbox";

export async function GET() {
  await connection();
  return handle(() => Response.json(inboxInfo()));
}

/** Pull in everything the scanner saved to the hot folder. */
export async function POST() {
  return handle(async () => Response.json(await importInbox()));
}
