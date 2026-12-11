"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { api, fmtBytes, fmtDateTime, fmtDocDate } from "@/lib/format";
import type { ExtraParam, FieldKey, ScanResult, Ticket } from "@/lib/types";
import { FIELD_DEFS, PRIORITIES, STATUSES } from "@/lib/types";
import { DocumentViewer } from "./DocumentViewer";
import { ConfidencePill, LOW_CONFIDENCE, Spinner } from "./ui";

type InboxInfo = { path: string; waiting: number };
type UploadResult = { scans: ScanResult[]; errors: { fileName: string; error: string }[] };
type ProcessResult = { scan: ScanResult; done: boolean; processed: number; total: number };

const REQUIRED: FieldKey[] = ["requisitionNo", "subject", "documentDate"];
const OPERATOR_KEY = "rd-operator";
/** OCR takes seconds per page, never minutes — a longer wait means the request is stuck or the backend is waking up. */
const UPLOAD_TIMEOUT_MS = 180_000;
const IMPORT_TIMEOUT_MS = 300_000;

function friendlyError(e: unknown, timeoutMsg: string) {
  return (e as Error).name === "TimeoutError" ? timeoutMsg : (e as Error).message;
}

/** Operator name, remembered in this browser (localStorage), without a hydration mismatch. */
function useOperator() {
  const value = useSyncExternalStore(
    (cb) => {
      window.addEventListener("storage", cb);
      window.addEventListener(OPERATOR_KEY, cb);
      return () => {
        window.removeEventListener("storage", cb);
        window.removeEventListener(OPERATOR_KEY, cb);
      };
    },
    () => localStorage.getItem(OPERATOR_KEY) ?? "",
    () => "",
  );
  const set = (v: string) => {
    localStorage.setItem(OPERATOR_KEY, v);
    window.dispatchEvent(new Event(OPERATOR_KEY));
  };
  return [value, set] as const;
}

