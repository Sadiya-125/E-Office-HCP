"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { api, fmtDateTime, fmtDocDate } from "@/lib/format";
import type { Stats, Ticket, TicketListResponse } from "@/lib/types";
import { PriorityBadge, StatCard, StatusBadge } from "./ui";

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
  const [recent, setRecent] = useState<Ticket[] | null>(null);
  const [flagged, setFlagged] = useState<Ticket[] | null>(null);

  useEffect(() => {
    api<Stats>("/api/stats").then(setStats).catch(() => {});
    api<TicketListResponse>("/api/tickets?sort=updatedAt&dir=desc&pageSize=5")
      .then((r) => setRecent(r.items))
      .catch(() => setRecent([]));
    api<TicketListResponse>("/api/tickets?needsReview=1&sort=updatedAt&dir=desc&pageSize=5")
      .then((r) => setFlagged(r.items))
      .catch(() => setFlagged([]));
  }, []);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="max-w-2xl">
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900">Requisition Desk</h1>
          <p className="mt-1.5 text-sm leading-relaxed text-slate-600">
            Scan a paper requisition, let OCR read it, check the details against the page — then track it as a
            searchable ticket until it is done.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {stats && stats.pendingScans > 0 && (
            <Link href="/scan" className="btn-secondary border-amber-400 text-amber-800">
              Review {stats.pendingScans} scan{stats.pendingScans === 1 ? "" : "s"} →
            </Link>
          )}
          <Link href="/scan" className="btn-primary">
            + Scan requisition
          </Link>
        </div>
      </div>

      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 sm:gap-3 xl:grid-cols-5">
        <StatCard label="Total tickets" value={stats?.total ?? "–"} />
        <StatCard label="Open" value={stats?.open ?? "–"} hint="Not closed" />
        <StatCard label="Scanned today" value={stats?.scannedToday ?? "–"} />
        <StatCard label="Flagged for review" value={stats?.needsReview ?? "–"} tone="warn" />
        <Link href="/scan" className="col-span-2 block sm:col-span-2 xl:col-span-1">
          <StatCard label="Scans awaiting review" value={stats?.pendingScans ?? "–"} tone="warn" hint="Open review queue →" />
        </Link>
      </div>

      <div className="grid gap-3 lg:grid-cols-2">
        <TicketStrip title="Recently updated" tickets={recent} empty="No tickets yet — scan a requisition to begin." moreHref="/tickets?sort=updatedAt&dir=desc" />
        <TicketStrip
          title="Flagged for review"
          tickets={flagged}
          empty="Nothing flagged. All clear."
          moreHref="/tickets?needsReview=1"
          accent
        />
      </div>

      <div>
        <h2 className="mb-3 text-sm font-semibold uppercase tracking-wide text-slate-500">How it works</h2>
        <div className="grid gap-3 md:grid-cols-3">
          {STEPS.map((s, i) => (
            <div key={s.title} className="card flex flex-col p-5">
              <div className="flex items-center gap-2.5">
                <span className="grid size-7 shrink-0 place-items-center rounded-full bg-brand-600 text-xs font-bold text-white">{i + 1}</span>
                <h3 className="text-base font-semibold text-slate-900">{s.title}</h3>
              </div>
              <p className="mt-2.5 flex-1 text-sm leading-relaxed text-slate-600">{s.body}</p>
              <Link href={s.href} className="btn-secondary mt-4 w-fit">
                {s.cta} →
              </Link>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

function TicketStrip({
  title,
  tickets,
  empty,
  moreHref,
  accent,
}: {
  title: string;
  tickets: Ticket[] | null;
  empty: string;
  moreHref: string;
  accent?: boolean;
}) {
  return (
    <section className="card overflow-hidden">
      <header className={`flex items-center justify-between border-b px-4 py-2.5 ${accent ? "border-amber-200 bg-amber-50" : "border-slate-200 bg-slate-50"}`}>
        <h2 className={`text-sm font-semibold ${accent ? "text-amber-800" : "text-slate-800"}`}>{title}</h2>
        <Link href={moreHref} className="text-xs font-medium text-brand-600 hover:underline">
          View all →
        </Link>
      </header>
      <ul className="divide-y divide-slate-100">
        {tickets === null && <li className="p-4 text-sm text-slate-400">Loading…</li>}
        {tickets?.length === 0 && <li className="p-4 text-sm text-slate-400">{empty}</li>}
        {tickets?.map((t) => (
          <li key={t.id}>
            <Link href={`/tickets/${t.id}`} className="block px-4 py-2.5 transition hover:bg-brand-50/40">
              <div className="flex items-center gap-2">
                <span className="text-xs font-semibold tabular-nums text-brand-700">{t.ticketNo}</span>
                {t.needsReview && <span className="text-[11px] font-medium text-amber-700">⚑</span>}
                <span className="ml-auto flex gap-1.5">
                  <PriorityBadge priority={t.priority} />
                  <StatusBadge status={t.status} />
                </span>
              </div>
              <div className="mt-0.5 line-clamp-1 text-sm text-slate-800">{t.subject || "No subject"}</div>
              <div className="mt-0.5 text-xs text-slate-400">
                {[t.requestedBy, t.department].filter(Boolean).join(" · ")}
                {t.documentDate ? ` · doc ${fmtDocDate(t.documentDate)}` : ""}
                {` · updated ${fmtDateTime(t.updatedAt)}`}
              </div>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}
