import * as chrono from "chrono-node";
import type { OcrLine } from "./ocr";
import type { BBox, ExtractedField, ExtractedFields, ExtraParam, FieldKey } from "./types";
import { FIELD_DEFS } from "./types";

/**
 * Rule-based extraction for requisition letters / indent forms.
 * Each rule finds a labelled value ("Subject: ...", "Rc.No. ...", "To," + next lines) and carries
 * the OCR confidence and bounding box of the words it came from, so the reviewer can verify it.
 */

type Hit = { value: string; lines: { line: OcrLine; start: number; end: number }[] };

const SEP = "\\s*[:;\\-–.]+\\s*";

const LABELS: Partial<Record<FieldKey, string[]>> = {
  requisitionNo: [
    "requisition\\s*(?:no|number|#)\\.?",
    "req(?:n)?\\.?\\s*(?:no|#)\\.?",
    "indent\\s*(?:no|number)\\.?",
    "(?:letter|memo|order|file)\\s*(?:no|number)\\.?",
    "r\\.?\\s*c\\.?\\s*no\\.?",
    "l\\.?\\s*r\\.?\\s*no\\.?",
    "c\\.?\\s*no\\.?",
    "no\\.",
  ],
  subject: ["subject", "sub\\.?", "re"],
  requestedBy: [
    "requested\\s*by",
    "requisitioned\\s*by",
    "requisitioner",
    "indent(?:er|ing officer)",
    "applicant(?:'?s)?\\s*(?:name)?",
    "name\\s*of\\s*(?:the\\s*)?(?:officer|applicant|requester|requisitioner)",
    "from",
    "name",
  ],
  addressedTo: ["to", "addressed\\s*to"],
  department: [
    "department",
    "dept\\.?",
    "division",
    "section",
    "wing",
    "unit",
    "branch",
    "office",
    "police\\s*station",
  ],
  referenceNo: ["ref(?:erence)?s?\\.?", "read"],
  description: [
    "(?:requisition|item|material|request)\\s*details",
    "particulars",
    "details",
    "items?\\s*required",
    "description",
    "purpose",
  ],
};

/** Labels already captured as main fields; they are not repeated as extra parameters. */
const KNOWN_LABEL = new RegExp(
  "^(?:" +
    Object.values(LABELS).flat().join("|") +
    "|date[d]?|dt|priority|contact|phone|mobile|cell|e-?mail)$",
  "i",
);

