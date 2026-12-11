// Generates fictional sample requisitions for testing the OCR pipeline:
//   samples/letter-requisition.png      scanned-look letter (slight skew, noise, grey paper)
//   samples/form-requisition.jpg        printed requisition form with labelled fields
//   samples/scanned-requisition.pdf     image-only PDF (forces Tesseract OCR)
//   samples/digital-requisition.pdf     PDF with a text layer (no OCR needed)
// Usage: node scripts/make-samples.mjs [--inbox]   (--inbox also copies them into data/inbox)
import fs from "node:fs";
import path from "node:path";
import sharp from "sharp";

const OUT = path.resolve("samples");
fs.mkdirSync(OUT, { recursive: true });

const esc = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;");

function page(lines, { width = 1700, height = 2200 } = {}) {
  let y = 130;
  const body = lines
    .map((l) => {
      if (l === "") return ((y += 34), "");
      const [text, opt = {}] = Array.isArray(l) ? l : [l];
      const size = opt.size ?? 34;
      const x = opt.center ? width / 2 : opt.right ? width - 150 : (opt.x ?? 150);
      const anchor = opt.center ? "middle" : opt.right ? "end" : "start";
      const t = `<text x="${x}" y="${y}" font-size="${size}" font-family="Arial, Helvetica, sans-serif" font-weight="${opt.bold ? 700 : 400}" text-anchor="${anchor}" ${opt.underline ? 'text-decoration="underline"' : ""}>${esc(text)}</text>`;
      y += size * 1.55;
      return t;
    })
    .join("\n");
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><rect width="100%" height="100%" fill="#ffffff"/>${body}</svg>`;
}

async function scannedLook(svg, { angle = 0.7, tint = 238 } = {}) {
  const base = await sharp(Buffer.from(svg)).png().toBuffer();
  const { width, height } = await sharp(base).metadata();
  const noise = Buffer.alloc(width * height);
  for (let i = 0; i < noise.length; i++) noise[i] = Math.random() < 0.0015 ? 90 : 255;
  const speckle = await sharp(noise, { raw: { width, height, channels: 1 } }).png().toBuffer();
  return sharp(base)
    .composite([{ input: speckle, blend: "multiply" }])
    .rotate(angle, { background: { r: tint, g: tint, b: tint - 6 } })
    .modulate({ brightness: 0.97 })
    .blur(0.6)
    .greyscale();
}

/** Minimal PDF writer: one JPEG per page (image-only "scanned" PDF). */
function imagePdf(jpeg, w, h) {
  const pw = 595, ph = Math.round((595 * h) / w);
  const content = `q ${pw} 0 0 ${ph} 0 0 cm /Im1 Do Q`;
  const objs = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${pw} ${ph}] /Contents 4 0 R /Resources << /XObject << /Im1 5 0 R >> >> >>`,
    Buffer.concat([Buffer.from(`<< /Length ${content.length} >>\nstream\n${content}\nendstream`)]),
    Buffer.concat([
      Buffer.from(`<< /Type /XObject /Subtype /Image /Width ${w} /Height ${h} /ColorSpace /DeviceGray /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpeg.length} >>\nstream\n`),
      jpeg,
      Buffer.from("\nendstream"),
    ]),
  ];
  return writePdf(objs);
}

/** Minimal PDF writer: text-layer page with Helvetica. */
function textPdf(lines) {
  let y = 800;
  const ops = lines
    .map((l) => {
      y -= l === "" ? 10 : 18;
      return l === "" ? "" : `BT /F1 11 Tf 60 ${y} Td (${l.replace(/[()\\]/g, "\\$&")}) Tj ET`;
    })
    .join("\n");
  return writePdf([
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>",
    `<< /Length ${ops.length} >>\nstream\n${ops}\nendstream`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>",
  ]);
}

