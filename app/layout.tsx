import type { Metadata, Viewport } from "next";
import { Suspense } from "react";
import { MainNav, MainNavLinks } from "@/components/MainNav";
import { StorageNotice } from "@/components/StorageNotice";
// Roboto body + Poppins headings (Acara theme), self-hosted from npm
import "@fontsource/roboto/400.css";
import "@fontsource/roboto/500.css";
import "@fontsource/roboto/700.css";
import "@fontsource/poppins/500.css";
import "@fontsource/poppins/600.css";
import "@fontsource/poppins/700.css";
import "./globals.css";

export const viewport: Viewport = { width: "device-width", initialScale: 1 };

export const metadata: Metadata = {
  title: "Requisition Desk",
  description: "Scan requisitions, extract their details with OCR and track them as searchable tickets.",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" className="h-full antialiased">
      <body className="flex min-h-full flex-col font-sans">
        <header className="sticky top-0 z-30 border-b border-slate-200 bg-white">
          <div className="mx-auto flex h-14 max-w-[1600px] items-center gap-3 px-3 sm:gap-6 sm:px-5">
            <div className="flex shrink-0 items-center gap-2.5">
              <span className="grid size-8 place-items-center rounded-md bg-brand-500 text-sm font-bold text-white font-display">
                RD
              </span>
              <div className="hidden leading-tight min-[420px]:block">
                <div className="font-display text-sm font-semibold text-ink">Requisition Desk</div>
                <div className="text-[11px] text-mute">E-Office</div>
              </div>
            </div>
            {/* the active-link highlight needs the URL, which is only known at request time */}
            <Suspense fallback={<MainNavLinks pathname="" />}>
              <MainNav />
            </Suspense>
          </div>
        </header>
        <StorageNotice />
        <main className="mx-auto w-full min-w-0 max-w-[1600px] flex-1 px-3 py-4 sm:px-5 sm:py-5">{children}</main>
      </body>
    </html>
  );
}
