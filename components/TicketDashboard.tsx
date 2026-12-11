"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import { api, fmtDateTime, fmtDocDate, todayIso } from "@/lib/format";
import type { Stats, Ticket, TicketListResponse } from "@/lib/types";
import { PRIORITIES, STATUSES } from "@/lib/types";
import { PriorityBadge, Snippet, Spinner, StatCard, StatusBadge } from "./ui";

type SortKey =
  | "ticketNo"
  | "requisitionNo"
  | "subject"
  | "requestedBy"
  | "department"
  | "documentDate"
  | "scannedAt"
  | "priority"
  | "status";

/**
 * Table columns. On laptop-size screens (lg–2xl) the requisition no. folds under the ticket no.
 * and the department under "requested by", so the table fits without sideways scrolling.
 * Below lg the table is replaced by cards.
 */
const COLUMNS: { key: SortKey; label: string; className?: string }[] = [
  { key: "ticketNo", label: "Ticket", className: "w-36 whitespace-nowrap" },
  { key: "requisitionNo", label: "Requisition No.", className: "hidden w-36 2xl:table-cell" },
  { key: "subject", label: "Subject / details", className: "min-w-[220px]" },
  { key: "requestedBy", label: "Requested by", className: "w-44" },
  { key: "department", label: "Department", className: "hidden w-36 2xl:table-cell" },
  { key: "documentDate", label: "Document date", className: "w-28 whitespace-nowrap" },
  { key: "scannedAt", label: "Scanned", className: "w-36 whitespace-nowrap" },
  { key: "priority", label: "Priority", className: "w-24" },
  { key: "status", label: "Status", className: "w-24" },
];

const TEXT_SORTS = new Set<SortKey>(["requisitionNo", "subject", "requestedBy", "department", "status"]);
const FILTER_KEYS = ["status", "priority", "department", "docFrom", "docTo", "scanFrom", "scanTo", "needsReview", "noDocDate"];

