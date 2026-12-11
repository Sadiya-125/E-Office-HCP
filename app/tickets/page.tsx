import { Suspense } from "react";
import { TicketDashboard } from "@/components/TicketDashboard";
import { Spinner } from "@/components/ui";

export default function TicketsPage() {
  return (
    <Suspense
      fallback={
        <div className="flex items-center gap-2 p-6 text-sm text-slate-500">
          <Spinner /> Loading tickets…
        </div>
      }
    >
      <TicketDashboard />
    </Suspense>
  );
}
