"use client";

import { useEffect, useState } from "react";

type Health = { ok: boolean; error?: string; storage?: { hosting: string; ephemeral: boolean } };

/** Warns when tickets are kept in temporary storage (e.g. Vercel without a database). */
export function StorageNotice() {
  const [health, setHealth] = useState<Health | null>(null);
  const [hidden, setHidden] = useState(false);

  useEffect(() => {
    fetch("/api/health")
      .then((r) => r.json())
      .then(setHealth)
      .catch(() => {});
  }, []);

  if (hidden || !health) return null;
  if (!health.ok) {
    return (
      <div className="border-b border-red-200 bg-red-50 px-3 py-2 text-center text-sm text-red-800 sm:px-5" role="alert">
        <b>Database unavailable:</b> {health.error}
      </div>
    );
  }
  if (!health.storage?.ephemeral) return null;
  return (
    <div className="border-b border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900 sm:px-5" role="status">
      <div className="mx-auto flex max-w-[1600px] items-start gap-3">
        <p className="min-w-0 flex-1">
          <b>Demo mode – temporary storage.</b> This deployment ({health.storage.hosting}) keeps tickets and scans in a temporary
          folder that is cleared when the server restarts, usually within hours. Use it to try the app; for real records,
          deploy with a persistent disk or database (see docs/DEPLOYMENT.md).
        </p>
        <button className="shrink-0 text-xs font-medium underline" onClick={() => setHidden(true)}>
          Dismiss
        </button>
      </div>
    </div>
  );
}
