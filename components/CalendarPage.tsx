"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { api } from "@/lib/format";
import type { Ticket, TicketListResponse } from "@/lib/types";
import { Spinner } from "./ui";

/** Status → Acara category colour. */
const STATUS_COLOR: Record<string, { chip: string; dot: string; label: string }> = {
  New: { chip: "bg-brand-500", dot: "bg-brand-500", label: "New" },
  "In Progress": { chip: "bg-violet-a", dot: "bg-violet-a", label: "In Progress" },
  Pending: { chip: "bg-mango", dot: "bg-mango", label: "Pending" },
  Closed: { chip: "bg-leaf", dot: "bg-leaf", label: "Closed" },
};
const colorOf = (status: string) => STATUS_COLOR[status] ?? STATUS_COLOR.Closed;

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const dayOfTicket = (t: Ticket, by: "document" | "scanned") =>
  by === "document" ? t.documentDate : t.scannedAt ? iso(new Date(t.scannedAt)) : null;

export function CalendarPage() {
  const now = new Date();
  const [cursor, setCursor] = useState({ y: now.getFullYear(), m: now.getMonth() });
  const [by, setBy] = useState<"document" | "scanned">("document");
  const [data, setData] = useState<{ key: string; items: Ticket[] } | null>(null);
  const [fail, setFail] = useState<{ key: string; message: string } | null>(null);
  const [selected, setSelected] = useState<string | null>(null);

  const firstDay = new Date(cursor.y, cursor.m, 1);
  const lastDay = new Date(cursor.y, cursor.m + 1, 0);
  const key = `${cursor.y}-${cursor.m}-${by}`;
  const items = data?.key === key ? data.items : null;
  const error = fail?.key === key ? fail.message : null;

  useEffect(() => {
    let cancelled = false;
    const first = new Date(cursor.y, cursor.m, 1);
    const last = new Date(cursor.y, cursor.m + 1, 0);
    const range =
      by === "document"
        ? `docFrom=${iso(first)}&docTo=${iso(last)}&sort=documentDate&dir=asc`
        : `scanFrom=${iso(first)}&scanTo=${iso(last)}&sort=scannedAt&dir=asc`;
    api<TicketListResponse>(`/api/tickets?${range}&pageSize=300`)
      .then((r) => !cancelled && setData({ key, items: r.items }))
      .catch((e: Error) => !cancelled && setFail({ key, message: e.message }));
    return () => {
      cancelled = true;
    };
  }, [cursor, by, key]);

  /** yyyy-mm-dd → tickets on that day */
  const byDay = useMemo(() => {
    const map = new Map<string, Ticket[]>();
    for (const t of items ?? []) {
      const d = dayOfTicket(t, by);
      if (!d) continue;
      const arr = map.get(d) ?? [];
      arr.push(t);
      map.set(d, arr);
    }
    return map;
  }, [items, by]);

  /** 6×7 cells covering the month, leading/trailing days from adjacent months. */
  const cells = useMemo(() => {
    const start = new Date(cursor.y, cursor.m, 1 - new Date(cursor.y, cursor.m, 1).getDay());
    return Array.from({ length: 42 }, (_, i) => {
      const d = new Date(start.getFullYear(), start.getMonth(), start.getDate() + i);
      return { date: d, key: iso(d), inMonth: d.getMonth() === cursor.m };
    });
  }, [cursor]);

  const todayKey = iso(new Date());
  const move = (delta: number) => setCursor((c) => ({ y: new Date(c.y, c.m + delta, 1).getFullYear(), m: new Date(c.y, c.m + delta, 1).getMonth() }));
  const selectedTickets = selected ? (byDay.get(selected) ?? []) : [];

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="text-xs text-mute">App &nbsp;›&nbsp; Calendar</p>
          <h1 className="font-display mt-0.5 text-xl font-semibold tracking-tight text-ink">Calendar</h1>
        </div>
        <Link href="/scan" className="btn-primary">
          + Scan requisition
        </Link>
      </div>

      {error && <div className="card border-red-200 bg-red-50 p-3 text-sm text-red-700">{error}</div>}

      <div className="grid gap-4 xl:grid-cols-[280px_minmax(0,1fr)]">
        {/* ------------------------------------------------------------ left panel */}
        <div className="space-y-4">
          <div className="card p-4">
            <h2 className="font-display text-sm font-semibold text-ink">Events</h2>
            <p className="mt-1 text-xs text-mute">Tickets placed on their {by === "document" ? "document" : "scanned"} date. Click a day or a ticket.</p>
            <div className="mt-3 space-y-1.5">
              {(items ?? [])
                .filter((t) => dayOfTicket(t, by) && dayOfTicket(t, by)! >= iso(firstDay) && dayOfTicket(t, by)! <= iso(lastDay))
                .slice(0, 10)
                .map((t) => (
                  <Link
                    key={t.id}
                    href={`/tickets/${t.id}`}
                    className={`block truncate rounded-md px-2.5 py-1.5 text-xs font-medium text-white ${colorOf(t.status).chip}`}
                    title={t.subject}
                  >
                    {t.ticketNo} · {t.subject || "No subject"}
                  </Link>
                ))}
              {items && items.length === 0 && <p className="text-xs text-slate-400">No tickets in {MONTHS[cursor.m]}.</p>}
              {items === null && <p className="flex items-center gap-2 text-xs text-slate-400"><Spinner className="size-3" /> Loading…</p>}
            </div>
          </div>

          <div className="card p-4">
            <h3 className="font-display text-sm font-semibold text-ink">Categories</h3>
            <div className="mt-2 space-y-1.5 text-sm">
              {Object.values(STATUS_COLOR).map((s) => (
                <div key={s.label} className="flex items-center gap-2 text-mute">
                  <span className={`size-2.5 rounded-full ${s.dot}`} />
                  {s.label}
                </div>
              ))}
            </div>
          </div>

          {selected && (
            <div className="card p-4">
              <h3 className="font-display text-sm font-semibold text-ink">
                {new Date(`${selected}T00:00:00`).toLocaleDateString(undefined, { day: "numeric", month: "long", year: "numeric" })}
              </h3>
              <ul className="mt-2 space-y-1.5">
                {selectedTickets.map((t) => (
                  <li key={t.id}>
                    <Link href={`/tickets/${t.id}`} className="flex items-center gap-2 rounded-md p-1 text-sm hover:bg-slate-50">
                      <span className={`size-2 shrink-0 rounded-full ${colorOf(t.status).dot}`} />
                      <span className="truncate text-ink">{t.subject || t.ticketNo}</span>
                    </Link>
                  </li>
                ))}
                {!selectedTickets.length && <li className="text-xs text-slate-400">No tickets this day.</li>}
              </ul>
            </div>
          )}
        </div>

        {/* ------------------------------------------------------------ month grid */}
        <div className="card overflow-hidden">
          <div className="flex flex-wrap items-center gap-2 border-b border-slate-200 px-4 py-3">
            <h2 className="font-display text-base font-semibold text-ink">
              {MONTHS[cursor.m]} {cursor.y}
            </h2>
            <div className="ml-auto flex items-center gap-1">
              <div className="mr-2 hidden overflow-hidden rounded-md border border-slate-200 text-xs sm:flex">
                {(["document", "scanned"] as const).map((k) => (
                  <button
                    key={k}
                    onClick={() => setBy(k)}
                    className={`px-2.5 py-1.5 capitalize ${by === k ? "bg-brand-500 text-white" : "text-mute hover:bg-slate-50"}`}
                  >
                    {k === "document" ? "Document date" : "Scanned date"}
                  </button>
                ))}
              </div>
              <button className="btn-ghost px-2 py-1" onClick={() => move(-1)} aria-label="Previous month">‹</button>
              <button
                className="btn-ghost px-2 py-1 text-xs"
                onClick={() => setCursor({ y: new Date().getFullYear(), m: new Date().getMonth() })}
              >
                Today
              </button>
              <button className="btn-ghost px-2 py-1" onClick={() => move(1)} aria-label="Next month">›</button>
            </div>
          </div>

          <div className="grid grid-cols-7 border-b border-slate-200 bg-slate-50">
            {WEEKDAYS.map((d) => (
              <div key={d} className="px-2 py-1.5 text-center text-[11px] font-medium uppercase tracking-wide text-mute">
                {d}
              </div>
            ))}
          </div>

          <div className="grid grid-cols-7">
            {cells.map((c, i) => {
              const tickets = byDay.get(c.key) ?? [];
              const isToday = c.key === todayKey;
              const isSelected = c.key === selected;
              return (
                <button
                  key={c.key}
                  onClick={() => setSelected(isSelected ? null : c.key)}
                  className={`flex min-h-24 flex-col gap-0.5 border-b border-slate-100 p-1.5 text-left align-top transition hover:bg-brand-50/40 sm:min-h-28 ${
                    i % 7 !== 0 ? "border-l" : ""
                  } ${isSelected ? "bg-brand-50" : ""} ${c.inMonth ? "bg-white" : "bg-slate-50/60"}`}
                >
                  <span
                    className={`grid size-6 place-items-center rounded-full text-xs font-medium tabular-nums ${
                      isToday ? "bg-brand-500 text-white" : c.inMonth ? "text-ink" : "text-slate-400"
                    }`}
                  >
                    {c.date.getDate()}
                  </span>
                  {tickets.slice(0, 3).map((t) => (
                    <span
                      key={t.id}
                      className={`truncate rounded px-1.5 py-0.5 text-[10px] font-medium text-white ${colorOf(t.status).chip}`}
                      title={`${t.ticketNo} — ${t.subject}`}
                    >
                      {t.ticketNo}
                    </span>
                  ))}
                  {tickets.length > 3 && <span className="px-1 text-[10px] text-slate-400">+{tickets.length - 3} more</span>}
                </button>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
}
