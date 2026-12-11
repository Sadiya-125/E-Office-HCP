"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { api } from "@/lib/format";
import type { Stats } from "@/lib/types";
import { StatCard } from "./ui";

const STEPS = [
  {
    title: "Scan & review",
    body: "Drop scanned requisitions, photos or PDFs. OCR reads every page and pulls out the requisition no., dates, subject and other labelled details.",
    href: "/scan",
    cta: "Open Scan & Review",
  },
  {
    title: "Create the ticket",
    body: "Check the extracted fields against the document, correct anything OCR doubted, and file it as a numbered ticket.",
    href: "/scan",
    cta: "Review queue",
  },
  {
    title: "Find & track",
    body: "Search by any word on the paper, filter by status, priority, department or dates, update progress and export to CSV.",
    href: "/tickets",
    cta: "Open tickets",
  },
];

export function HomePage() {
  const [stats, setStats] = useState<Stats | null>(null);
  useEffect(() => {
    api<Stats>("/api/stats").then(setStats).catch(() => {});
  }, []);

  return (
    <div className="space-y-6">
      <div className="max-w-2xl">
        <h1 className="text-2xl font-semibold tracking-tight text-slate-900">Requisition Desk</h1>
        <p className="mt-1.5 text-sm leading-relaxed text-slate-600">
          Scan a paper requisition, let OCR read it, check the details against the page — then track it as a
          searchable ticket until it is done.
        </p>
      </div>

      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 sm:gap-3 xl:grid-cols-5">
        <StatCard label="Total tickets" value={stats?.total ?? "–"} />
        <StatCard label="Open" value={stats?.open ?? "–"} hint="Not closed" />
        <StatCard label="Scanned today" value={stats?.scannedToday ?? "–"} />
        <StatCard label="Flagged for review" value={stats?.needsReview ?? "–"} tone="warn" />
        <StatCard label="Scans awaiting review" value={stats?.pendingScans ?? "–"} tone="warn" />
      </div>

      <div className="grid gap-3 md:grid-cols-3">
        {STEPS.map((s, i) => (
          <div key={s.title} className="card flex flex-col p-5">
            <div className="flex items-center gap-2.5">
              <span className="grid size-7 shrink-0 place-items-center rounded-full bg-brand-600 text-xs font-bold text-white">{i + 1}</span>
              <h2 className="text-base font-semibold text-slate-900">{s.title}</h2>
            </div>
            <p className="mt-2.5 flex-1 text-sm leading-relaxed text-slate-600">{s.body}</p>
            <Link href={s.href} className="btn-secondary mt-4 w-fit">
              {s.cta} →
            </Link>
          </div>
        ))}
      </div>
    </div>
  );
}
