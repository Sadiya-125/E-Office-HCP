import { connection, type NextRequest } from "next/server";
import { handle } from "@/lib/http";
import { createTicketFromScan, listTickets, type ListParams } from "@/lib/tickets";

/** Search, filter, sort and page tickets. See ListParams for the query string. */
export async function GET(request: NextRequest) {
  await connection();
  return handle(() => {
    const params = Object.fromEntries(request.nextUrl.searchParams) as ListParams;
    return Response.json(listTickets(params));
  });
}

/** Create a ticket from a reviewed scan. */
export async function POST(request: Request) {
  return handle(async () => Response.json(createTicketFromScan(await request.json()), { status: 201 }));
}
