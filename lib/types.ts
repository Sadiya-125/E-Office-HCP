// Types shared by the API routes and the browser UI. No Node imports here.

export const FIELD_DEFS = [
  { key: "requisitionNo", label: "Requisition / Letter No." },
  { key: "documentDate", label: "Document date" },
  { key: "subject", label: "Subject" },
  { key: "requestedBy", label: "Requested by / From" },
  { key: "addressedTo", label: "Addressed to" },
  { key: "department", label: "Department / Unit" },
  { key: "referenceNo", label: "Reference" },
  { key: "priority", label: "Priority" },
  { key: "contact", label: "Contact (phone / email)" },
  { key: "description", label: "Description / Requisition details" },
] as const;

export type FieldKey = (typeof FIELD_DEFS)[number]["key"];

export const STATUSES = ["New", "In Progress", "Pending", "Closed"] as const;
export type Status = (typeof STATUSES)[number];

export const PRIORITIES = ["Normal", "Urgent", "Immediate", "Most Urgent"] as const;

export type BBox = { page: number; x0: number; y0: number; x1: number; y1: number };

export type ExtractedField = {
  value: string;
  /** 0–100 OCR confidence of the words the value came from; null when typed or not found. */
  confidence: number | null;
  source: "ocr" | "manual" | "missing";
  bbox?: BBox | null;
};

export type ExtractedFields = Record<FieldKey, ExtractedField>;

/** Any other "Label: value" pair found on the paper, kept as an extra searchable parameter. */
export type ExtraParam = { label: string; value: string; confidence: number | null };

export type OcrWord = { text: string; confidence: number; bbox: BBox };

export type ScanPage = {
  page: number;
  width: number;
  height: number;
  /** "text-layer" for digital PDFs, "tesseract" for images and scanned PDFs. */
  method: "text-layer" | "tesseract";
  confidence: number;
  imageUrl: string;
  /** Set on pages that belong to an attached document appended after the original scan. */
  source?: string;
};

export type ScanResult = {
  id: number;
  fileName: string;
  mimeType: string;
  fileSize: number;
  sha256: string;
  scannedAt: string;
  source: "upload" | "inbox";
  /** "processing" = still being OCR'd (see progress); "pending" = ready for review. */
  status: "processing" | "pending" | "ticketed" | "discarded";
  /** Pages OCR'd so far, while status is "processing". */
  progress: { done: number; total: number } | null;
  ocrText: string;
  ocrConfidence: number;
  ocrEngine: string;
  processingMs: number;
  pages: ScanPage[];
  /** Words below the confidence threshold, used to highlight doubtful text on the page. */
  lowConfidenceWords: OcrWord[];
  fields: ExtractedFields;
  extras: ExtraParam[];
  allDates: { text: string; iso: string }[];
  duplicateOf: { id: number; ticketNo: string } | null;
  fileUrl: string;
};

export type Ticket = {
  id: number;
  ticketNo: string;
  scanId: number | null;
  status: Status;
  priority: string;
  requisitionNo: string;
  subject: string;
  requestedBy: string;
  addressedTo: string;
  department: string;
  referenceNo: string;
  contact: string;
  description: string;
  /** ISO yyyy-mm-dd date printed or written on the paper. */
  documentDate: string | null;
  /** ISO timestamp of when the paper was scanned and OCR'd. */
  scannedAt: string;
  createdAt: string;
  updatedAt: string;
  createdBy: string;
  assignedTo: string;
  tags: string[];
  notes: string;
  extras: ExtraParam[];
  ocrConfidence: number;
  needsReview: boolean;
  lowConfidenceFields: FieldKey[];
  fileName: string;
  fileUrl: string | null;
  pages: ScanPage[];
  ocrText?: string;
  /** FTS snippet around the search hit, when listing with a query. */
  snippet?: string;
};

/** A document attached to a ticket after it was created (corrected scan, sanction letter…). */
export type TicketFile = {
  id: number;
  fileName: string;
  mimeType: string;
  fileSize: number;
  addedAt: string;
  addedBy: string;
  /** "processing" = pages still being read (see progress); "done" = fully OCR'd and searchable. */
  status: "processing" | "done";
  progress: { done: number; total: number } | null;
  ocrText: string;
  pages: ScanPage[];
};

export type TicketEvent = {
  id: number;
  at: string;
  actor: string;
  action: string;
  detail: string;
};

export type TicketListResponse = {
  items: Ticket[];
  total: number;
  page: number;
  pageSize: number;
  facets: {
    status: Record<string, number>;
    priority: Record<string, number>;
    department: Record<string, number>;
  };
};

export type Stats = {
  total: number;
  open: number;
  scannedToday: number;
  needsReview: number;
  pendingScans: number;
};