function writePdf(objs) {
  const chunks = [Buffer.from("%PDF-1.4\n%\xE2\xE3\xCF\xD3\n", "latin1")];
  const offsets = [];
  let len = chunks[0].length;
  objs.forEach((o, i) => {
    const b = Buffer.concat([Buffer.from(`${i + 1} 0 obj\n`), Buffer.isBuffer(o) ? o : Buffer.from(o, "latin1"), Buffer.from("\nendobj\n")]);
    offsets.push(len);
    chunks.push(b);
    len += b.length;
  });
  const xref = `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, "0")} 00000 n \n`).join("")}trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${len}\n%%EOF\n`;
  chunks.push(Buffer.from(xref));
  return Buffer.concat(chunks);
}

// ------------------------------------------------------------------ documents (all fictional)

const letter = page([
  ["OFFICE OF THE DEPUTY COMMISSIONER", { center: true, bold: true, size: 40 }],
  ["Administration Wing, City Head Office", { center: true, size: 30 }],
  "",
  ["Rc.No. 1184/ADM-II/2026          Date: 14-11-2026", { size: 34 }],
  "",
  "To,",
  "The Commission Seat,",
  "Central Stores Section, Head Office.",
  "",
  ["Sub: Requisition of stationery and printer toner for Admin Wing - Reg.", { bold: true }],
  "Ref: Office Memo No. 77/Stores/2026 dated 02-10-2026.",
  "",
  "Sir,",
  "With reference to the subject cited, it is requested to supply the",
  "following items to the Administration Wing at the earliest:",
  "1. A4 paper reams - 40 Nos",
  "2. Printer toner cartridge (HP 88A) - 6 Nos",
  "3. File boards - 200 Nos",
  "The present stock has been exhausted. This may be treated as URGENT.",
  "",
  "Yours faithfully,",
  "",
  "K. Ravi Kumar",
  "Superintendent, Administration Wing",
  "Phone: 98480 12345",
]);

const form = page([
  ["MATERIAL REQUISITION FORM", { center: true, bold: true, size: 44 }],
  "",
  "Requisition No: MRF/2026/0457",
  "Date: 03/12/2026",
  "Department: Motor Transport Section",
  "Requested By: S. Anitha, Inspector (MT)",
  "Priority: Immediate",
  "Vehicle No: TS09 PA 4521",
  "Budget Head: 2055-00-108",
  "Cost Centre: MT-07",
  "",
  "Items Required:",
  "Four tyres 195/65 R15 and one battery 12V 65Ah for patrol vehicle",
  "TS09 PA 4521. Existing tyres worn out beyond safe limits.",
  "",
  "Contact: anitha.mt@example.org",
  "",
  ["Signature of Indenting Officer", { right: true }],
]);

const scannedPdfLetter = page([
  ["OFFICE OF THE ASSISTANT COMMISSIONER", { center: true, bold: true, size: 38 }],
  ["North Zone", { center: true, size: 30 }],
  "",
  "Letter No. 552/NZ/2026",
  "Dated: 21 November 2026",
  "",
  "To,",
  "The Commission Seat, Head Office.",
  "",
  ["Subject: Requisition for repair of CCTV cameras at North Zone office", { bold: true }],
  "",
  "Sir,",
  "It is submitted that three CCTV cameras installed at the main gate",
  "and record room are not functioning since 15-11-2026. It is requested",
  "to arrange repair or replacement through the empanelled vendor.",
  "",
  "Yours faithfully,",
  "",
  "M. Farooq Ahmed",
  "Assistant Commissioner, North Zone",
]);

const digital = [
  "OFFICE OF THE JOINT COMMISSIONER - TRAINING",
  "",
  "Memo No. TRG/319/2026                         Date: 08-12-2026",
  "",
  "To,",
  "The Commission Seat, Head Office.",
  "",
  "Subject: Requisition of projector and seating for training hall",
  "",
  "Sir,",
  "A refresher course for 60 officers is scheduled from 05-01-2027. It is",
  "requested to provide one multimedia projector, a screen and 60 chairs",
  "for the training hall at the earliest.",
  "",
  "Yours faithfully,",
  "P. Lakshmi",
  "Deputy Director (Training)",
  "Phone: 040-23456789",
];

const a = await scannedLook(letter, { angle: 0.6 });
await a.png().toFile(path.join(OUT, "letter-requisition.png"));
const b = await scannedLook(form, { angle: -0.4, tint: 244 });
await b.jpeg({ quality: 80 }).toFile(path.join(OUT, "form-requisition.jpg"));
const c = await (await scannedLook(scannedPdfLetter, { angle: 0.3 })).toColourspace("b-w").jpeg({ quality: 75 }).toBuffer({ resolveWithObject: true });
fs.writeFileSync(path.join(OUT, "scanned-requisition.pdf"), imagePdf(c.data, c.info.width, c.info.height));
fs.writeFileSync(path.join(OUT, "digital-requisition.pdf"), textPdf(digital));

if (process.argv.includes("--inbox")) {
  const inbox = path.resolve("data", "inbox");
  fs.mkdirSync(inbox, { recursive: true });
  for (const f of fs.readdirSync(OUT)) fs.copyFileSync(path.join(OUT, f), path.join(inbox, f));
  console.log("Copied samples into", inbox);
}
console.log("Samples written to", OUT, fs.readdirSync(OUT));