export function TicketDashboard() {
  const router = useRouter();
  const sp = useSearchParams();
  const qs = sp.toString();
  const params = useMemo(() => Object.fromEntries(new URLSearchParams(qs)) as Record<string, string>, [qs]);

  const [data, setData] = useState<{ key: string; res: TicketListResponse } | null>(null);
  const [error, setError] = useState<{ key: string; message: string } | null>(null);
  const [stats, setStats] = useState<Stats | null>(null);
  const [statsError, setStatsError] = useState<string | null>(null);
  const [q, setQ] = useState(params.q ?? "");
  const [syncedQ, setSyncedQ] = useState(params.q ?? "");
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [retry, setRetry] = useState(0);

  // keep the box in step when the URL changes (back button, "clear filters")
  if ((params.q ?? "") !== syncedQ) {
    setSyncedQ(params.q ?? "");
    setQ(params.q ?? "");
  }

  function update(patch: Record<string, string | null | undefined>) {
    const next = new URLSearchParams(qs);
    for (const [k, v] of Object.entries(patch)) {
      if (v) next.set(k, v);
      else next.delete(k);
    }
    if (!("page" in patch)) next.delete("page");
    const s = next.toString();
    router.replace(s ? `/tickets?${s}` : "/tickets", { scroll: false });
  }

  // debounce typing into the URL
  useEffect(() => {
    if (q === (params.q ?? "")) return;
    const t = setTimeout(() => {
      const next = new URLSearchParams(qs);
      if (q.trim()) next.set("q", q.trim());
      else next.delete("q");
      next.delete("page");
      router.replace(`/tickets?${next}`, { scroll: false });
    }, 300);
    return () => clearTimeout(t);
  }, [q, qs, params.q, router]);

  useEffect(() => {
    let cancelled = false;
    const key = `${qs}#${retry}`;
    api<TicketListResponse>(`/api/tickets?${qs}`)
      .then((res) => {
        if (cancelled) return;
        setData({ key, res });
        setError(null);
      })
      .catch((e: Error) => !cancelled && setError({ key, message: e.message }));
    return () => {
      cancelled = true;
    };
  }, [qs, retry]);

  useEffect(() => {
    api<Stats>("/api/stats")
      .then((s) => {
        setStats(s);
        setStatsError(null);
      })
      .catch((e: Error) => setStatsError(e.message));
  }, [retry]);

  const key = `${qs}#${retry}`;
  const res = data?.res;
  const failed = error?.key === key ? error.message : statsError;
  const loading = data?.key !== key && error?.key !== key;
  const sort = (params.sort as SortKey | "relevance") ?? (params.q ? "relevance" : "scannedAt");
  const dir = params.dir ?? (sort === "relevance" ? "asc" : "desc");
  const listOf = (k: string) => (params[k] ?? "").split(",").filter(Boolean);
  const toggleIn = (k: string, v: string) => {
    const cur = listOf(k);
    update({ [k]: (cur.includes(v) ? cur.filter((x) => x !== v) : [...cur, v]).join(",") });
  };
  const filterCount = FILTER_KEYS.filter((k) => params[k]).length;
  const page = res?.page ?? 1;
  const pages = res ? Math.max(1, Math.ceil(res.total / res.pageSize)) : 1;
  const exportQs = new URLSearchParams(qs);
  exportQs.delete("page");
  const stat = (n: number | undefined) => (n ?? (statsError ? "!" : "–"));

  function sortBy(k: SortKey) {
    if (sort === k) update({ sort: k, dir: dir === "asc" ? "desc" : "asc" });
    else update({ sort: k, dir: TEXT_SORTS.has(k) ? "asc" : "desc" });
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="min-w-0">
          <h1 className="text-xl font-semibold tracking-tight text-slate-900">Requisition tickets</h1>
          <p className="text-sm text-slate-500">Every scanned requisition, searchable by any word on the paper.</p>
        </div>
        <Link href="/scan" className="btn-primary w-full sm:w-auto">
          + Scan requisition
        </Link>
      </div>

      {failed && (
        <div className="card flex flex-wrap items-center gap-3 border-red-200 bg-red-50 p-3 text-sm text-red-700" role="alert">
          <span className="min-w-0 flex-1">
            <b>Could not reach the ticket database.</b> {failed}
          </span>
          <button className="btn-secondary py-1" onClick={() => setRetry((r) => r + 1)}>
            Retry
          </button>
        </div>
      )}

      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 sm:gap-3 xl:grid-cols-5">
        <StatCard label="Total tickets" value={stat(stats?.total)} />
        <StatCard label="Open" value={stat(stats?.open)} hint="Not closed" />
        <StatCard label="Scanned today" value={stat(stats?.scannedToday)} />
        <StatCard label="Flagged for review" value={stat(stats?.needsReview)} tone="warn" />
        <Link href="/scan" className="col-span-2 block sm:col-span-2 xl:col-span-1">
          <StatCard label="Scans awaiting review" value={stat(stats?.pendingScans)} tone="warn" hint="Open review queue →" />
        </Link>
      </div>

      {/* ---------------------------------------------------------------- filters drawer */}
      {filtersOpen && (
        <div className="fixed inset-0 z-40" role="dialog" aria-modal="true" aria-label="Filters">
          <div className="absolute inset-0 bg-slate-900/40" onClick={() => setFiltersOpen(false)} />
          <aside className="absolute right-0 top-0 flex h-full w-80 max-w-[90vw] flex-col gap-4 overflow-y-auto bg-white p-4 shadow-2xl">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-semibold text-slate-800">Filters</h2>
              <div className="flex items-center gap-3">
                {(filterCount > 0 || params.q) && (
                  <button className="text-xs font-medium text-brand-600 hover:underline" onClick={() => router.replace("/tickets")}>
                    Clear all
                  </button>
                )}
                <button className="text-xs font-medium text-slate-500 hover:text-slate-800" onClick={() => setFiltersOpen(false)}>
                  Close
                </button>
              </div>
            </div>

            <div className="grid gap-4">
            <FacetGroup
              title="Status"
              options={[...STATUSES]}
              counts={res?.facets.status}
              selected={listOf("status")}
              onToggle={(v) => toggleIn("status", v)}
            />
            <FacetGroup
              title="Priority"
              options={[...PRIORITIES]}
              counts={res?.facets.priority}
              selected={listOf("priority")}
              onToggle={(v) => toggleIn("priority", v)}
            />

            <div>
              <label className="label" htmlFor="dept">
                Department
              </label>
              <select id="dept" className="field" value={params.department ?? ""} onChange={(e) => update({ department: e.target.value })}>
                <option value="">All departments</option>
                {Object.entries(res?.facets.department ?? {}).map(([d, n]) => (
                  <option key={d} value={d}>
                    {d} ({n})
                  </option>
                ))}
                {params.department && !res?.facets.department[params.department] && (
                  <option value={params.department}>{params.department}</option>
                )}
              </select>
            </div>

            <div className="space-y-1.5 text-sm sm:pt-5 xl:pt-0">
              <label className="flex cursor-pointer items-center gap-2">
                <input type="checkbox" checked={params.needsReview === "1"} onChange={(e) => update({ needsReview: e.target.checked ? "1" : null })} />
                Flagged for review
              </label>
              <label className="flex cursor-pointer items-center gap-2">
                <input type="checkbox" checked={params.noDocDate === "1"} onChange={(e) => update({ noDocDate: e.target.checked ? "1" : null })} />
                Missing document date
              </label>
            </div>

            <DateRange
              title="Document date (on the paper)"
              from={params.docFrom}
              to={params.docTo}
              onChange={(from, to) => update({ docFrom: from, docTo: to })}
            />
            <DateRange
              title="Scanned date"
              from={params.scanFrom}
              to={params.scanTo}
              onChange={(from, to) => update({ scanFrom: from, scanTo: to })}
              quick
            />
            </div>
          </aside>
        </div>
      )}

      {/* ---------------------------------------------------------------- results */}
      <section className="space-y-3">
          <div className="card flex flex-wrap items-center gap-2 p-2">
            <div className="relative w-full min-w-0 sm:w-auto sm:flex-1">
              <svg className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-slate-400" viewBox="0 0 20 20" fill="currentColor" aria-hidden>
                <path fillRule="evenodd" d="M9 3.5a5.5 5.5 0 1 0 3.47 9.77l3.13 3.13a.75.75 0 1 0 1.06-1.06l-3.13-3.13A5.5 5.5 0 0 0 9 3.5ZM5 9a4 4 0 1 1 8 0 4 4 0 0 1-8 0Z" clipRule="evenodd" />
              </svg>
              <input
                type="search"
                className="field pl-8"
                placeholder="Search ticket no., requisition no., subject, names, any text…"
                value={q}
                onChange={(e) => setQ(e.target.value)}
                aria-label="Search tickets"
              />
            </div>
            <button
              className={`btn-secondary ${filterCount ? "border-brand-500 text-brand-700" : ""}`}
              onClick={() => setFiltersOpen(true)}
              aria-expanded={filtersOpen}
            >
              Filters{filterCount ? ` (${filterCount})` : ""}
            </button>
            <select
              className="field w-auto min-w-0 flex-1 sm:flex-none"
              value={`${sort}:${dir}`}
              onChange={(e) => {
                const [s, d] = e.target.value.split(":");
                update({ sort: s, dir: d });
              }}
              aria-label="Sort"
            >
              {params.q && <option value="relevance:asc">Best match</option>}
              <option value="scannedAt:desc">Newest scanned</option>
              <option value="scannedAt:asc">Oldest scanned</option>
              <option value="documentDate:desc">Document date, newest</option>
              <option value="documentDate:asc">Document date, oldest</option>
              <option value="priority:desc">Priority, highest</option>
              <option value="ticketNo:desc">Ticket no., newest</option>
              {!["relevance", "scannedAt", "documentDate", "priority", "ticketNo"].includes(sort) && (
                <option value={`${sort}:${dir}`}>
                  {COLUMNS.find((c) => c.key === sort)?.label} ({dir === "asc" ? "A–Z" : "Z–A"})
                </option>
              )}
            </select>
            <a className="btn-secondary" href={`/api/tickets/export?${exportQs}`}>
              Export CSV
            </a>
          </div>

          <div className="flex min-h-5 items-center justify-between px-1 text-sm text-slate-500">
            <span>
              {res && (
                <>
                  <b className="text-slate-800">{res.total}</b> ticket{res.total === 1 ? "" : "s"}
                  {params.q && (
                    <>
                      {" "}
                      matching “<span className="text-slate-800">{params.q}</span>”
                    </>
                  )}
                </>
              )}
            </span>
            {loading && (
              <span className="flex items-center gap-1.5">
                <Spinner className="size-3.5" /> Loading
              </span>
            )}
          </div>

          {/* phones & tablets: cards */}
          <ul className={`space-y-2 lg:hidden ${loading ? "opacity-60" : ""}`}>
            {res?.items.map((t) => (
              <li key={t.id}>
                <TicketCard t={t} />
              </li>
            ))}
            {res && res.items.length === 0 && (
              <li className="card px-4 py-10 text-center text-sm text-slate-500">
                <EmptyState filtered={!!(params.q || filterCount)} />
              </li>
            )}
          </ul>

          {/* laptops & desktops: table */}
          <div className="card hidden overflow-x-auto lg:block">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-slate-200 bg-slate-50 text-xs uppercase tracking-wide text-slate-500">
                <tr>
                  {COLUMNS.map((c) => (
                    <th
                      key={c.key}
                      className={`px-3 py-2 font-medium ${c.className ?? ""}`}
                      aria-sort={sort === c.key ? (dir === "asc" ? "ascending" : "descending") : undefined}
                    >
                      <button className="inline-flex items-center gap-1 text-left uppercase hover:text-slate-900" onClick={() => sortBy(c.key)}>
                        {c.label}
                        <span className={sort === c.key ? "text-brand-600" : "text-slate-300"}>
                          {sort === c.key ? (dir === "asc" ? "▲" : "▼") : "↕"}
                        </span>
                      </button>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className={`divide-y divide-slate-100 ${loading ? "opacity-60" : ""}`}>
                {res?.items.map((t) => (
                  <tr key={t.id} className="cursor-pointer align-top hover:bg-brand-50/50" onClick={() => router.push(`/tickets/${t.id}`)}>
                    <td className="whitespace-nowrap px-3 py-2.5">
                      <Link
                        href={`/tickets/${t.id}`}
                        className="text-xs font-semibold tabular-nums text-brand-700 hover:underline"
                        onClick={(e) => e.stopPropagation()}
                      >
                        {t.ticketNo}
                      </Link>
                      <div className="mt-0.5 max-w-36 truncate text-xs text-slate-500 2xl:hidden" title={t.requisitionNo}>
                        {t.requisitionNo || <Missing />}
                      </div>
                      {t.needsReview && <div className="mt-1 text-[11px] font-medium text-amber-700">⚑ Review</div>}
                    </td>
                    <td className="hidden px-3 py-2.5 text-xs text-slate-700 2xl:table-cell">{t.requisitionNo || <Missing />}</td>
                    <td className="px-3 py-2.5">
                      <div className="line-clamp-2 font-medium text-slate-900">{t.subject || <Missing />}</div>
                      {t.snippet && (
                        <div className="mt-1 line-clamp-2 text-xs text-slate-500">
                          <Snippet text={t.snippet} />
                        </div>
                      )}
                      <Tags tags={t.tags} />
                    </td>
                    <td className="px-3 py-2.5 text-slate-700">
                      <span className="line-clamp-2">{t.requestedBy || <Missing />}</span>
                      {t.department && <div className="mt-0.5 line-clamp-1 text-xs text-slate-500 2xl:hidden">{t.department}</div>}
                    </td>
                    <td className="hidden px-3 py-2.5 text-slate-700 2xl:table-cell">{t.department || <Missing />}</td>
                    <td className="whitespace-nowrap px-3 py-2.5 tabular-nums text-slate-700">
                      {t.documentDate ? fmtDocDate(t.documentDate) : <Missing label="No date" />}
                    </td>
                    <td className="whitespace-nowrap px-3 py-2.5 tabular-nums text-slate-500">{fmtDateTime(t.scannedAt)}</td>
                    <td className="px-3 py-2.5">
                      <PriorityBadge priority={t.priority} />
                    </td>
                    <td className="px-3 py-2.5">
                      <StatusBadge status={t.status} />
                    </td>
                  </tr>
                ))}
                {res && res.items.length === 0 && (
                  <tr>
                    <td colSpan={COLUMNS.length} className="px-3 py-14 text-center text-slate-500">
                      <EmptyState filtered={!!(params.q || filterCount)} />
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>

          {res && res.total > 0 && (
            <div className="flex flex-wrap items-center justify-between gap-2 px-1 text-sm text-slate-600">
              <div className="flex items-center gap-2">
                <span className="hidden sm:inline">Rows per page</span>
                <select className="field w-auto py-1" value={String(res.pageSize)} onChange={(e) => update({ pageSize: e.target.value })} aria-label="Rows per page">
                  {[10, 25, 50, 100].map((n) => (
                    <option key={n}>{n}</option>
                  ))}
                </select>
              </div>
              <div className="flex items-center gap-2">
                <span className="tabular-nums">
                  {(page - 1) * res.pageSize + 1}–{Math.min(page * res.pageSize, res.total)} of {res.total}
                </span>
                <button className="btn-secondary py-1" disabled={page <= 1} onClick={() => update({ page: String(page - 1) })}>
                  Prev
                </button>
                <button className="btn-secondary py-1" disabled={page >= pages} onClick={() => update({ page: String(page + 1) })}>
                  Next
                </button>
              </div>
            </div>
          )}
      </section>
    </div>
  );
}

function TicketCard({ t }: { t: Ticket }) {
  return (
    <Link href={`/tickets/${t.id}`} className="card block p-3 transition hover:border-brand-500/40 hover:bg-brand-50/30">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <span className="text-xs font-semibold tabular-nums text-brand-700">{t.ticketNo}</span>
        {t.needsReview && <span className="text-[11px] font-medium text-amber-700">⚑ Review</span>}
        <span className="ml-auto flex gap-1.5">
          <PriorityBadge priority={t.priority} />
          <StatusBadge status={t.status} />
        </span>
      </div>
      <div className="mt-1.5 line-clamp-2 text-sm font-medium text-slate-900">{t.subject || <Missing label="No subject" />}</div>
      {t.snippet && (
        <div className="mt-1 line-clamp-2 text-xs text-slate-500">
          <Snippet text={t.snippet} />
        </div>
      )}
      <div className="mt-1 truncate text-xs text-slate-600">
        {[t.requisitionNo, t.requestedBy, t.department].filter(Boolean).join(" · ") || <Missing />}
      </div>
      <dl className="mt-2 grid grid-cols-2 gap-2 border-t border-slate-100 pt-2 text-xs">
        <div>
          <dt className="text-slate-400">Document date</dt>
          <dd className="tabular-nums text-slate-700">{t.documentDate ? fmtDocDate(t.documentDate) : <Missing label="No date" />}</dd>
        </div>
        <div>
          <dt className="text-slate-400">Scanned</dt>
          <dd className="tabular-nums text-slate-700">{fmtDateTime(t.scannedAt)}</dd>
        </div>
      </dl>
      <Tags tags={t.tags} />
    </Link>
  );
}

function Tags({ tags }: { tags: string[] }) {
  if (!tags.length) return null;
  return (
    <div className="mt-1 flex flex-wrap gap-1">
      {tags.map((tag) => (
        <span key={tag} className="rounded bg-slate-100 px-1.5 text-[11px] text-slate-600">
          #{tag}
        </span>
      ))}
    </div>
  );
}

function EmptyState({ filtered }: { filtered: boolean }) {
  return filtered ? (
    <>No tickets match these filters.</>
  ) : (
    <>
      No tickets yet.{" "}
      <Link href="/scan" className="font-medium text-brand-600 hover:underline">
        Scan the first requisition
      </Link>
      .
    </>
  );
}

function Missing({ label = "—" }: { label?: string }) {
  return <span className="text-slate-300">{label}</span>;
}

function FacetGroup(props: {
  title: string;
  options: string[];
  counts?: Record<string, number>;
  selected: string[];
  onToggle: (v: string) => void;
}) {
  return (
    <div>
      <div className="label">{props.title}</div>
      <div className="flex flex-wrap gap-1.5">
        {props.options.map((o) => {
          const on = props.selected.includes(o);
          return (
            <button
              key={o}
              onClick={() => props.onToggle(o)}
              aria-pressed={on}
              className={`rounded-full border px-2.5 py-1 text-xs font-medium transition ${
                on ? "border-brand-500 bg-brand-50 text-brand-700" : "border-slate-200 bg-white text-slate-600 hover:border-slate-300"
              }`}
            >
              {o}
              <span className="ml-1 tabular-nums text-slate-400">{props.counts?.[o] ?? 0}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}

function DateRange(props: {
  title: string;
  from?: string;
  to?: string;
  onChange: (from: string | null, to: string | null) => void;
  quick?: boolean;
}) {
  const today = todayIso();
  const daysAgo = (n: number) => {
    const d = new Date();
    d.setDate(d.getDate() - n);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  };
  return (
    <div>
      <div className="label">{props.title}</div>
      <div className="grid grid-cols-2 gap-1.5">
        <input
          type="date"
          className="field min-w-0 px-1.5 text-xs"
          value={props.from ?? ""}
          max={props.to}
          onChange={(e) => props.onChange(e.target.value || null, props.to ?? null)}
          aria-label={`${props.title} from`}
        />
        <input
          type="date"
          className="field min-w-0 px-1.5 text-xs"
          value={props.to ?? ""}
          min={props.from}
          onChange={(e) => props.onChange(props.from ?? null, e.target.value || null)}
          aria-label={`${props.title} to`}
        />
      </div>
      <div className="mt-1.5 flex flex-wrap items-center gap-1 text-[11px]">
        {props.quick &&
          [
            ["Today", today, today],
            ["7 days", daysAgo(6), today],
            ["30 days", daysAgo(29), today],
          ].map(([l, f, t]) => (
            <button key={l} className="rounded border border-slate-200 px-1.5 py-0.5 text-slate-600 hover:bg-slate-50" onClick={() => props.onChange(f, t)}>
              {l}
            </button>
          ))}
        {(props.from || props.to) && (
          <button className="ml-1 text-brand-600 hover:underline" onClick={() => props.onChange(null, null)}>
            Clear dates
          </button>
        )}
      </div>
    </div>
  );
}
