"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api, fmtBytes, fmtDateTime, fmtDocDate } from "@/lib/format";
import type { ExtraParam, FieldKey, ScanPage, Ticket, TicketEvent, TicketFile } from "@/lib/types";
import { FIELD_DEFS, PRIORITIES, STATUSES } from "@/lib/types";
import { DocumentViewer } from "./DocumentViewer";
import { ExtrasEditor } from "./ScanWorkspace";
import { PriorityBadge, Spinner, StatusBadge } from "./ui";

type FullTicket = Ticket & { events: TicketEvent[]; attachments: TicketFile[] };
type Draft = Record<FieldKey | "status" | "assignedTo" | "notes" | "tags", string> & { extras: ExtraParam[] };

const toDraft = (t: FullTicket): Draft => ({
  requisitionNo: t.requisitionNo,
  documentDate: t.documentDate ?? "",
  subject: t.subject,
  requestedBy: t.requestedBy,
  addressedTo: t.addressedTo,
  department: t.department,
  referenceNo: t.referenceNo,
  priority: t.priority,
  contact: t.contact,
  description: t.description,
  status: t.status,
  assignedTo: t.assignedTo,
  notes: t.notes,
  tags: t.tags.join(", "),
  extras: t.extras,
});

const operatorName = () => localStorage.getItem("rd-operator") || "Staff";

