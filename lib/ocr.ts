import "server-only";
import fs from "node:fs";
import path from "node:path";
import sharp, { type Sharp } from "sharp";
import { createWorker, type Worker } from "tesseract.js";
import { MAX_PDF_PAGES, OCR_CACHE_DIR, OCR_LANGS, TESSDATA_SEED_DIR } from "./config";
import type { BBox, OcrWord } from "./types";

export type OcrLine = { page: number; text: string; words: OcrWord[] };

/**
 * One rendered page, ready to store. `lines` is filled immediately for digital-PDF
 * pages (read from the text layer — no Tesseract needed); `ocrImage` is the cleaned-up
 * PNG Tesseract reads for scans and photos. Keeping the two separate lets the slow
 * recognize step run later, a few pages per request on time-limited hosts.
 */
export type PreparedPage = {
  page: number;
  width: number;
  height: number;
  method: "text-layer" | "tesseract";
  confidence: number;
  lines: OcrLine[];
  /** JPEG the operator sees; word boxes are in this image's pixel space. */
  displayImage: Buffer;
  ocrImage: Buffer | null;
};

// ---------------------------------------------------------------- Tesseract worker

declare global {
  var __ocrWorker: Promise<Worker> | undefined;
}

/** Copy the traineddata bundled in the repo into the cache dir, so a cold instance does not hit the CDN. */
function seedTessdata() {
  fs.mkdirSync(OCR_CACHE_DIR, { recursive: true });
  for (const lang of OCR_LANGS.split("+")) {
    const src = path.join(TESSDATA_SEED_DIR, `${lang}.traineddata`);
    const dst = path.join(OCR_CACHE_DIR, `${lang}.traineddata`);
    try {
      if (fs.existsSync(src) && !fs.existsSync(dst)) fs.copyFileSync(src, dst);
    } catch {}
  }
}

function getWorker(): Promise<Worker> {
  if (!globalThis.__ocrWorker) {
    globalThis.__ocrWorker = (async () => {
      seedTessdata();
      const worker = await createWorker(OCR_LANGS, 1 /* LSTM engine */, { cachePath: OCR_CACHE_DIR });
      await worker.setParameters({ preserve_interword_spaces: "1" });
      return worker;
    })().catch((e) => {
      globalThis.__ocrWorker = undefined;
      throw e;
    });
  }
  return globalThis.__ocrWorker;
}

type TBlock = {
  paragraphs: { lines: { words: { text: string; confidence: number; bbox: Omit<BBox, "page"> }[] }[] }[];
};

/** OCR one prepared page image (the greyscale PNG produced by prepareDocument). */
export async function ocrPageImage(image: Buffer, page: number): Promise<{ lines: OcrLine[]; confidence: number }> {
  const worker = await getWorker();
  const { data } = await worker.recognize(image, {}, { text: true, blocks: true });
  const lines: OcrLine[] = [];
  for (const block of (data.blocks ?? []) as TBlock[]) {
    for (const para of block.paragraphs) {
      for (const line of para.lines) {
        const words = trimNoise(
          line.words
            .filter((w) => w.text.trim())
            .map((w) => ({ text: w.text.trim(), confidence: Math.round(w.confidence), bbox: { page, ...w.bbox } })),
        );
        if (words.length) lines.push({ page, text: words.map((w) => w.text).join(" "), words });
      }
    }
  }
  return { lines, confidence: Math.round(data.confidence ?? 0) };
}

/** Drop specks Tesseract reads as ")", "‘" or "." at the start/end of a line (paper dust, punch holes). */
function trimNoise(words: OcrWord[]) {
  const junk = (w: OcrWord) => /^[^\p{L}\p{N}]+$/u.test(w.text);
  let a = 0;
  let b = words.length;
  while (a < b && junk(words[a])) a++;
  while (b > a && junk(words[b - 1])) b--;
  return words.slice(a, b);
}

// ---------------------------------------------------------------- Images

/**
 * Produce the colour display image and a cleaned-up greyscale image of identical size for OCR.
 * Small phone photos / low-dpi scans are upscaled, since Tesseract wants ~300 dpi text. A 3px median
 * filter removes scanner speckle (sharpening amplified it: confidence fell from 93% to 50% in testing).
 */
async function prepareImage(input: Sharp) {
  const oriented = input.rotate(); // honour EXIF orientation from phone cameras
  const { data: base, info } = await oriented.clone().png().toBuffer({ resolveWithObject: true });
  let width = info.width;
  const longest = Math.max(info.width, info.height);
  const scale = longest < 1800 ? 1800 / longest : longest > 3500 ? 3500 / longest : 1;
  let pipeline = sharp(base);
  if (scale !== 1) {
    width = Math.round(info.width * scale);
    pipeline = pipeline.resize({ width, kernel: "lanczos3" });
  }
  const resized = await pipeline.flatten({ background: "#ffffff" }).png().toBuffer({ resolveWithObject: true });
  const display = await sharp(resized.data).jpeg({ quality: 82 }).toBuffer();
  const forOcr = await sharp(resized.data).greyscale().median(3).normalise().png().toBuffer();
  return { display, forOcr, width: resized.info.width, height: resized.info.height };
}

async function prepareImageDocument(buffer: Buffer): Promise<PreparedPage[]> {
  const meta = await sharp(buffer, { failOn: "none" }).metadata();
  const pageCount = Math.min(meta.pages ?? 1, MAX_PDF_PAGES); // multi-page TIFF from scanners
  const pages: PreparedPage[] = [];
  for (let i = 0; i < pageCount; i++) {
    const img = await prepareImage(sharp(buffer, { failOn: "none", page: i }));
    pages.push({ page: i + 1, width: img.width, height: img.height, method: "tesseract", confidence: 0, lines: [], displayImage: img.display, ocrImage: img.forOcr });
  }
  return pages;
}

