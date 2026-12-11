// End-to-end check against a running server (npm run dev, then npm run test:smoke).
// Uploads the generated samples, checks the extracted fields, creates tickets and searches for them.
import fs from "node:fs";
import path from "node:path";

const BASE = process.env.BASE_URL ?? "http://localhost:3000";
const dir = path.resolve("samples");

const expected = {
  "letter-requisition.png": { documentDate: "2026-11-14", subject: /stationery and printer toner/i, requestedBy: /Ravi Kumar/, priority: "Urgent" },
  "form-requisition.jpg": { requisitionNo: "MRF/2026/0457", documentDate: "2026-12-03", department: "Motor Transport Section", priority: "Immediate" },
  "scanned-requisition.pdf": { requisitionNo: "552/NZ/2026", documentDate: "2026-11-21", subject: /CCTV cameras/ },
  "digital-requisition.pdf": { requisitionNo: "TRG/319/2026", documentDate: "2026-12-08", contact: "040-23456789" },
};

let failures = 0;
const check = (ok, msg) => {
  console.log(`${ok ? "  ✓" : "  ✗"} ${msg}`);
  if (!ok) failures++;
};

const form = new FormData();
for (const name of Object.keys(expected)) {
  form.append("file", new Blob([fs.readFileSync(path.join(dir, name))]), name);
}
const started = Date.now();
const res = await fetch(`${BASE}/api/scans`, { method: "POST", body: form });
const { scans, errors } = await res.json();
// long documents come back still processing — keep the OCR loop going until every page is read
for (let i = 0; i < scans.length; i++) {
  while (scans[i].status === "processing") {
    const r = await fetch(`${BASE}/api/scans/${scans[i].id}/process`, { method: "POST" }).then((x) => x.json());
    scans[i] = r.scan;
  }
}
console.log(`Uploaded ${scans.length} documents in ${((Date.now() - started) / 1000).toFixed(1)}s`);
check(errors.length === 0, `no upload errors ${errors.length ? JSON.stringify(errors) : ""}`);

for (const scan of scans) {
  console.log(`\n${scan.fileName}  (${scan.ocrEngine}, ${scan.ocrConfidence}%)`);
  for (const [field, want] of Object.entries(expected[scan.fileName])) {
    const got = scan.fields[field].value;
    check(want instanceof RegExp ? want.test(got) : got === want, `${field} = "${got}"`);
  }
  const t = await fetch(`${BASE}/api/tickets`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ scanId: scan.id, fields: {}, createdBy: "smoke-test" }),
  }).then((r) => r.json());
  check(!!t.ticketNo && t.scannedAt === scan.scannedAt, `ticket ${t.ticketNo} created, scanned date kept`);
}

console.log("\nSearch");
for (const [q, file] of [["cctv", "scanned-requisition.pdf"], ["tyre", "form-requisition.jpg"], ["projector", "digital-requisition.pdf"]]) {
  const r = await fetch(`${BASE}/api/tickets?q=${encodeURIComponent(q)}`).then((x) => x.json());
  check(r.items.some((t) => t.fileName === file), `"${q}" finds ${file}`);
}

console.log(failures ? `\n${failures} check(s) failed` : "\nAll checks passed");
process.exit(failures ? 1 : 0);
