"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  Home,
  FilePlus2,
  FileCheck2,
  ClipboardList,
  BellRing,
  Printer,
  CheckCircle2,
  Wallet,
  PackageX,
  IndianRupee,
  Search,
  ChevronDown,
  X,
} from "lucide-react";
import { useAuth } from "@/lib/auth/AuthContext";
import { visibleTopMenu, type TopItemData } from "./menuLinks";
import { useMyShortcuts } from "./useMyShortcuts";

// ============================================================================
// Staff top menu, in the order of the client's handwritten notes:
// Home | Bill Entry | Make bill | Quotations | Deliveries due | Reprint |
// Finished bills | Money to collect | Shortage list | Take payment | Search
// Each page has one name, the same here, in the owner's sidebar and on the page itself.
// Owner screens (Business overview, reports, settings, imports) are in the owner's sidebar only;
// staff get Settings -> Shortcuts under Home.
// ============================================================================

type TopItem = TopItemData & { icon: React.ComponentType<{ className?: string; strokeWidth?: number }> };

// The links themselves are in menuLinks.ts (the Shortcuts page and the server read them too).
const ICONS: Record<string, TopItem["icon"]> = {
  home: Home,
  "bill-entry": FilePlus2,
  "make-bill": FileCheck2,
  quotations: ClipboardList,
  alerts: BellRing,
  reprint: Printer,
  finished: CheckCircle2,
  pending: Wallet,
  shortage: PackageX,
  account: IndianRupee,
  search: Search,
};

function useVisibleMenu(): TopItem[] {
  const { hasPermission } = useAuth();
  return useMemo(() => visibleTopMenu((p) => hasPermission(p)).map((item) => ({ ...item, icon: ICONS[item.key] || Home })), [hasPermission]);
}

function isItemActive(item: TopItem, pathname: string): boolean {
  // /bills/<id> (a single bill) belongs to Bill Entry; /bills itself too.
  if (item.key === "bill-entry" && (pathname === "/bills" || /^\/bills\/(?!make|finished|pending)[^/]+/.test(pathname))) {
    return !["/bills/make", "/bills/finished", "/bills/pending"].some((p) => pathname.startsWith(p));
  }
  return item.activeOn.some((p) => pathname === p || pathname.startsWith(`${p}/`));
}

export function useAlertCount(enabled: boolean): number {
  const [count, setCount] = useState(0);
  const pathname = usePathname();
  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    fetch("/api/alerts?countOnly=1", { credentials: "include" })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (!cancelled && d && typeof d.dueCount === "number") setCount(d.dueCount);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [enabled, pathname]);
  return count;
}

