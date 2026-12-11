import { connection, type NextRequest } from "next/server";
import { handle } from "@/lib/http";
import { exportTickets, type ListParams } from "@/lib/tickets";

const COLS = [
  ["Ticket No", "ticketNo"],
  ["Status", "status"],
  ["Priority", "priority"],
  ["Requisition No", "requisitionNo"],
  ["Document Date", "documentDate"],
  ["Scanned At", "scannedAt"],
  ["Subject", "subject"],
  ["Requested By", "requestedBy"],
  ["Addressed To", "addressedTo"],
  ["Department", "department"],
  ["Reference", "referenceNo"],
  ["Contact", "contact"],
  ["Assigned To", "assignedTo"],
  ["Tags", "tags"],
  ["Needs Review", "needsReview"],
  ["OCR Confidence", "ocrConfidence"],
  ["Original File", "fileName"],
] as const;

function cell(v: unknown) {
  let s = Array.isArray(v) ? v.join("; ") : v == null ? "" : String(v);
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`; // stop spreadsheet formula injection
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

const pad = (n: number) => String(n).padStart(2, "0");
/** Office-local "yyyy-mm-dd hh:mm" so the scanned time reads correctly in Excel. */
function localStamp(iso: string) {
  const d = new Date(iso);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** CSV of every ticket matching the current filters (opens in Excel / LibreOffice). */
export async function GET(request: NextRequest) {
  await connection();
  return handle(async () => {
    const rows = await exportTickets(Object.fromEntries(request.nextUrl.searchParams) as ListParams);
    const csv = [COLS.map((c) => c[0]).join(","), ...rows.map((t) =>
        COLS.map(([, k]) =>
          cell(k === "scannedAt" ? localStamp(t.scannedAt) : k === "needsReview" ? (t.needsReview ? "Yes" : "No") : t[k]),
        ).join(","),
      ),
    ].join("\r\n");
    const stamp = new Date().toISOString().slice(0, 10);
    return new Response("\uFEFF" + csv, {
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="requisition-tickets-${stamp}.csv"`,
      },
    });
  });
}
