import type { ReactNode } from "react";

const STATUS_STYLE: Record<string, string> = {
  New: "bg-sky-50 text-sky-700 ring-sky-200",
  "In Progress": "bg-violet-50 text-violet-700 ring-violet-200",
  Pending: "bg-amber-50 text-amber-800 ring-amber-200",
  Closed: "bg-slate-100 text-slate-600 ring-slate-200",
};

const PRIORITY_STYLE: Record<string, string> = {
  "Most Urgent": "bg-red-600 text-white ring-red-600",
  Immediate: "bg-red-50 text-red-700 ring-red-200",
  Urgent: "bg-orange-50 text-orange-700 ring-orange-200",
  Normal: "bg-white text-slate-500 ring-slate-200",
};

function Pill({ className, children, title }: { className: string; children: ReactNode; title?: string }) {
  return (
    <span
      title={title}
      className={`inline-flex items-center whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-medium ring-1 ring-inset ${className}`}
    >
      {children}
    </span>
  );
}

export function StatusBadge({ status }: { status: string }) {
  return <Pill className={STATUS_STYLE[status] ?? STATUS_STYLE.Closed}>{status}</Pill>;
}

export function PriorityBadge({ priority }: { priority: string }) {
  return <Pill className={PRIORITY_STYLE[priority] ?? PRIORITY_STYLE.Normal}>{priority || "Normal"}</Pill>;
}

export const LOW_CONFIDENCE = 75;

/** OCR confidence for an extracted value. Typed values and values not found get their own label. */
export function ConfidencePill({ confidence, source }: { confidence: number | null; source?: string }) {
  if (source === "manual") return <Pill className="bg-brand-50 text-brand-700 ring-brand-100">Edited</Pill>;
  if (source === "missing" || confidence == null)
    return <Pill className="bg-slate-100 text-slate-500 ring-slate-200">Not found</Pill>;
  const low = confidence < LOW_CONFIDENCE;
  return (
    <Pill
      title="OCR confidence for the words this value came from"
      className={low ? "bg-amber-50 text-amber-800 ring-amber-300" : "bg-emerald-50 text-emerald-700 ring-emerald-200"}
    >
      {low ? "Check · " : ""}
      {confidence}%
    </Pill>
  );
}

export function StatCard({ label, value, hint, tone }: { label: string; value: number | string; hint?: string; tone?: "warn" }) {
  return (
    <div className="card px-4 py-3">
      <div className="text-xs font-medium text-slate-500">{label}</div>
      <div className={`mt-1 text-2xl font-semibold tabular-nums ${tone === "warn" && value ? "text-amber-700" : "text-slate-900"}`}>
        {value}
      </div>
      {hint && <div className="mt-0.5 text-xs text-slate-400">{hint}</div>}
    </div>
  );
}

/** Renders "[[hit]]" markers from SQLite FTS snippets as highlighted text. */
export function Snippet({ text }: { text: string }) {
  const parts = text.split(/(\[\[.*?\]\])/g);
  return (
    <>
      {parts.map((p, i) =>
        p.startsWith("[[") ? <mark key={i}>{p.slice(2, -2)}</mark> : <span key={i}>{p}</span>,
      )}
    </>
  );
}

export function Spinner({ className = "size-4" }: { className?: string }) {
  return (
    <svg className={`animate-spin ${className}`} viewBox="0 0 24 24" fill="none" aria-hidden>
      <circle cx="12" cy="12" r="10" stroke="currentColor" strokeOpacity="0.25" strokeWidth="3" />
      <path d="M22 12a10 10 0 0 0-10-10" stroke="currentColor" strokeWidth="3" strokeLinecap="round" />
    </svg>
  );
}