const STOP_WORDS = /\s{2,}|\s+\b(?:dt|dated|date)\b\.?\s*[:\-]?/i;
const LABEL_LINE = /^[A-Za-z][A-Za-z .\/()&'-]{1,40}?\s*[:\-–]\s*\S/;
const LETTER_END = /^(?:yours\s+(?:faithfully|sincerely|truly)|thanking\s+you|signature)/i;
const SALUTATION = /^(?:respected\s+)?(?:sir|madam|sir\s*\/\s*madam)\s*[,.]?$/i;

/** A label must open the line and be followed by punctuation ("Subject:", "Sub.-", "Rc.No."). */
function matchLabel(line: OcrLine, labels: string[]) {
  for (const l of labels) {
    const re = new RegExp("^\\s*(" + l + ")" + SEP + "(.*)$", "i");
    const m = re.exec(line.text);
    if (!m) continue;
    const restStart = m[0].length - m[2].length;
    return { restStart, rest: m[2] };
  }
  return null;
}

/** Map a character span of a line back to its words for confidence + bbox. */
function wordsInSpan(line: OcrLine, start: number, end: number) {
  const out = [];
  let pos = 0;
  for (const w of line.words) {
    const wStart = pos;
    const wEnd = pos + w.text.length;
    if (wEnd > start && wStart < end) out.push(w);
    pos = wEnd + 1;
  }
  return out;
}

function toField(hit: Hit | null): ExtractedField {
  if (!hit || !hit.value.trim()) return { value: "", confidence: null, source: "missing", bbox: null };
  const words = hit.lines.flatMap(({ line, start, end }) => wordsInSpan(line, start, end));
  const confidence = words.length ? Math.round(words.reduce((s, w) => s + w.confidence, 0) / words.length) : null;
  const page = words[0]?.bbox.page ?? hit.lines[0].line.page;
  const same = words.filter((w) => w.bbox.page === page);
  const bbox: BBox | null = same.length
    ? {
        page,
        x0: Math.min(...same.map((w) => w.bbox.x0)),
        y0: Math.min(...same.map((w) => w.bbox.y0)),
        x1: Math.max(...same.map((w) => w.bbox.x1)),
        y1: Math.max(...same.map((w) => w.bbox.y1)),
      }
    : null;
  return { value: hit.value.trim(), confidence, source: "ocr", bbox };
}

const clean = (s: string) =>
  s.replace(/\s+/g, " ").replace(/,\s*,/g, ",").replace(/^[\s:;,.\-–]+|[\s,;:\-–]+$/g, "").trim();

function cutAtStop(rest: string) {
  const m = STOP_WORDS.exec(rest);
  return m ? rest.slice(0, m.index) : rest;
}

function isoFromChrono(r: chrono.ParsedResult) {
  const y = r.start.get("year");
  const m = r.start.get("month");
  const d = r.start.get("day");
  if (!y || !m || !d) return null;
  return `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}

/** Day-first (Indian / British) parsing: 03/10/2026 is 3 October. */
function parseDates(text: string) {
  return chrono.en.GB.parse(text, new Date(), { forwardDate: false }).filter(
    (r) => r.start.isCertain("day") && r.start.isCertain("month"),
  );
}

// ------------------------------------------------------------------ rules

function singleLineField(lines: OcrLine[], key: FieldKey, cut = true, maxLen = 120): Hit | null {
  for (const line of lines) {
    const m = matchLabel(line, LABELS[key]!);
    if (!m || !m.rest.trim()) continue;
    const raw = cut ? cutAtStop(m.rest) : m.rest;
    const value = clean(raw).slice(0, maxLen);
    if (!value || value.length < 2) continue;
    const start = m.restStart + m.rest.indexOf(value.split(" ")[0]);
    return { value, lines: [{ line, start, end: start + value.length }] };
  }
  return null;
}

function requisitionNo(lines: OcrLine[]): Hit | null {
  const hit = singleLineField(lines, "requisitionNo", true, 40);
  // a reference number must contain a digit; otherwise we probably matched prose
  if (hit && /\d/.test(hit.value)) {
    hit.value = hit.value.split(" ").slice(0, 3).join(" ").replace(/[.,]$/, "");
    return hit;
  }
  return null;
}

function multiLineField(lines: OcrLine[], key: FieldKey, maxExtraLines: number): Hit | null {
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const m = matchLabel(line, LABELS[key]!);
    if (!m) continue;
    const parts: Hit["lines"] = [];
    let value = clean(m.rest);
    if (value) parts.push({ line, start: m.restStart, end: line.text.length });
    for (let j = i + 1; j <= i + maxExtraLines && j < lines.length; j++) {
      const next = lines[j];
      if (LABEL_LINE.test(next.text) || SALUTATION.test(next.text) || LETTER_END.test(next.text)) break;
      if (next.page !== line.page) break;
      value = clean(`${value} ${next.text}`);
      parts.push({ line: next, start: 0, end: next.text.length });
      if (/[.]$/.test(next.text) && key === "subject") break;
    }
    if (value.length >= 3) return { value, lines: parts };
  }
  return null;
}

/** "To," on its own line followed by the addressee block, or "To: The SHO ...". */
function addressedTo(lines: OcrLine[]): Hit | null {
  for (let i = 0; i < Math.min(lines.length, 40); i++) {
    const t = lines[i].text.trim();
    const inline = /^to\s*[:,\-]\s*(.{3,})$/i.exec(t);
    if (inline) {
      const start = lines[i].text.indexOf(inline[1]);
      return { value: clean(inline[1]), lines: [{ line: lines[i], start, end: lines[i].text.length }] };
    }
    if (/^to\s*[,:.]?$/i.test(t)) {
      const block: Hit["lines"] = [];
      for (let j = i + 1; j < Math.min(i + 4, lines.length); j++) {
        const l = lines[j];
        if (LABEL_LINE.test(l.text) || SALUTATION.test(l.text) || /^(sub|subject|ref|from)\b/i.test(l.text)) break;
        block.push({ line: l, start: 0, end: l.text.length });
      }
      if (block.length) return { value: clean(block.map((b) => b.line.text).join(", ")), lines: block };
    }
  }
  return null;
}

/** "From: ..." / "Requested by: ..." or the signature block after "Yours faithfully". */
function requestedBy(lines: OcrLine[]): Hit | null {
  for (let i = 0; i < Math.min(lines.length, 40); i++) {
    if (/^from\s*[,:.]?$/i.test(lines[i].text.trim())) {
      const block: Hit["lines"] = [];
      for (let j = i + 1; j < Math.min(i + 3, lines.length); j++) {
        const l = lines[j];
        if (LABEL_LINE.test(l.text) || /^to\b/i.test(l.text)) break;
        block.push({ line: l, start: 0, end: l.text.length });
      }
      if (block.length) return { value: clean(block.map((b) => b.line.text).join(", ")), lines: block };
    }
  }
  const labelled = singleLineField(lines, "requestedBy", false, 120);
  if (labelled) return labelled;
  const end = lines.findIndex((l) => LETTER_END.test(l.text.trim()));
  if (end >= 0) {
    const block: Hit["lines"] = [];
    for (let j = end + 1; j < Math.min(end + 4, lines.length); j++) {
      const l = lines[j];
      if (/^(copy|encl|enclosure|cc)\b/i.test(l.text) || LABEL_LINE.test(l.text)) break;
      if (l.text.replace(/[^A-Za-z]/g, "").length < 3) continue; // skip squiggles from signatures
      block.push({ line: l, start: 0, end: l.text.length });
    }
    if (block.length) return { value: clean(block.map((b) => b.line.text).join(", ")), lines: block };
  }
  return null;
}

function documentDate(lines: OcrLine[]): Hit | null {
  // 1. A labelled date: "Date: 14-11-2026", "Dated 03.10.2026", "... Dt: 02/12/2026"
  for (const line of lines) {
    const m = /\b(?:date[d]?|dt)\b\.?\s*[:\-]?\s*/i.exec(line.text);
    if (!m) continue;
    // skip "Ref: ... dated ..." lines: that date belongs to the referenced letter
    if (/^\s*(?:ref|read)/i.test(line.text)) continue;
    if (/\b(?:scan|receiv|due|expir|birth)\w*\s*$/i.test(line.text.slice(0, m.index))) continue;
    const restStart = m.index + m[0].length;
    const [r] = parseDates(line.text.slice(restStart));
    const iso = r && isoFromChrono(r);
    if (iso) {
      const start = restStart + r.index;
      return { value: iso, lines: [{ line, start, end: start + r.text.length }] };
    }
  }
  // 2. Otherwise the first full date in the top part of the first page (letterhead date)
  const firstPage = lines.filter((l) => l.page === lines[0]?.page);
  for (const line of firstPage.slice(0, Math.max(8, Math.ceil(firstPage.length * 0.4)))) {
    const [r] = parseDates(line.text);
    const iso = r && r.start.isCertain("year") && isoFromChrono(r);
    if (iso) return { value: iso, lines: [{ line, start: r.index, end: r.index + r.text.length }] };
  }
  return null;
}

function priority(lines: OcrLine[]): Hit | null {
  // tolerant of common OCR slips: "Inmediate", "lmmediate", "Urgemt"
  const re = /\b(most\s+urg[ec]n?[mn]?t|[il1|][mn]{1,2}[ec]diate(?:ly)?|urg[ec]n?[mn]t|top\s+priority|priority\s*[:\-]\s*(?:high|normal|low))\b/i;
  for (const line of lines) {
    const m = re.exec(line.text);
    if (!m) continue;
    const word = m[1].toLowerCase();
    const value = word.includes("most")
      ? "Most Urgent"
      : /[mn]{1,2}[ec]diate/.test(word) || word.includes("top")
        ? "Immediate"
        : word.startsWith("urg") || word.includes("high")
          ? "Urgent"
          : "Normal";
    return { value, lines: [{ line, start: m.index, end: m.index + m[0].length }] };
  }
  return null;
}

function contact(lines: OcrLine[]): Hit | null {
  const re = /((?:\+91[\s-]?)?[6-9]\d{4}[\s-]?\d{5}\b|\b0\d{2,4}[\s-]\d{6,8}\b|[\w.+-]+@[\w-]+\.[\w.]+)/g;
  const found: Hit["lines"] = [];
  const values: string[] = [];
  for (const line of lines) {
    for (const m of line.text.matchAll(re)) {
      if (values.includes(m[1])) continue;
      values.push(m[1]);
      found.push({ line, start: m.index!, end: m.index! + m[1].length });
    }
  }
  return values.length ? { value: values.slice(0, 3).join(", "), lines: found.slice(0, 3) } : null;
}

/** Labelled details block, else the letter body between the salutation/subject and the sign-off. */
function description(lines: OcrLine[], subjectHit: Hit | null): Hit | null {
  const labelled = multiLineField(lines, "description", 12);
  if (labelled && labelled.value.length > 15) return labelled;
  let start = lines.findIndex((l) => SALUTATION.test(l.text.trim()));
  if (start < 0 && subjectHit) start = lines.indexOf(subjectHit.lines[subjectHit.lines.length - 1].line);
  if (start < 0) return null;
  let end = lines.findIndex((l, i) => i > start && LETTER_END.test(l.text.trim()));
  if (end < 0) end = Math.min(lines.length, start + 20);
  const body = lines.slice(start + 1, end);
  if (!body.length) return null;
  return {
    value: clean(body.map((l) => l.text).join(" ")).slice(0, 2000),
    lines: body.map((line) => ({ line, start: 0, end: line.text.length })),
  };
}

/** No "Department:" label: take the unit named in the letterhead ("Administration Wing, City Head Office"). */
function letterheadUnit(lines: OcrLine[]): Hit | null {
  const unit = /\b(wing|section|zone|division|branch|unit|department|cell|circle|range)\b/i;
  for (const line of lines.slice(0, 4)) {
    if (/^(to|sub|subject|ref|from)\b/i.test(line.text) || /\d{2,}/.test(line.text)) continue;
    if (!unit.test(line.text) || /^office of\b/i.test(line.text)) continue;
    const value = clean(line.text.split(",")[0]);
    return { value, lines: [{ line, start: 0, end: value.length }] };
  }
  return null;
}

/** Every other "Label: value" line becomes an extra searchable parameter (Vehicle No, Budget Head, ...). */
function extras(lines: OcrLine[]): ExtraParam[] {
  const out: ExtraParam[] = [];
  const seen = new Set<string>();
  for (const line of lines) {
    const m = /^([A-Za-z][A-Za-z .\/()&'-]{1,40}?)\s*[:\-–]\s*(.{1,200})$/.exec(line.text);
    if (!m) continue;
    const label = clean(m[1]);
    const value = clean(m[2]);
    if (!value || label.split(" ").length > 5 || KNOWN_LABEL.test(label.replace(/\.$/, ""))) continue;
    const key = label.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    const words = wordsInSpan(line, line.text.length - m[2].length, line.text.length);
    const confidence = words.length ? Math.round(words.reduce((s, w) => s + w.confidence, 0) / words.length) : null;
    out.push({ label, value, confidence });
  }
  return out.slice(0, 40);
}

export function extractFields(lines: OcrLine[]) {
  const subjectHit = multiLineField(lines, "subject", 2);
  const hits: Record<FieldKey, Hit | null> = {
    requisitionNo: requisitionNo(lines),
    documentDate: documentDate(lines),
    subject: subjectHit,
    requestedBy: requestedBy(lines),
    addressedTo: addressedTo(lines),
    department: singleLineField(lines, "department", true, 80) ?? letterheadUnit(lines),
    referenceNo: singleLineField(lines, "referenceNo", false, 160),
    priority: priority(lines),
    contact: contact(lines),
    description: description(lines, subjectHit),
  };
  const fields = Object.fromEntries(FIELD_DEFS.map((f) => [f.key, toField(hits[f.key])])) as ExtractedFields;
  if (fields.priority.source === "missing") {
    fields.priority = { value: "Normal", confidence: null, source: "missing", bbox: null };
  }
  // Forms often have no "Subject:" line: propose the first sentence of the details, at reduced
  // confidence so the operator is prompted to confirm it.
  if (fields.subject.source === "missing" && fields.description.value) {
    const first = fields.description.value.split(/(?<=\.)\s/)[0].slice(0, 120);
    fields.subject = {
      value: first,
      confidence: Math.min(50, fields.description.confidence ?? 50),
      source: "ocr",
      bbox: fields.description.bbox,
    };
  }

  const fullText = lines.map((l) => l.text).join("\n");
  const allDates = parseDates(fullText)
    .map((r) => ({ text: r.text, iso: isoFromChrono(r) }))
    .filter((d): d is { text: string; iso: string } => !!d.iso)
    .slice(0, 20);

  return { fields, extras: extras(lines), allDates };
}