export function TicketDetail() {
  const { id } = useParams<{ id: string }>();
  const [ticket, setTicket] = useState<FullTicket | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [tab, setTab] = useState<"doc" | "text">("doc");
  const [find, setFind] = useState("");
  const attachRef = useRef<HTMLInputElement>(null);
  const processingRef = useRef(new Set<number>());

  /** Keep OCR'ing an attached document until it reports done (a few pages per call). */
  const processFile = useCallback(
    async (fileId: number) => {
      if (processingRef.current.has(fileId)) return;
      processingRef.current.add(fileId);
      try {
        for (;;) {
          const res = await fetch(`/api/tickets/${id}/files/${fileId}/process`, { method: "POST" });
          const j = (await res.json().catch(() => null)) as { file?: TicketFile; error?: string } | null;
          if (!res.ok) throw new Error(j?.error ?? `Processing failed (${res.status})`);
          if (j?.file) setTicket((prev) => (prev ? { ...prev, attachments: prev.attachments.map((a) => (a.id === fileId ? j.file! : a)) } : prev));
          if (!j?.file || j.file.status === "done") break;
        }
      } catch (e) {
        setError((e as Error).message);
      } finally {
        processingRef.current.delete(fileId);
      }
    },
    [id],
  );

  useEffect(() => {
    api<FullTicket>(`/api/tickets/${id}`)
      .then((t) => {
        setTicket(t);
        setDraft(toDraft(t));
        for (const f of t.attachments) if (f.status !== "done") processFile(f.id);
      })
      .catch((e: Error) => setError(e.message));
  }, [id, processFile]);

  const dirty = useMemo(() => ticket && draft && JSON.stringify(toDraft(ticket)) !== JSON.stringify(draft), [ticket, draft]);

  /** Original scan pages followed by each attachment's pages — one continuous viewer. */
  const docPages = useMemo(() => {
    if (!ticket) return [] as ScanPage[];
    const out: ScanPage[] = [...ticket.pages];
    for (const f of ticket.attachments) {
      const base = out.length;
      for (const p of f.pages) out.push({ ...p, page: base + p.page, source: p.source ?? f.fileName });
    }
    return out;
  }, [ticket]);

  /** Searchable text of the original plus every attached document. */
  const fullOcrText = useMemo(() => {
    if (!ticket) return "";
    const parts = [ticket.ocrText ?? ""];
    for (const f of ticket.attachments) if (f.ocrText) parts.push(`────── ${f.fileName} ──────\n\n${f.ocrText}`);
    return parts.join("\n\n");
  }, [ticket]);

  async function save(patch?: Partial<Draft> & { needsReview?: boolean }) {
    if (!draft) return;
    setSaving(true);
    setError(null);
    const body = patch ?? { ...draft, tags: draft.tags.split(",").map((t) => t.trim()).filter(Boolean) };
    try {
      const t = await api<FullTicket>(`/api/tickets/${id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...body, actor: operatorName() }),
      });
      setTicket(t);
      setDraft(toDraft(t));
      setSaved(true);
      setTimeout(() => setSaved(false), 2000);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setSaving(false);
    }
  }

  async function attach(file: File | null) {
    if (!file) return;
    setUploading(true);
    setError(null);
    try {
      const form = new FormData();
      form.append("file", file);
      form.append("actor", operatorName());
      const res = await fetch(`/api/tickets/${id}/files`, { method: "POST", body: form });
      const added = (await res.json().catch(() => null)) as (TicketFile & { error?: string }) | null;
      if (!res.ok) throw new Error(added?.error ?? `Upload failed (${res.status})`);
      setTicket(await api<FullTicket>(`/api/tickets/${id}`));
      if (added?.id && added.status !== "done") await processFile(added.id);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setUploading(false);
      if (attachRef.current) attachRef.current.value = "";
    }
  }

  async function removeAttachment(f: TicketFile) {
    if (!confirm(`Remove “${f.fileName}”?`)) return;
    setError(null);
    try {
      await api(`/api/tickets/${id}/files/${f.id}?actor=${encodeURIComponent(operatorName())}`, { method: "DELETE" });
      setTicket(await api<FullTicket>(`/api/tickets/${id}`));
    } catch (e) {
      setError((e as Error).message);
    }
  }

  if (error && !ticket) {
    return (
      <div className="card p-6 text-sm">
        <p className="text-red-700">{error}</p>
        <Link href="/tickets" className="mt-2 inline-block text-brand-600 hover:underline">
          ← Back to tickets
        </Link>
      </div>
    );
  }
  if (!ticket || !draft) {
    return (
      <div className="flex items-center gap-2 p-6 text-sm text-slate-500">
        <Spinner /> Loading ticket…
      </div>
    );
  }

  const set = (k: keyof Draft, v: string) => setDraft({ ...draft, [k]: v });

  return (
    <div className="space-y-4">
      <div>
        <Link href="/tickets" className="text-xs text-slate-500 hover:text-brand-600">
          ← All tickets
        </Link>
        <div className="mt-1 flex flex-wrap items-center gap-2">
          <h1 className="text-xl font-semibold tabular-nums tracking-tight text-slate-900">{ticket.ticketNo}</h1>
          <StatusBadge status={ticket.status} />
          <PriorityBadge priority={ticket.priority} />
          {ticket.needsReview && (
            <span className="rounded-full bg-amber-100 px-2 py-0.5 text-xs font-medium text-amber-800">⚑ Flagged for review</span>
          )}
        </div>
        <p className="mt-1 max-w-3xl text-sm text-slate-600">{ticket.subject}</p>
      </div>

      {error && <div className="card border-red-200 bg-red-50 p-3 text-sm text-red-700">{error}</div>}

      {/* ------------------------------------------------------------------ fields, full width */}
      <div className="card grid grid-cols-1 gap-3 p-4 sm:grid-cols-2">
        <div>
          <label className="label" htmlFor="d-date">
            Document date <span className="font-normal text-slate-400">(on paper)</span>
          </label>
          <input id="d-date" type="date" className="field" value={draft.documentDate} onChange={(e) => set("documentDate", e.target.value)} />
          {!draft.documentDate && <div className="mt-1 text-[11px] text-amber-700">Not recorded</div>}
          {draft.documentDate && <div className="mt-1 text-[11px] text-slate-500">{fmtDocDate(draft.documentDate)}</div>}
        </div>
        <div>
          <div className="label">Scanned date</div>
          <div className="field bg-slate-100 text-slate-700">{fmtDateTime(ticket.scannedAt)}</div>
          <div className="mt-1 text-[11px] text-slate-500">By {ticket.createdBy || "—"}</div>
        </div>
      </div>

      <div className="card space-y-3 p-4">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div>
            <label className="label" htmlFor="d-status">
              Status
            </label>
            <select id="d-status" className="field" value={draft.status} onChange={(e) => set("status", e.target.value)}>
              {STATUSES.map((s) => (
                <option key={s}>{s}</option>
              ))}
            </select>
          </div>
          <div>
            <label className="label" htmlFor="d-assigned">
              Assigned to
            </label>
            <input id="d-assigned" className="field" value={draft.assignedTo} onChange={(e) => set("assignedTo", e.target.value)} />
          </div>
        </div>
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
          {FIELD_DEFS.filter((f) => f.key !== "documentDate").map((f) => (
            <div key={f.key} className={f.key === "description" || f.key === "subject" || f.key === "addressedTo" ? "md:col-span-2" : ""}>
              <label className="label" htmlFor={`d-${f.key}`}>
                {f.label}
                {ticket.lowConfidenceFields.includes(f.key) && (
                  <span className="ml-1 font-normal text-amber-700" title="Accepted from OCR with low confidence">
                    · low OCR confidence
                  </span>
                )}
              </label>
              {f.key === "priority" ? (
                <select id={`d-${f.key}`} className="field" value={draft.priority} onChange={(e) => set("priority", e.target.value)}>
                  {PRIORITIES.map((p) => (
                    <option key={p}>{p}</option>
                  ))}
                </select>
              ) : f.key === "description" || f.key === "subject" || f.key === "addressedTo" ? (
                <textarea
                  id={`d-${f.key}`}
                  className="field"
                  rows={f.key === "description" ? 5 : 2}
                  value={draft[f.key]}
                  onChange={(e) => set(f.key, e.target.value)}
                />
              ) : (
                <input id={`d-${f.key}`} className="field" value={draft[f.key]} onChange={(e) => set(f.key, e.target.value)} />
              )}
            </div>
          ))}
        </div>
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
          <div>
            <label className="label" htmlFor="d-tags">
              Tags
            </label>
            <input id="d-tags" className="field" value={draft.tags} onChange={(e) => set("tags", e.target.value)} />
          </div>
          <div>
            <label className="label" htmlFor="d-notes">
              Notes
            </label>
            <textarea id="d-notes" className="field" rows={3} value={draft.notes} onChange={(e) => set("notes", e.target.value)} />
          </div>
        </div>
      </div>

      <ExtrasEditor extras={draft.extras} onChange={(extras) => setDraft({ ...draft, extras })} />

      {/* ------------------------------------------------------------------ document, full width */}
      <div className="card flex h-[75vh] min-h-[480px] flex-col overflow-hidden">
        <div className="flex items-center gap-1 border-b border-slate-200 px-2 pt-2">
          {(
            [
              ["doc", "Original document"],
              ["text", "OCR text"],
            ] as const
          ).map(([k, l]) => (
            <button
              key={k}
              onClick={() => setTab(k)}
              className={`-mb-px rounded-t-md border px-3 py-1.5 text-sm ${
                tab === k ? "border-slate-200 border-b-white bg-white font-medium text-slate-900" : "border-transparent text-slate-500 hover:text-slate-800"
              }`}
            >
              {l}
            </button>
          ))}
          <span className="ml-auto hidden truncate px-2 text-xs text-slate-400 sm:block">
            {ticket.fileName} · OCR {ticket.ocrConfidence}%
          </span>
        </div>
        {tab === "doc" ? (
          <DocumentViewer pages={docPages} fileUrl={ticket.fileUrl} />
        ) : (
          <div className="flex flex-1 flex-col overflow-hidden">
            <div className="border-b border-slate-100 p-2">
              <input className="field" placeholder="Find in text…" value={find} onChange={(e) => setFind(e.target.value)} />
            </div>
            <pre className="flex-1 overflow-auto whitespace-pre-wrap p-4 text-xs leading-relaxed text-slate-700">
              <Highlighted text={fullOcrText} term={find} />
            </pre>
          </div>
        )}
      </div>

      {/* ------------------------------------------------------------------ attached documents */}
      <div className="card space-y-3 p-4">
        <div className="flex items-center justify-between">
          <h3 className="text-sm font-semibold text-slate-800">Documents</h3>
          <button className="btn-secondary py-1 text-xs" disabled={uploading} onClick={() => attachRef.current?.click()}>
            {uploading ? <Spinner /> : null} Attach a document
          </button>
          <input
            ref={attachRef}
            type="file"
            hidden
            accept="application/pdf,image/jpeg,image/png,image/tiff,image/webp,image/bmp"
            onChange={(e) => attach(e.target.files?.[0] ?? null)}
          />
        </div>
        <ul className="divide-y divide-slate-100 text-sm">
          <li className="flex items-center gap-2 py-1.5">
            <a href={ticket.fileUrl ?? undefined} target="_blank" className="font-medium text-brand-700 hover:underline">
              {ticket.fileName || "Original document"}
            </a>
            <span className="text-xs text-slate-400">original scan</span>
          </li>
          {ticket.attachments.map((f) => (
            <li key={f.id} className="flex items-center gap-2 py-1.5">
              <a href={`/api/tickets/${id}/files/${f.id}`} target="_blank" className="font-medium text-brand-700 hover:underline">
                {f.fileName}
              </a>
              <span className="text-xs text-slate-400">
                {fmtBytes(f.fileSize)} · {fmtDateTime(f.addedAt)}
                {f.addedBy ? ` · ${f.addedBy}` : ""}
              </span>
              {f.status === "processing" && (
                <span className="inline-flex items-center gap-1 text-xs text-amber-700">
                  <Spinner /> reading text{f.progress?.total ? ` (${f.progress.done}/${f.progress.total})` : "…"}
                </span>
              )}
              <button className="ml-auto text-xs text-slate-400 hover:text-red-600" onClick={() => removeAttachment(f)} aria-label={`Remove ${f.fileName}`}>
                Remove
              </button>
            </li>
          ))}
          {!ticket.fileUrl && !ticket.attachments.length && <li className="py-1.5 text-slate-400">No documents on this ticket.</li>}
        </ul>
      </div>

      {/* ------------------------------------------------------------------ activity */}
      <div className="card p-4">
        <h3 className="mb-3 text-sm font-semibold text-slate-800">Activity</h3>
        <ol className="space-y-3 border-l border-slate-200 pl-4">
          {ticket.events.map((e) => (
            <li key={e.id} className="relative text-sm">
              <span className="absolute -left-[21px] top-1.5 size-2.5 rounded-full border-2 border-white bg-slate-300" />
              <div className="text-xs text-slate-500">
                {fmtDateTime(e.at)} · <span className="font-medium text-slate-700">{e.actor}</span>
              </div>
              <EventDetail text={e.detail || e.action} />
            </li>
          ))}
        </ol>
      </div>

      {/* ------------------------------------------------------------------ actions, at the very end */}
      <div className="card flex flex-wrap items-center justify-between gap-3 p-4">
        <button
          className={ticket.needsReview ? "btn-secondary" : "btn-ghost"}
          disabled={saving}
          onClick={() => save({ needsReview: !ticket.needsReview })}
        >
          {ticket.needsReview ? "Mark as verified" : "⚑ Flag for review"}
        </button>
        <button className="btn-primary" disabled={!dirty || saving} onClick={() => save()}>
          {saving && <Spinner />} {saved ? "Saved" : "Save changes"}
        </button>
      </div>
    </div>
  );
}

/** Long log entries (notes, field diffs) clamp to two lines and expand on click. */
function EventDetail({ text }: { text: string }) {
  const [open, setOpen] = useState(false);
  const expandable = text.length > 90 || text.includes("\n");
  if (!expandable) return <div className="whitespace-pre-wrap text-slate-700">{text}</div>;
  return (
    <button className="block w-full text-left" onClick={() => setOpen((o) => !o)} aria-expanded={open}>
      <span className={`block whitespace-pre-wrap text-slate-700 ${open ? "" : "line-clamp-2"}`}>{text}</span>
      <span className="text-xs font-medium text-brand-600 hover:underline">{open ? "Show less" : "Show more"}</span>
    </button>
  );
}

function Highlighted({ text, term }: { text: string; term: string }) {
  const t = term.trim();
  if (t.length < 2) return <>{text}</>;
  const re = new RegExp(`(${t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")})`, "gi");
  return (
    <>
      {text.split(re).map((p, i) => (i % 2 ? <mark key={i}>{p}</mark> : <span key={i}>{p}</span>))}
    </>
  );
}
