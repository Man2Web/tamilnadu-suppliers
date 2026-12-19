"use client";

import React, { useEffect, useRef, useState } from "react";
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

// ============================================================================
// Top menu bar, in the order of the client's handwritten notes:
// Home | Bill Entry | Make Bill | Order List | Alert | Reprint |
// Finished Bill Details | Amount Pending Bills | Shortage List | Account Entry | Search
// "Home" holds the admin / stock / masters items from the first page of notes.
// ============================================================================

interface MenuLink {
  name: string;
  href: string;
  /** Shown when the account has ANY of these permissions. */
  anyOf: string[];
  hint?: string;
  /** Super Admin only (these pages and their APIs refuse every other role, whatever its permissions). */
  superAdminOnly?: boolean;
}

interface MenuGroup {
  title: string;
  links: MenuLink[];
}

interface TopItem {
  key: string;
  name: string;
  icon: React.ComponentType<{ className?: string; strokeWidth?: number }>;
  href?: string;
  anyOf?: string[];
  /** Paths (prefixes) that light up this item as active. */
  activeOn: string[];
  groups?: MenuGroup[];
  badgeKey?: "alerts";
}

const BILL_VIEW = ["bills:view", "bills:create", "bills:amend"];
const QUOTE_VIEW = ["quotations:view", "quotations:create", "quotations:edit"];

const MENU: TopItem[] = [
  {
    key: "home",
    name: "Home",
    icon: Home,
    activeOn: [
      "/dashboard", "/overview", "/admin", "/companies", "/settings", "/inventory", "/purchases", "/vendors",
      "/customers", "/gst-search", "/eway-bills", "/records", "/operations", "/reports", "/my-account",
    ],
    groups: [
      {
        title: "Home and admin",
        links: [
          { name: "Home", href: "/dashboard", anyOf: [] },
          { name: "Business overview", href: "/overview", anyOf: ["dashboard:view"] },
          { name: "Login Activity", href: "/admin/sessions", anyOf: [], superAdminOnly: true },
          { name: "Account Management", href: "/admin/users", anyOf: [], superAdminOnly: true },
          { name: "Company Management", href: "/companies", anyOf: [], superAdminOnly: true },
          { name: "Financial Years for Billing", href: "/settings/financial-years", anyOf: ["companies:manage", "bills:view"] },
        ],
      },
      {
        title: "Stock and purchase",
        links: [
          { name: "Stock Entry", href: "/inventory/stock-entry", anyOf: ["products:edit", "products:write", "stock:adjust"] },
          { name: "Stock Availability", href: "/inventory/availability", anyOf: ["inventory:availability"] },
          { name: "Purchase Entry (with photos)", href: "/purchases", anyOf: ["products:view", "products:edit", "inventory:availability"] },
          { name: "Vendor List", href: "/vendors", anyOf: ["products:view", "products:edit", "inventory:availability"] },
          { name: "Products", href: "/inventory/products", anyOf: ["products:view"] },
        ],
      },
      {
        title: "Customers and GST",
        links: [
          { name: "Customers", href: "/customers", anyOf: ["customers:view"] },
          { name: "Regular Customer Rates", href: "/customers/rates", anyOf: ["customers:view", "customers:edit"] },
          { name: "GST Search", href: "/gst-search", anyOf: ["customers:view", "customers:create", "quotations:create", "bills:create"] },
          { name: "E-way Bill Entry", href: "/eway-bills", anyOf: ["bills:view", "bills:create", "bills:amend"] },
        ],
      },
      {
        title: "Records",
        links: [
          { name: "Import Old Records", href: "/records/import", anyOf: ["bills:create"] },
          { name: "Payments and deposits", href: "/finance/payments", anyOf: ["payments:record"] },
          { name: "Gate passes", href: "/operations/gate-passes", anyOf: ["bills:view"] },
          { name: "Returns and damages", href: "/operations/returns", anyOf: ["returns:process"] },
          { name: "Reports", href: "/reports", anyOf: ["bills:view"] },
        ],
      },
    ],
  },
  {
    key: "bill-entry",
    name: "Bill Entry",
    icon: FilePlus2,
    activeOn: ["/bills/create", "/bills/attachments", "/bills/cancelled"],
    groups: [
      {
        title: "Bill Entry",
        links: [
          { name: "New bill entry", href: "/bills/create", anyOf: ["bills:create"], hint: "Ctrl+B" },
          { name: "All bill entries", href: "/bills", anyOf: BILL_VIEW },
          { name: "Attachments", href: "/bills/attachments", anyOf: BILL_VIEW },
          { name: "Cancelled bills", href: "/bills/cancelled", anyOf: BILL_VIEW },
        ],
      },
    ],
  },
  { key: "make-bill", name: "Make Bill", icon: FileCheck2, href: "/bills/make", anyOf: BILL_VIEW, activeOn: ["/bills/make"] },
  {
    key: "orders",
    name: "Order List",
    icon: ClipboardList,
    activeOn: ["/orders", "/quotations"],
    groups: [
      {
        title: "Orders",
        links: [
          { name: "Order List", href: "/orders", anyOf: QUOTE_VIEW },
          { name: "New order", href: "/quotations/create", anyOf: ["quotations:create"], hint: "Ctrl+Q" },
          { name: "All orders (quotations)", href: "/quotations", anyOf: QUOTE_VIEW },
        ],
      },
    ],
  },
  { key: "alerts", name: "Alert", icon: BellRing, href: "/alerts", anyOf: [...QUOTE_VIEW, ...BILL_VIEW], activeOn: ["/alerts"], badgeKey: "alerts" },
  { key: "reprint", name: "Reprint", icon: Printer, href: "/reprint", anyOf: ["bills:pdf", "bills:view", "quotations:pdf", "quotations:view"], activeOn: ["/reprint"] },
  { key: "finished", name: "Finished Bill Details", icon: CheckCircle2, href: "/bills/finished", anyOf: BILL_VIEW, activeOn: ["/bills/finished"] },
  { key: "pending", name: "Amount Pending Bills", icon: Wallet, href: "/bills/pending", anyOf: [...BILL_VIEW, "payments:record"], activeOn: ["/bills/pending"] },
  { key: "shortage", name: "Shortage List", icon: PackageX, href: "/shortages", anyOf: [...BILL_VIEW, "returns:process"], activeOn: ["/shortages"] },
  { key: "account", name: "Account Entry", icon: IndianRupee, href: "/finance/payments", anyOf: ["payments:record"], activeOn: ["/finance"] },
  {
    key: "search",
    name: "Search",
    icon: Search,
    href: "/search",
    anyOf: ["bills:view", "quotations:view", "customers:view", "products:view", "bills:create", "quotations:create"],
    activeOn: ["/search"],
  },
];

function useVisibleMenu(): TopItem[] {
  const { hasPermission, isSuperAdmin } = useAuth();
  const allowed = (perms?: string[]) => !perms || perms.length === 0 || perms.some((p) => hasPermission(p as Parameters<typeof hasPermission>[0]));
  return MENU.map((item) => {
    if (!item.groups) return allowed(item.anyOf) ? item : null;
    const groups = item.groups
      .map((g) => ({ ...g, links: g.links.filter((l) => (l.superAdminOnly ? isSuperAdmin : allowed(l.anyOf))) }))
      .filter((g) => g.links.length > 0);
    return groups.length > 0 ? { ...item, groups } : null;
  }).filter(Boolean) as TopItem[];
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
                            {link.hint && (
                              <kbd className="text-2xs font-mono px-1.5 py-px rounded border border-slate-200 bg-slate-50 text-slate-500">{link.hint}</kbd>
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
