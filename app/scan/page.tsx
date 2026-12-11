import { ScanWorkspace } from "@/components/ScanWorkspace";

export default function ScanPage() {
  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-xl font-semibold text-slate-900">Scan &amp; review</h1>
        <p className="text-sm text-slate-500">
          Scan or upload a requisition, check what OCR read against the page, then create the ticket.
        </p>
      </div>
      <ScanWorkspace />
    </div>
  );
}
