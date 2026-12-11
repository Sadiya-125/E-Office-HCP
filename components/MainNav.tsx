"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

const LINKS = [
  { href: "/", label: "Home", match: (p: string) => p === "/" },
  { href: "/tickets", label: "Tickets", match: (p: string) => p.startsWith("/tickets") },
  { href: "/calendar", label: "Calendar", match: (p: string) => p.startsWith("/calendar") },
  { href: "/scan", label: "Scan & Review", match: (p: string) => p.startsWith("/scan") },
];

export function MainNav() {
  return <MainNavLinks pathname={usePathname()} />;
}

export function MainNavLinks({ pathname }: { pathname: string }) {
  return (
    <nav className="flex min-w-0 items-center gap-1 overflow-x-auto">
      {LINKS.map((l) => {
        const active = l.match(pathname);
        return (
          <Link
            key={l.href}
            href={l.href}
            className={`whitespace-nowrap rounded-md px-2.5 py-1.5 text-sm font-medium transition sm:px-3 ${
              active ? "bg-brand-50 text-brand-600" : "text-mute hover:bg-slate-100 hover:text-ink"
            }`}
          >
            {l.label}
          </Link>
        );
      })}
    </nav>
  );
}
