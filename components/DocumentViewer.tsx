"use client";

import { useEffect, useRef, useState } from "react";
import type { BBox, OcrWord, ScanPage } from "@/lib/types";

type Props = {
  pages: ScanPage[];
  fileUrl?: string | null;
  /** Box of the field the operator is looking at; the viewer jumps to its page and scrolls to it. */
  highlight?: BBox | null;
  lowWords?: OcrWord[];
};

const pct = (v: number, of: number) => `${(v / of) * 100}%`;

/**
 * Every page stacked in one continuous scroll — the original document followed by
 * each attached document, labelled with its source file. Zoom applies to all pages.
 */
export function DocumentViewer({ pages, fileUrl, highlight, lowWords = [] }: Props) {
  const [zoom, setZoom] = useState(1);
  const [showLow, setShowLow] = useState(true);
  const boxRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    boxRef.current?.scrollIntoView({ behavior: "smooth", block: "center" });
  }, [highlight]);

  if (!pages.length) {
    return <div className="grid h-full place-items-center text-sm text-slate-400">No page images</div>;
  }

  return (
    <div className="flex h-full flex-col">
      <div className="flex flex-wrap items-center gap-2 border-b border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-600">
        <span className="tabular-nums">
          {pages.length} page{pages.length === 1 ? "" : "s"}
        </span>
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
        {fileUrl && (
          <a className="ml-auto font-medium text-brand-600 hover:underline" href={fileUrl} target="_blank" rel="noreferrer">
            Open original ↗
          </a>
        )}
      </div>
      <div className="flex-1 overflow-auto bg-slate-200/70 p-3">
        <div className="mx-auto space-y-5" style={{ width: `${zoom * 100}%` }}>
          {pages.map((p) => {
            const words = showLow ? lowWords.filter((w) => w.bbox.page === p.page) : [];
            return (
              <section key={p.page}>
                <div className="mb-1 flex items-center gap-2 text-xs text-slate-500">
                  <span className="font-medium tabular-nums text-slate-600">Page {p.page}</span>
                  {p.source && <span className="truncate rounded bg-white/90 px-1.5 py-0.5 shadow-xs">{p.source}</span>}
                  <span className="ml-auto shrink-0">{p.method === "text-layer" ? "Digital PDF text" : `OCR ${p.confidence}%`}</span>
                </div>
                <div className="relative shadow-md">
                  {/* eslint-disable-next-line @next/next/no-img-element -- authenticated API image, sized by its container */}
                  <img src={p.imageUrl} alt={`Document page ${p.page}`} className="block w-full select-none bg-white" draggable={false} />
                  {words.map((w, i) => (
                    <div
                      key={i}
                      title={`“${w.text}” – ${w.confidence}% confidence`}
                      className="absolute rounded-[2px] border border-amber-500 bg-amber-200/40"
                      style={{
                        left: pct(w.bbox.x0, p.width),
                        top: pct(w.bbox.y0, p.height),
                        width: pct(w.bbox.x1 - w.bbox.x0, p.width),
                        height: pct(w.bbox.y1 - w.bbox.y0, p.height),
                      }}
                    />
                  ))}
                  {highlight && highlight.page === p.page && (
                    <div
                      ref={boxRef}
                      className="pointer-events-none absolute rounded-sm border-2 border-brand-500 bg-brand-500/10 ring-4 ring-brand-500/20"
                      style={{
                        left: `calc(${pct(highlight.x0, p.width)} - 4px)`,
                        top: `calc(${pct(highlight.y0, p.height)} - 4px)`,
                        width: `calc(${pct(highlight.x1 - highlight.x0, p.width)} + 8px)`,
                        height: `calc(${pct(highlight.y1 - highlight.y0, p.height)} + 8px)`,
                      }}
                    />
                  )}
                </div>
              </section>
            );
          })}
        </div>
      </div>
    </div>
  );
}