// ---------------------------------------------------------------- PDFs

type PdfTextItem = { str: string; transform: number[]; width: number; height: number; hasEOL?: boolean };

/** Group a digital PDF's text items into lines with word boxes (in rendered-image pixels). */
function textLayerLines(items: PdfTextItem[], page: number, scale: number, pageHeightPt: number): OcrLine[] {
  const words: (OcrWord & { cy: number })[] = [];
  for (const it of items) {
    if (!it.str.trim()) continue;
    const [, , , , x, y] = it.transform;
    const h = (it.height || Math.abs(it.transform[3]) || 10) * scale;
    const x0 = x * scale;
    const y1 = (pageHeightPt - y) * scale;
    const charW = (it.width * scale) / Math.max(it.str.length, 1);
    // split the run into words so field boxes are tight
    let offset = 0;
    for (const part of it.str.split(/(\s+)/)) {
      if (part.trim()) {
        const wx0 = x0 + offset * charW;
        words.push({
          text: part,
          confidence: 100,
          bbox: { page, x0: Math.round(wx0), y0: Math.round(y1 - h), x1: Math.round(wx0 + part.length * charW), y1: Math.round(y1) },
          cy: y1 - h / 2,
        });
      }
      offset += part.length;
    }
  }
  words.sort((a, b) => a.cy - b.cy || a.bbox.x0 - b.bbox.x0);
  const lines: OcrLine[] = [];
  let current: typeof words = [];
  for (const w of words) {
    const prev = current[current.length - 1];
    if (prev && Math.abs(w.cy - prev.cy) > (prev.bbox.y1 - prev.bbox.y0) * 0.5) {
      lines.push(toLine(current, page));
      current = [];
    }
    current.push(w);
  }
  if (current.length) lines.push(toLine(current, page));
  return lines;
}

function toLine(words: (OcrWord & { cy: number })[], page: number): OcrLine {
  const sorted: OcrWord[] = words
    .sort((a, b) => a.bbox.x0 - b.bbox.x0)
    .map((w) => ({ text: w.text, confidence: w.confidence, bbox: w.bbox }));
  return { page, text: sorted.map((w) => w.text).join(" "), words: sorted };
}

async function preparePdfDocument(buffer: Buffer): Promise<PreparedPage[]> {
  const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
  // pdf.js wants forward slashes and a trailing slash, also on Windows
  const pdfRoot = path.join(process.cwd(), "node_modules", "pdfjs-dist").replace(/\\/g, "/");
  const loading = pdfjs.getDocument({
    data: new Uint8Array(buffer),
    standardFontDataUrl: `${pdfRoot}/standard_fonts/`,
    cMapUrl: `${pdfRoot}/cmaps/`,
    cMapPacked: true,
    verbosity: 0,
  });
  const doc = await loading.promise;
  const pages: PreparedPage[] = [];
  try {
    for (let n = 1; n <= Math.min(doc.numPages, MAX_PDF_PAGES); n++) {
      const page = await doc.getPage(n);
      const base = page.getViewport({ scale: 1 });
      const text = await page.getTextContent();
      const items = text.items.filter((i) => "str" in i) as unknown as PdfTextItem[];
      const hasTextLayer = items.map((i) => i.str).join("").replace(/\s/g, "").length > 40;

      // Digital PDFs only need a preview render; scanned PDFs are rendered at ~216 dpi for OCR.
      const scale = Math.min(hasTextLayer ? 2 : 3, 3500 / Math.max(base.width, base.height));
      const viewport = page.getViewport({ scale });
      const factory = (doc as unknown as { canvasFactory: { create(w: number, h: number): { canvas: unknown } } })
        .canvasFactory;
      const { canvas } = factory.create(Math.ceil(viewport.width), Math.ceil(viewport.height));
      await page.render({ canvas: canvas as HTMLCanvasElement, viewport }).promise;
      const png = await (canvas as unknown as { encode(f: "png"): Promise<Buffer> }).encode("png");
      const flat = await sharp(png).flatten({ background: "#ffffff" });
      const display = await flat.clone().jpeg({ quality: 82 }).toBuffer();
      const width = Math.ceil(viewport.width);
      const height = Math.ceil(viewport.height);

      if (hasTextLayer) {
        // read from the text layer now: exact, instant, no Tesseract call
        pages.push({ page: n, width, height, method: "text-layer", confidence: 100, displayImage: display, ocrImage: null, lines: textLayerLines(items, n, scale, base.height) });
      } else {
        // scanned page: same clean-up as photos/scans (box coordinates follow the prepared image)
        const img = await prepareImage(sharp(png));
        pages.push({ page: n, width: img.width, height: img.height, method: "tesseract", confidence: 0, displayImage: img.display, ocrImage: img.forOcr, lines: [] });
      }
      page.cleanup();
    }
  } finally {
    await loading.destroy();
  }
  return pages;
}

// ---------------------------------------------------------------- Entry point

/**
 * Split a document into pages: render the display image for each, read digital-PDF text
 * layers right away, and produce the prepared PNG for pages that still need Tesseract.
 * Runs in well under a second per page — no OCR here.
 */
export async function prepareDocument(buffer: Buffer, mimeType: string): Promise<PreparedPage[]> {
  return mimeType === "application/pdf" ? preparePdfDocument(buffer) : prepareImageDocument(buffer);
}
