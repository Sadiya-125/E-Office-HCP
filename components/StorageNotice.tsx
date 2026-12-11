"use client";

import { useEffect, useState } from "react";

type Health = { ok: boolean; error?: string };

/** Shows a red alert only when the database cannot be opened. */
export function StorageNotice() {
  const [health, setHealth] = useState<Health | null>(null);

  useEffect(() => {
    fetch("/api/health")
      .then((r) => r.json())
      .then(setHealth)
      .catch(() => {});
  }, []);

  if (!health || health.ok) return null;
  return (
    <div className="border-b border-red-200 bg-red-50 px-3 py-2 text-center text-sm text-red-800 sm:px-5" role="alert">
      <b>Database unavailable:</b> {health.error}
    </div>
  );
}
