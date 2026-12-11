import { Suspense } from "react";
import { CalendarPage } from "@/components/CalendarPage";
import { Spinner } from "@/components/ui";

export default function Calendar() {
  return (
    <Suspense
      fallback={
        <div className="flex items-center gap-2 p-6 text-sm text-slate-500">
          <Spinner /> Loading calendar…
        </div>
      }
    >
      <CalendarPage />
    </Suspense>
  );
}
