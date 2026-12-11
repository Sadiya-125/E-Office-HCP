"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import type { BBox, OcrWord, ScanPage } from "@/lib/types";

type Props = {
  pages: ScanPage[];
  fileUrl?: string | null;
  /** Box of the field the operator is looking at; the viewer jumps to its page and scrolls to it. */
  highlight?: BBox | null;
  lowWords?: OcrWord[];
  /** Extra documents rendered below the scanned pages in the same scroll area (ticket attachments). */
  children?: ReactNode;
};

const pct = (v: number, of: number) => `${(v / of) * 100}%`;

export function DocumentViewer({ pages, fileUrl, highlight, lowWords = [], children }: Props) {
  const [pageNo, setPageNo] = useState(1);
  const [zoom, setZoom] = useState(1);
  const [showLow, setShowLow] = useState(true);
  const boxRef = useRef<HTMLDivElement>(null);
  const current = pages.find((p) => p.page === pageNo) ?? pages[0];
  const [prevHighlight, setPrevHighlight] = useState(highlight);

  // follow the highlighted field to its page (adjusting state during render, not in an effect)
  if (highlight !== prevHighlight) {
    setPrevHighlight(highlight);
    if (highlight && highlight.page !== pageNo) setPageNo(highlight.page);
  }

  useEffect(() => {
    boxRef.current?.scrollIntoView({ behavior: "smooth", block: "center" });
  }, [highlight, pageNo]);

  if (!current) {
    return <div className="grid h-full place-items-center text-sm text-slate-400">No page images</div>;
  }
  const words = showLow ? lowWords.filter((w) => w.bbox.page === current.page) : [];

  return (
    <div className="flex h-full flex-col">
      <div className="flex flex-wrap items-center gap-2 border-b border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-600">
        {pages.length > 1 && (
          <div className="flex items-center gap-1">
            <button className="btn-ghost px-2 py-0.5" disabled={pageNo <= 1} onClick={() => setPageNo(pageNo - 1)}>
              ‹
            </button>
            <span className="tabular-nums">
              Page {current.page} / {pages.length}
            </span>
            <button
              className="btn-ghost px-2 py-0.5"
              disabled={pageNo >= pages.length}
              onClick={() => setPageNo(pageNo + 1)}
            >
              ›
            </button>
          </div>
        )}
        <div className="flex items-center gap-1">
          <button className="btn-ghost px-2 py-0.5" onClick={() => setZoom((z) => Math.max(0.5, z - 0.25))} aria-label="Zoom out">
            −
          </button>
          <span className="w-10 text-center tabular-nums">{Math.round(zoom * 100)}%</span>
          <button className="btn-ghost px-2 py-0.5" onClick={() => setZoom((z) => Math.min(3, z + 0.25))} aria-label="Zoom in">
            +
          </button>
        </div>
        {lowWords.length > 0 && (
          <label className="flex cursor-pointer items-center gap-1.5">
            <input type="checkbox" checked={showLow} onChange={(e) => setShowLow(e.target.checked)} />
            <span className="inline-block size-2.5 rounded-sm border border-amber-500 bg-amber-200/60" />
            Show doubtful words
          </label>
        )}
        <span className="text-slate-400">
          {current.method === "text-layer" ? "Digital PDF text" : `OCR ${current.confidence}%`}
        </span>
        {fileUrl && (
          <a className="ml-auto font-medium text-brand-600 hover:underline" href={fileUrl} target="_blank" rel="noreferrer">
            Open original ↗
          </a>
        )}
      </div>
      <div className="flex-1 overflow-auto bg-slate-200/70 p-3">
        <div className="relative mx-auto shadow-md" style={{ width: `${zoom * 100}%` }}>
          {/* eslint-disable-next-line @next/next/no-img-element -- authenticated API image, sized by its container */}
          <img src={current.imageUrl} alt={`Scanned page ${current.page}`} className="block w-full select-none bg-white" draggable={false} />
          {words.map((w, i) => (
            <div
              key={i}
              title={`“${w.text}” – ${w.confidence}% confidence`}
              className="absolute rounded-[2px] border border-amber-500 bg-amber-200/40"
              style={{
                left: pct(w.bbox.x0, current.width),
                top: pct(w.bbox.y0, current.height),
                width: pct(w.bbox.x1 - w.bbox.x0, current.width),
                height: pct(w.bbox.y1 - w.bbox.y0, current.height),
              }}
            />
          ))}
          {highlight && highlight.page === current.page && (
            <div
              ref={boxRef}
              className="pointer-events-none absolute rounded-sm border-2 border-brand-500 bg-brand-500/10 ring-4 ring-brand-500/20"
              style={{
                left: `calc(${pct(highlight.x0, current.width)} - 4px)`,
                top: `calc(${pct(highlight.y0, current.height)} - 4px)`,
                width: `calc(${pct(highlight.x1 - highlight.x0, current.width)} + 8px)`,
                height: `calc(${pct(highlight.y1 - highlight.y0, current.height)} + 8px)`,
              }}
            />
          )}
        </div>
        {children != null && (
          <div className="mx-auto mt-4 space-y-4" style={{ width: `${zoom * 100}%` }}>
            {children}
          </div>
        )}
      </div>
    </div>
  );
}