export default function TopMenu({ mobileOpen, onCloseMobile }: { mobileOpen: boolean; onCloseMobile: () => void }) {
  const pathname = usePathname() || "/";
  const items = useVisibleMenu();
  // A dropdown belongs to the page it was opened on, so it closes by itself after navigating.
  const [openMenu, setOpenMenu] = useState<{ key: string; path: string } | null>(null);
  const openKey = openMenu && openMenu.path === pathname ? openMenu.key : null;
  const setOpenKey = (key: string | null) => setOpenMenu(key ? { key, path: pathname } : null);
  const barRef = useRef<HTMLDivElement>(null);
  const alertCount = useAlertCount(items.some((i) => i.badgeKey === "alerts"));
  // This person's own keys (Settings -> Shortcuts), shown beside the pages they open
  const { hint } = useMyShortcuts();

  // Close dropdowns on outside click and Escape.
  useEffect(() => {
    const onDown = (e: MouseEvent) => {
      if (barRef.current && !barRef.current.contains(e.target as Node)) setOpenMenu(null);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpenMenu(null);
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, []);

  const badge = (item: TopItem) =>
    item.badgeKey === "alerts" && alertCount > 0 ? (
      <span className="min-w-[20px] h-5 px-1.5 rounded-full bg-rose-600 text-white text-2xs font-semibold tabular-nums flex items-center justify-center">
        {alertCount > 99 ? "99+" : alertCount}
      </span>
    ) : null;

  return (
    <>
      {/* Desktop / laptop: one bar that wraps to a second row on narrower screens */}
      <nav
        ref={barRef}
        aria-label="Main menu"
        className="hidden lg:flex flex-wrap items-stretch gap-x-1 min-h-12 px-3 sm:px-5 bg-white border-y border-slate-200 shrink-0 relative z-20"
      >
        {items.map((item) => {
          const Icon = item.icon;
          const active = isItemActive(item, pathname);
          // Icon + word; the active item gets an ink-blue underline on the bar's bottom edge.
          const base = `relative flex items-center gap-2 h-12 px-2.5 text-[15px] whitespace-nowrap transition-colors after:absolute after:inset-x-2.5 after:-bottom-px after:h-0.5 after:rounded-full ${
            active
              ? "text-blue-800 font-medium after:bg-blue-700"
              : "text-slate-600 hover:text-slate-900 after:bg-transparent hover:after:bg-slate-300"
          }`;
          if (!item.groups) {
            return (
              <Link key={item.key} href={item.href!} className={base} aria-current={active ? "page" : undefined}>
                <Icon className={`w-[18px] h-[18px] ${active ? "text-blue-700" : "text-slate-500"}`} strokeWidth={1.75} />
                {item.name}
                {badge(item)}
              </Link>
            );
          }
          const isOpen = openKey === item.key;
          return (
            <div key={item.key} className="relative">
              <button
                type="button"
                className={base}
                aria-haspopup="true"
                aria-expanded={isOpen}
                onClick={() => setOpenKey(isOpen ? null : item.key)}
              >
                <Icon className={`w-[18px] h-[18px] ${active ? "text-blue-700" : "text-slate-500"}`} strokeWidth={1.75} />
                {item.name}
                <ChevronDown className={`w-4 h-4 text-slate-400 transition-transform ${isOpen ? "rotate-180" : ""}`} strokeWidth={1.75} />
              </button>
              {isOpen && (
                <div
                  role="menu"
                  className={`absolute left-0 top-full mt-1 bg-white text-slate-800 rounded-xl shadow-lg border border-slate-200 p-2 z-50 ${
                    item.groups.length > 1 ? "w-[720px] grid grid-cols-2 xl:grid-cols-4 xl:w-[1000px] gap-x-2 gap-y-3" : "w-64"
                  }`}
                >
                  {item.groups.map((group) => (
                    <div key={group.title}>
                      {item.groups!.length > 1 && (
                        <div className="px-2.5 pt-1 pb-1.5 text-xs font-medium text-slate-500">{group.title}</div>
                      )}
                      {group.links.map((link) => {
                        const linkActive = pathname === link.href;
                        const keys = hint(link.href);
                        return (
                          <Link
                            key={link.href}
                            href={link.href}
                            role="menuitem"
                            onClick={() => setOpenMenu(null)}
                            className={`flex items-center justify-between gap-2 px-2.5 h-10 rounded-lg text-[15px] transition-colors ${
                              linkActive ? "bg-blue-50 text-blue-800 font-medium" : "text-slate-700 hover:bg-slate-100 hover:text-slate-900"
                            }`}
                          >
                            <span>{link.name}</span>
                            {keys && (
                              <kbd className="text-2xs font-mono px-1.5 py-px rounded border border-slate-200 bg-slate-50 text-slate-500">{keys}</kbd>
                            )}
                          </Link>
                        );
                      })}
                    </div>
                  ))}
                </div>
              )}
            </div>
          );
        })}
      </nav>

      {/* Mobile: full menu in a drawer opened from the navbar's menu button */}
      {mobileOpen && (
        <div className="lg:hidden fixed inset-0 z-50 flex">
          <button aria-label="Close menu" className="flex-1 bg-slate-900/40" onClick={onCloseMobile} />
          <div className="order-first w-80 max-w-[85vw] h-full bg-white overflow-y-auto shadow-lg" role="dialog" aria-label="Main menu">
            <div className="flex items-center justify-between px-4 h-14 border-b border-slate-200">
              <span className="font-semibold text-sm text-slate-900">Menu</span>
              <button onClick={onCloseMobile} aria-label="Close menu" className="p-1.5 rounded-lg hover:bg-slate-100">
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="p-3 space-y-4">
              {items.map((item) => {
                const Icon = item.icon;
                if (!item.groups) {
                  return (
                    <Link
                      key={item.key}
                      href={item.href!}
                      onClick={onCloseMobile}
                      className={`flex items-center gap-2.5 px-3 h-10 rounded-lg text-sm ${
                        isItemActive(item, pathname) ? "bg-blue-50 text-blue-800 font-medium" : "text-slate-700 hover:bg-slate-100"
                      }`}
                    >
                      <Icon className="w-4 h-4 text-slate-500" strokeWidth={1.75} />
                      {item.name}
                      {badge(item)}
                    </Link>
                  );
                }
                return (
                  <div key={item.key}>
                    <div className="flex items-center gap-2.5 px-3 py-1 text-sm font-medium text-slate-900">
                      <Icon className="w-4 h-4 text-slate-500" strokeWidth={1.75} />
                      {item.name}
                    </div>
                    {item.groups.map((group) => (
                      <div key={group.title} className="ml-6 mt-1">
                        {item.groups!.length > 1 && (
                          <div className="px-2.5 pt-1 text-xs font-medium text-slate-500">{group.title}</div>
                        )}
                        {group.links.map((link) => (
                          <Link
                            key={link.href}
                            href={link.href}
                            onClick={onCloseMobile}
                            className={`block px-2.5 py-2 rounded-lg text-sm ${
                              pathname === link.href ? "bg-blue-50 text-blue-800 font-medium" : "text-slate-700 hover:bg-slate-100"
                            }`}
                          >
                            {link.name}
                          </Link>
                        ))}
                      </div>
                    ))}
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      )}
    </>
  );
}
