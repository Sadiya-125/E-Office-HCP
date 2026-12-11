import { connection } from "next/server";
import { handle } from "@/lib/http";
import { stats } from "@/lib/tickets";

export async function GET() {
  await connection();
  return handle(async () => Response.json(await stats()));
}
