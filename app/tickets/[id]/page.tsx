import { Suspense } from "react";
import { TicketDetail } from "@/components/TicketDetail";
import { Spinner } from "@/components/ui";

export default function TicketPage() {
  return (
    <Suspense
      fallback={
        <div className="flex items-center gap-2 p-6 text-sm text-slate-500">
          <Spinner /> Loading ticket…
        </div>
      }
    >
      <TicketDetail />
    </Suspense>
  );
}