export function ScanWorkspace() {
  const [pending, setPending] = useState<ScanResult[] | null>(null);
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [errors, setErrors] = useState<string[]>([]);
  const [inbox, setInbox] = useState<InboxInfo | null>(null);
  const [autoImport, setAutoImport] = useState(false);
  const [created, setCreated] = useState<Ticket | null>(null);
  const [operator, setOperator] = useOperator();
  const [dragOver, setDragOver] = useState(false);
  const [maxUpload, setMaxUpload] = useState(40 * 1024 * 1024);
  const fileRef = useRef<HTMLInputElement>(null);
  const cameraRef = useRef<HTMLInputElement>(null);

  const refresh = useCallback(async (select?: number) => {
    const list = await api<ScanResult[]>("/api/scans");
    setPending(list);
    setSelectedId((cur) => select ?? (list.some((s) => s.id === cur) ? cur : (list[0]?.id ?? null)));
  }, []);

  useEffect(() => {
    api<ScanResult[]>("/api/scans")
      .then((list) => {
        setPending(list);
        setSelectedId(list[0]?.id ?? null);
      })
      .catch((e: Error) => setErrors([e.message]));
    // the host's request-size limit (4.5 MB on Vercel) decides which files can be sent
    api<{ storage?: { maxUploadBytes: number } }>("/api/health")
      .then((h) => h.storage && setMaxUpload(h.storage.maxUploadBytes))
      .catch(() => {});
  }, []);

  const importInbox = useCallback(async () => {
    setBusy("Importing from the scanner folder and reading text…");
    try {
      const r = await api<{ imported: { scanId: number }[]; failed: { file: string; error: string }[] }>("/api/inbox", {
        method: "POST",
        signal: AbortSignal.timeout(IMPORT_TIMEOUT_MS),
      });
      setErrors(r.failed.map((f) => `${f.file}: ${f.error}`));
      await refresh(r.imported[0]?.scanId);
      setInbox(await api<InboxInfo>("/api/inbox"));
    } catch (e) {
      setErrors([friendlyError(e, "The import took too long and was stopped — import fewer files at a time.")]);
    } finally {
      setBusy(null);
    }
  }, [refresh]);

  // watch the scanner hot folder
  useEffect(() => {
    let stop = false;
    const tick = async () => {
      try {
        const info = await api<InboxInfo>("/api/inbox");
        if (stop) return;
        setInbox(info);
        if (autoImport && info.waiting > 0 && !busy) await importInbox();
      } catch {}
    };
    tick();
    const t = setInterval(tick, 8000);
    return () => {
      stop = true;
      clearInterval(t);
    };
  }, [autoImport, busy, importInbox]);

  /** Keep OCR going on a scan until every page is read (a few pages per request on time-limited hosts). */
  const finishProcessing = useCallback(
    async (scanId: number, label: string) => {
      for (;;) {
        const r = await api<ProcessResult>(`/api/scans/${scanId}/process`, {
          method: "POST",
          signal: AbortSignal.timeout(UPLOAD_TIMEOUT_MS),
        });
        if (r.done) return r.scan;
        setBusy(`Reading text from ${label} (page ${r.processed} of ${r.total})…`);
      }
    },
    [],
  );

  const resumeProcessing = useCallback(
    async (scan: ScanResult) => {
      setBusy(`Reading text from ${scan.fileName}…`);
      try {
        await finishProcessing(scan.id, scan.fileName);
        await refresh(scan.id);
      } catch (e) {
        setErrors([friendlyError(e, "Reading took too long — try again.")]);
      } finally {
        setBusy(null);
      }
    },
    [finishProcessing, refresh],
  );

  async function upload(files: FileList | File[] | null) {
    const list = Array.from(files ?? []);
    if (!list.length) return;
    setErrors([]);
    setCreated(null);
    const problems: string[] = [];
    let firstId: number | undefined;
    // one request per file: keeps each request under the host's size limit and shows progress
    try {
      for (const [i, file] of list.entries()) {
        if (file.size > maxUpload) {
          problems.push(
            `${file.name}: ${fmtBytes(file.size)} is larger than this server accepts (${fmtBytes(maxUpload)}). Scan at a lower resolution or in greyscale.`,
          );
          continue;
        }
        setBusy(`Reading text from ${list.length > 1 ? `document ${i + 1} of ${list.length}: ` : ""}${file.name}…`);
        const form = new FormData();
        form.append("file", file);
        let res: Response;
        try {
          res = await fetch("/api/scans", { method: "POST", body: form, signal: AbortSignal.timeout(UPLOAD_TIMEOUT_MS) });
        } catch (e) {
          problems.push(
            `${file.name}: ${friendlyError(e, "the server took too long to answer — it may be waking up, please try again.")}`,
          );
          continue;
        }
        let body: UploadResult | { error: string } | null = null;
        try {
          body = await res.json();
        } catch {
          // hosts answer some failures with plain text (e.g. 413 Request Entity Too Large)
        }
        if (!body) {
          problems.push(
            res.status === 413
              ? `${file.name}: the file is too large for this server.`
              : `${file.name}: upload failed (HTTP ${res.status}).`,
          );
        } else if ("error" in body) {
          problems.push(`${file.name}: ${body.error}`);
        } else {
          problems.push(...body.errors.map((e) => `${e.fileName}: ${e.error}`));
          const scan = body.scans[0];
          if (scan) {
            firstId ??= scan.id;
            // a long document returns mid-OCR: keep it going until every page is read
            if (scan.status === "processing") {
              try {
                await finishProcessing(scan.id, file.name);
              } catch (e) {
                problems.push(`${file.name}: ${friendlyError(e, "reading is taking too long — click it in the queue to continue.")}`);
              }
            }
          }
        }
      }
      setErrors(problems);
      await refresh(firstId);
    } catch (e) {
      setErrors([...problems, (e as Error).message]);
    } finally {
      setBusy(null);
      if (fileRef.current) fileRef.current.value = "";
      if (cameraRef.current) cameraRef.current.value = "";
    }
  }

  const selected = pending?.find((s) => s.id === selectedId) ?? null;

  return (
    <div className="flex flex-col gap-4 xl:flex-row">
      {/* ------------------------------------------------------------------ left: intake + queue */}
      <aside className="grid w-full shrink-0 content-start gap-4 md:grid-cols-2 xl:w-80 xl:grid-cols-1">
        <div
          className={`card border-2 border-dashed p-4 text-center transition ${
            dragOver ? "border-brand-500 bg-brand-50" : "border-slate-300"
          }`}
          onDragOver={(e) => {
            e.preventDefault();
            setDragOver(true);
          }}
          onDragLeave={() => setDragOver(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDragOver(false);
            upload(e.dataTransfer.files);
          }}
        >
          <div className="text-sm font-medium text-slate-800">Drop scanned requisitions here</div>
          <div className="mt-0.5 text-xs text-slate-500">PDF, JPG, PNG, TIFF · up to {fmtBytes(maxUpload)} each · several at once</div>
          <div className="mt-3 flex justify-center gap-2">
            <button className="btn-primary" disabled={!!busy} onClick={() => fileRef.current?.click()}>
              Choose files
            </button>
            <button className="btn-secondary" disabled={!!busy} onClick={() => cameraRef.current?.click()} title="Photograph the paper with a phone or tablet camera">
              Camera
            </button>
          </div>
          <input
            ref={fileRef}
            type="file"
            multiple
            hidden
            accept="application/pdf,image/jpeg,image/png,image/tiff,image/webp,image/bmp"
            onChange={(e) => upload(e.target.files)}
          />
          <input ref={cameraRef} type="file" hidden accept="image/*" capture="environment" onChange={(e) => upload(e.target.files)} />
        </div>

        <div className="card space-y-2 p-4 text-sm">
          <div className="flex items-center justify-between">
            <span className="font-medium text-slate-800">Scanner folder</span>
            <span className={`text-xs font-medium ${inbox?.waiting ? "text-amber-700" : "text-slate-400"}`}>
              {inbox ? `${inbox.waiting} waiting` : "…"}
            </span>
          </div>
          <p className="break-all text-xs text-slate-500">
            Set the scanner&apos;s “scan to folder” destination to <code className="rounded bg-slate-100 px-1 font-sans">{inbox?.path ?? "data/inbox"}</code>
          </p>
          <div className="flex items-center justify-between gap-2">
            <label className="flex cursor-pointer items-center gap-1.5 text-xs text-slate-600">
              <input type="checkbox" checked={autoImport} onChange={(e) => setAutoImport(e.target.checked)} />
              Import automatically
            </label>
            <button className="btn-secondary py-1 text-xs" disabled={!!busy || !inbox?.waiting} onClick={importInbox}>
              Import now
            </button>
          </div>
        </div>

        <div className="card overflow-hidden md:col-span-2 xl:col-span-1">
          <div className="flex items-center justify-between border-b border-slate-200 px-4 py-2.5">
            <span className="text-sm font-semibold text-slate-800">Awaiting review</span>
            <span className="rounded-full bg-slate-100 px-2 text-xs font-medium tabular-nums text-slate-600">{pending?.length ?? 0}</span>
          </div>
          <ul className="max-h-[40vh] divide-y xl:max-h-[50vh] divide-slate-100 overflow-y-auto">
            {pending?.map((s) => (
              <li key={s.id}>
                <button
                  onClick={() => {
                    if (s.status === "processing") {
                      resumeProcessing(s);
                      return;
                    }
                    setSelectedId(s.id);
                    setCreated(null);
                  }}
                  className={`w-full px-4 py-2.5 text-left transition ${s.id === selectedId ? "bg-brand-50" : "hover:bg-slate-50"}`}
                >
                  <div className="truncate text-sm font-medium text-slate-800">{s.fields.subject.value || s.fileName}</div>
                  <div className="mt-0.5 flex items-center gap-2 text-xs text-slate-500">
                    <span className="truncate">{s.fileName}</span>
                    {s.status === "processing" ? (
                      <span className="ml-auto shrink-0 font-medium tabular-nums text-brand-600">
                        reading {s.progress?.done ?? 0}/{s.progress?.total ?? "?"}
                      </span>
                    ) : (
                      <span className={`ml-auto shrink-0 tabular-nums ${s.ocrConfidence < LOW_CONFIDENCE ? "text-amber-700" : ""}`}>
                        {s.ocrConfidence}%
                      </span>
                    )}
                  </div>
                  <div className="text-[11px] text-slate-400">
                    {s.source === "inbox" ? "Scanner" : "Upload"} · {fmtDateTime(s.scannedAt)}
                    {s.duplicateOf && <span className="ml-1 font-medium text-red-600">· duplicate</span>}
                  </div>
                </button>
              </li>
            ))}
            {pending?.length === 0 && <li className="px-4 py-6 text-center text-sm text-slate-400">Nothing waiting. Upload or scan a requisition.</li>}
          </ul>
        </div>
      </aside>

      {/* ------------------------------------------------------------------ right: review */}
      <section className="min-w-0 flex-1 space-y-3">
        {busy && (
          <div className="card flex items-center gap-3 border-brand-100 bg-brand-50 p-3 text-sm text-brand-700">
            <Spinner /> {busy}
          </div>
        )}
        {errors.length > 0 && (
          <div className="card border-red-200 bg-red-50 p-3 text-sm text-red-700">
            {errors.map((e) => (
              <div key={e}>{e}</div>
            ))}
          </div>
        )}
        {created && (
          <div className="card flex flex-wrap items-center gap-3 border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-800">
            <span>
              Ticket <b className="tabular-nums">{created.ticketNo}</b> created and added to the ticket list.
            </span>
            <Link className="font-medium underline" href={`/tickets/${created.id}`}>
              Open ticket
            </Link>
            <Link className="font-medium underline" href="/tickets">
              View all tickets
            </Link>
          </div>
        )}
        {selected && selected.status === "processing" ? (
          <div className="card grid h-80 place-items-center p-6 text-center text-sm text-slate-500">
            <div>
              <div className="text-base font-medium text-slate-700">Still reading this document</div>
              {selected.progress ? `${selected.progress.done} of ${selected.progress.total} pages done. ` : ""}
              <button className="font-medium text-brand-600 underline" disabled={!!busy} onClick={() => resumeProcessing(selected)}>
                Continue reading
              </button>
            </div>
          </div>
        ) : selected ? (
          <ReviewPanel
            key={selected.id}
            scan={selected}
            operator={operator}
            onOperator={setOperator}
            onDone={async (ticket) => {
              setCreated(ticket);
              await refresh();
            }}
            onError={(m) => setErrors([m])}
          />
        ) : (
          !busy && (
            <div className="card grid h-80 place-items-center p-6 text-center text-sm text-slate-500">
              <div>
                <div className="text-base font-medium text-slate-700">No scan selected</div>
                Upload a scanned requisition, or pick one from the review queue.
              </div>
            </div>
          )
        )}
      </section>
    </div>
  );
}

