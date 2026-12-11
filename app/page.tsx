import { Suspense } from "react";
import { HomePage } from "@/components/HomePage";
import { Spinner } from "@/components/ui";

export default function Home() {
  return (
    <Suspense
      fallback={
        <div className="flex items-center gap-2 p-6 text-sm text-slate-500">
          <Spinner /> Loading…
        </div>
      }
    >
      <HomePage />
    </Suspense>
  );
}