// ==================================================================== review form

function ReviewPanel({
  scan,
  operator,
  onOperator,
  onDone,
  onError,
}: {
  scan: ScanResult;
  operator: string;
  onOperator: (v: string) => void;
  onDone: (t: Ticket | null) => void;
  onError: (m: string) => void;
}) {
  const [values, setValues] = useState(
    () => Object.fromEntries(FIELD_DEFS.map((f) => [f.key, scan.fields[f.key]?.value ?? ""])) as Record<FieldKey, string>,
  );
  const [extras, setExtras] = useState<ExtraParam[]>(scan.extras);
  const [tags, setTags] = useState("");
  const [notes, setNotes] = useState("");
  const [status, setStatus] = useState("New");
  const [assignedTo, setAssignedTo] = useState("");
  const [flag, setFlag] = useState(false);
  const [active, setActive] = useState<FieldKey | null>(null);
  const [tab, setTab] = useState<"doc" | "text">("doc");
  const [saving, setSaving] = useState(false);

  const set = (k: FieldKey, v: string) => setValues((cur) => ({ ...cur, [k]: v }));
  const missing = REQUIRED.filter((k) => !values[k].trim());
  const doubtful = FIELD_DEFS.filter((f) => {
    const o = scan.fields[f.key];
    return o?.source === "ocr" && o.value === values[f.key] && (o.confidence ?? 100) < LOW_CONFIDENCE;
  });
  const dateOptions = [...new Map(scan.allDates.map((d) => [d.iso, d])).values()].slice(0, 6);

  async function create() {
    setSaving(true);
    try {
      const ticket = await api<Ticket>("/api/tickets", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          scanId: scan.id,
          fields: values,
          extras,
          tags: tags.split(",").map((t) => t.trim()).filter(Boolean),
          notes,
          status,
          assignedTo,
          createdBy: operator,
          flagForReview: flag,
        }),
      });
      onDone(ticket);
    } catch (e) {
      onError((e as Error).message);
      setSaving(false);
    }
  }

  async function discard() {
    if (!confirm(`Discard “${scan.fileName}”? It will be removed from the review queue.`)) return;
    try {
      await api(`/api/scans/${scan.id}`, { method: "DELETE" });
      onDone(null);
    } catch (e) {
      onError((e as Error).message);
    }
  }

  return (
    <div
      className="grid gap-3 lg:grid-cols-[minmax(0,1fr)_minmax(340px,440px)]"
      onKeyDown={(e) => {
        if (e.key === "Enter" && (e.ctrlKey || e.metaKey) && !saving) create();
      }}
    >
      {/* document */}
      <div className="card flex h-[70vh] min-h-[420px] flex-col overflow-hidden lg:sticky lg:top-[4.5rem] lg:h-[calc(100vh-7rem)] lg:min-h-[520px]">
        <div className="flex items-center gap-1 border-b border-slate-200 px-2 pt-2">
          {(
            [
              ["doc", "Scanned document"],
              ["text", "Extracted text"],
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
          <span className="ml-auto hidden truncate px-2 text-xs text-slate-400 sm:block" title={scan.ocrEngine}>
            {scan.fileName} · {fmtBytes(scan.fileSize)} · {(scan.processingMs / 1000).toFixed(1)}s
          </span>
        </div>
        {tab === "doc" ? (
          <DocumentViewer
            pages={scan.pages}
            fileUrl={scan.fileUrl}
            highlight={active ? scan.fields[active]?.bbox : null}
            lowWords={scan.lowConfidenceWords}
          />
        ) : (
          <pre className="flex-1 overflow-auto whitespace-pre-wrap p-4 text-xs leading-relaxed text-slate-700">
            {scan.ocrText || "No text found."}
          </pre>
        )}
      </div>

      {/* fields */}
      <div className="space-y-3">
        {scan.duplicateOf && (
          <div className="card border-red-200 bg-red-50 p-3 text-sm text-red-700">
            This exact file was already filed as{" "}
            <Link className="font-semibold underline" href={`/tickets/${scan.duplicateOf.id}`}>
              {scan.duplicateOf.ticketNo}
            </Link>
            . Discard it unless it is a genuine re-submission.
          </div>
        )}

        <div className="card p-4">
          <div className="mb-3 flex items-start justify-between gap-2">
            <div>
              <h2 className="text-base font-semibold text-slate-900">Verify extracted details</h2>
              <p className="text-xs text-slate-500">
                Click a field to see where it was read on the page. Amber fields need a check.
              </p>
            </div>
            <ConfidencePill confidence={scan.ocrConfidence} source="ocr" />
          </div>

          {/* the two dates */}
          <div className="mb-4 grid grid-cols-1 gap-3 rounded-md border min-[440px]:grid-cols-2 border-slate-200 bg-slate-50 p-3">
            <div>
              <div className="flex items-center justify-between">
                <label className="label" htmlFor="f-documentDate">
                  Document date <span className="font-normal text-slate-400">(on paper)</span>
                </label>
                <ConfidencePill
                  confidence={scan.fields.documentDate.confidence}
                  source={values.documentDate !== scan.fields.documentDate.value ? "manual" : scan.fields.documentDate.source}
                />
              </div>
              <input
                id="f-documentDate"
                type="date"
                className={`field ${fieldTone(scan, "documentDate", values.documentDate)}`}
                value={values.documentDate}
                onFocus={() => setActive("documentDate")}
                onChange={(e) => set("documentDate", e.target.value)}
              />
              {dateOptions.length > 1 && (
                <div className="mt-1.5 flex flex-wrap gap-1">
                  {dateOptions.map((d) => (
                    <button
                      key={d.iso}
                      type="button"
                      title={`Found on the page as “${d.text}”`}
                      onClick={() => set("documentDate", d.iso)}
                      className={`rounded border px-1.5 text-[11px] ${
                        values.documentDate === d.iso ? "border-brand-500 bg-brand-50 text-brand-700" : "border-slate-200 bg-white text-slate-600 hover:bg-slate-50"
                      }`}
                    >
                      {fmtDocDate(d.iso)}
                    </button>
                  ))}
                </div>
              )}
            </div>
            <div>
              <div className="label">Scanned date</div>
              <div className="field bg-slate-100 text-slate-700">{fmtDateTime(scan.scannedAt)}</div>
              <div className="mt-1 text-[11px] text-slate-500">
                Recorded automatically · {scan.source === "inbox" ? "scanner folder" : "upload"}
              </div>
            </div>
          </div>

          <div className="space-y-3">
            {FIELD_DEFS.filter((f) => f.key !== "documentDate").map((f) => {
              const ocr = scan.fields[f.key];
              const edited = values[f.key] !== (ocr?.value ?? "");
              const multiline = f.key === "description" || f.key === "addressedTo" || f.key === "subject";
              const common = {
                id: `f-${f.key}`,
                className: `field ${fieldTone(scan, f.key, values[f.key])}`,
                value: values[f.key],
                onFocus: () => setActive(f.key),
              };
              return (
                <div key={f.key}>
                  <div className="flex items-center justify-between">
                    <label className="label" htmlFor={common.id}>
                      {f.label}
                      {REQUIRED.includes(f.key) && <span className="text-red-500"> *</span>}
                    </label>
                    <ConfidencePill confidence={ocr?.confidence ?? null} source={edited ? "manual" : ocr?.source} />
                  </div>
                  {f.key === "priority" ? (
                    <select {...common} onChange={(e) => set(f.key, e.target.value)}>
                      {PRIORITIES.map((p) => (
                        <option key={p}>{p}</option>
                      ))}
                    </select>
                  ) : multiline ? (
                    <textarea
                      {...common}
                      rows={f.key === "description" ? 5 : 2}
                      onChange={(e) => set(f.key, e.target.value)}
                    />
                  ) : (
                    <input {...common} onChange={(e) => set(f.key, e.target.value)} />
                  )}
                  {edited && ocr?.value && (
                    <button type="button" className="mt-0.5 text-[11px] text-slate-500 hover:text-brand-600" onClick={() => set(f.key, ocr.value)}>
                      OCR read: “{ocr.value.slice(0, 60)}” · restore
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        </div>

        <ExtrasEditor extras={extras} onChange={setExtras} />

        <div className="card space-y-3 p-4">
          <h3 className="text-sm font-semibold text-slate-800">Ticket</h3>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className="label" htmlFor="t-status">
                Status
              </label>
              <select id="t-status" className="field" value={status} onChange={(e) => setStatus(e.target.value)}>
                {STATUSES.map((s) => (
                  <option key={s}>{s}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="label" htmlFor="t-assigned">
                Assign to
              </label>
              <input id="t-assigned" className="field" value={assignedTo} onChange={(e) => setAssignedTo(e.target.value)} placeholder="Section / officer" />
            </div>
          </div>
          <div>
            <label className="label" htmlFor="t-tags">
              Tags <span className="font-normal text-slate-400">(comma separated)</span>
            </label>
            <input id="t-tags" className="field" value={tags} onChange={(e) => setTags(e.target.value)} placeholder="stationery, vehicles, IT" />
          </div>
          <div>
            <label className="label" htmlFor="t-notes">
              Notes
            </label>
            <textarea id="t-notes" className="field" rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} />
          </div>
          <div>
            <label className="label" htmlFor="t-operator">
              Scanned / verified by
            </label>
            <input id="t-operator" className="field" value={operator} onChange={(e) => onOperator(e.target.value)} placeholder="Your name" />
          </div>
          <label className="flex cursor-pointer items-center gap-2 text-sm text-slate-700">
            <input type="checkbox" checked={flag} onChange={(e) => setFlag(e.target.checked)} />
            Flag for supervisor review
          </label>

          {(missing.length > 0 || doubtful.length > 0) && (
            <div className="rounded-md bg-amber-50 p-2.5 text-xs text-amber-800">
              {missing.length > 0 && (
                <div>
                  Missing: {missing.map((k) => FIELD_DEFS.find((f) => f.key === k)!.label).join(", ")}. The ticket will be
                  flagged for review.
                </div>
              )}
              {doubtful.length > 0 && <div>Low OCR confidence, please confirm: {doubtful.map((f) => f.label).join(", ")}.</div>}
            </div>
          )}

          <div className="flex items-center gap-2 pt-1">
            <button className="btn-primary flex-1 py-2" disabled={saving} onClick={create}>
              {saving ? <Spinner /> : null} Create ticket
            </button>
            <button className="btn-danger py-2" disabled={saving} onClick={discard}>
              Discard
            </button>
          </div>
          <p className="text-center text-[11px] text-slate-400">Ctrl + Enter creates the ticket</p>
        </div>
      </div>
    </div>
  );
}

function fieldTone(scan: ScanResult, key: FieldKey, value: string) {
  const ocr = scan.fields[key];
  if (!value.trim() && REQUIRED.includes(key)) return "border-red-300 bg-red-50/40";
  if (ocr?.source === "ocr" && ocr.value === value && (ocr.confidence ?? 100) < LOW_CONFIDENCE)
    return "border-amber-400 bg-amber-50/60";
  return "";
}

export function ExtrasEditor({ extras, onChange }: { extras: ExtraParam[]; onChange: (e: ExtraParam[]) => void }) {
  const update = (i: number, patch: Partial<ExtraParam>) =>
    onChange(extras.map((e, j) => (j === i ? { ...e, ...patch, confidence: null } : e)));
  return (
    <div className="card p-4">
      <div className="mb-2 flex items-center justify-between">
        <div>
          <h3 className="text-sm font-semibold text-slate-800">Additional parameters</h3>
          <p className="text-xs text-slate-500">Other labelled details on the paper. All are searchable.</p>
        </div>
        <button className="btn-ghost py-1 text-xs" onClick={() => onChange([...extras, { label: "", value: "", confidence: null }])}>
          + Add
        </button>
      </div>
      {extras.length === 0 && <div className="text-xs text-slate-400">None found.</div>}
      <div className="space-y-1.5">
        {extras.map((e, i) => (
          <div key={i} className="flex items-center gap-1.5">
            <input className="field w-2/5" value={e.label} placeholder="Label" onChange={(ev) => update(i, { label: ev.target.value })} aria-label="Parameter label" />
            <input
              className={`field flex-1 ${e.confidence != null && e.confidence < LOW_CONFIDENCE ? "border-amber-400 bg-amber-50/60" : ""}`}
              value={e.value}
              placeholder="Value"
              onChange={(ev) => update(i, { value: ev.target.value })}
              aria-label="Parameter value"
            />
            <button className="btn-ghost px-2 text-slate-400" onClick={() => onChange(extras.filter((_, j) => j !== i))} aria-label="Remove parameter">
              ×
            </button>
          </div>
        ))}
      </div>
    </div>
  );
}
