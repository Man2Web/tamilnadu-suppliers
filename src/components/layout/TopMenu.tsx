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
}

interface MenuGroup {
  title: string;
  links: MenuLink[];
}

interface TopItem {
  key: string;
  name: string;
  icon: React.ComponentType<{ className?: string }>;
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
      "/dashboard", "/admin", "/companies", "/settings", "/inventory", "/purchases", "/vendors",
      "/customers", "/gst-search", "/eway-bills", "/records", "/operations", "/reports", "/my-account",
    ],
    groups: [
      {
        title: "Home & Admin",
        links: [
          { name: "Dashboard", href: "/dashboard", anyOf: ["dashboard:view"] },
          { name: "Login Activity", href: "/admin/sessions", anyOf: ["users:manage"] },
          { name: "Account Management", href: "/admin/users", anyOf: ["users:manage"] },
          { name: "Company Management", href: "/companies", anyOf: ["companies:manage"] },
          { name: "Financial Years for Billing", href: "/settings/financial-years", anyOf: ["companies:manage", "bills:view"] },
        ],
      },
      {
        title: "Stock & Purchase",
        links: [
          { name: "Stock Entry", href: "/inventory/stock-entry", anyOf: ["products:edit", "products:write", "stock:adjust"] },
          { name: "Stock Availability", href: "/inventory/availability", anyOf: ["inventory:availability"] },
          { name: "Purchase Entry (with photos)", href: "/purchases", anyOf: ["products:view", "products:edit", "inventory:availability"] },
          { name: "Vendor List", href: "/vendors", anyOf: ["products:view", "products:edit", "inventory:availability"] },
          { name: "Products Master", href: "/inventory/products", anyOf: ["products:view"] },
        ],
      },
      {
        title: "Customers & GST",
        links: [
          { name: "Customer Master", href: "/customers", anyOf: ["customers:view"] },
          { name: "Regular Customer Rates", href: "/customers/rates", anyOf: ["customers:view", "customers:edit"] },
          { name: "GST Search", href: "/gst-search", anyOf: ["customers:view", "customers:create", "quotations:create", "bills:create"] },
          { name: "E-way Bill Entry", href: "/eway-bills", anyOf: ["bills:view", "bills:create", "bills:amend"] },
        ],
      },
      {
        title: "Records",
        links: [
          { name: "Import Old Records", href: "/records/import", anyOf: ["bills:create"] },
          { name: "Payments & Deposits", href: "/finance/payments", anyOf: ["payments:record"] },
          { name: "Gate Passes & Dispatch", href: "/operations/gate-passes", anyOf: ["bills:view"] },
          { name: "Returns & Damages", href: "/operations/returns", anyOf: ["returns:process"] },
          { name: "Reports & Registers", href: "/reports", anyOf: ["bills:view"] },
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
          { name: "New Bill Entry", href: "/bills/create", anyOf: ["bills:create"], hint: "Ctrl+B" },
          { name: "All Bill Entries", href: "/bills", anyOf: BILL_VIEW },
          { name: "Attachments", href: "/bills/attachments", anyOf: BILL_VIEW },
          { name: "Cancelled Bills", href: "/bills/cancelled", anyOf: BILL_VIEW },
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
          { name: "New Order / Quotation", href: "/quotations/create", anyOf: ["quotations:create"], hint: "Ctrl+Q" },
          { name: "All Quotations", href: "/quotations", anyOf: QUOTE_VIEW },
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
  const { hasPermission } = useAuth();
  const allowed = (perms?: string[]) => !perms || perms.some((p) => hasPermission(p as Parameters<typeof hasPermission>[0]));
  return MENU.map((item) => {
    if (!item.groups) return allowed(item.anyOf) ? item : null;
    const groups = item.groups
      .map((g) => ({ ...g, links: g.links.filter((l) => allowed(l.anyOf)) }))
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

function useAlertCount(enabled: boolean): number {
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
      <span className="ml-1 min-w-[18px] h-[18px] px-1 rounded-full bg-rose-600 text-white text-[10px] font-bold flex items-center justify-center">
        {alertCount > 99 ? "99+" : alertCount}
      </span>
    ) : null;

  return (
    <>
      {/* Desktop / laptop: one bar that wraps to a second row on narrower screens */}
      <nav
        ref={barRef}
        aria-label="Main menu"
        className="hidden lg:flex flex-wrap items-center gap-1 px-4 py-1.5 bg-slate-900 text-slate-100 shrink-0 relative z-20"
      >
        {items.map((item) => {
          const Icon = item.icon;
          const active = isItemActive(item, pathname);
          const base = `flex items-center gap-1.5 px-2.5 py-1.5 rounded-md text-xs font-semibold whitespace-nowrap transition ${
            active ? "bg-blue-600 text-white" : "text-slate-200 hover:bg-slate-700 hover:text-white"
          }`;
          if (!item.groups) {
            return (
              <Link key={item.key} href={item.href!} className={base} aria-current={active ? "page" : undefined}>
                <Icon className="w-3.5 h-3.5" />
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
                <Icon className="w-3.5 h-3.5" />
                {item.name}
                <ChevronDown className={`w-3 h-3 transition ${isOpen ? "rotate-180" : ""}`} />
              </button>
              {isOpen && (
                <div
                  role="menu"
                  className={`absolute left-0 top-full mt-1 bg-white text-slate-800 rounded-xl shadow-2xl border border-slate-200 p-3 z-50 ${
                    item.groups.length > 1 ? "w-[720px] grid grid-cols-2 xl:grid-cols-4 xl:w-[960px] gap-4" : "w-60"
                  }`}
                >
                  {item.groups.map((group) => (
                    <div key={group.title}>
                      {item.groups!.length > 1 && (
                        <div className="px-2 pb-1 text-[10px] font-bold uppercase tracking-wider text-slate-400">{group.title}</div>
                      )}
                      {group.links.map((link) => {
                        const linkActive = pathname === link.href;
                        return (
                          <Link
                            key={link.href}
                            href={link.href}
                            role="menuitem"
                            onClick={() => setOpenMenu(null)}
                            className={`flex items-center justify-between gap-2 px-2 py-1.5 rounded-md text-xs ${
                              linkActive ? "bg-blue-50 text-blue-700 font-semibold" : "hover:bg-slate-100"
                            }`}
                          >
                            <span>{link.name}</span>
                            {link.hint && <kbd className="text-[10px] font-mono text-slate-400">{link.hint}</kbd>}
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
          <div className="order-first w-80 max-w-[85vw] h-full bg-white overflow-y-auto shadow-2xl" role="dialog" aria-label="Main menu">
            <div className="flex items-center justify-between px-4 h-14 border-b border-slate-200">
              <span className="font-bold text-sm text-slate-900">Menu</span>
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
                      className={`flex items-center gap-2 px-3 py-2 rounded-lg text-sm font-semibold ${
                        isItemActive(item, pathname) ? "bg-blue-600 text-white" : "text-slate-800 hover:bg-slate-100"
                      }`}
                    >
                      <Icon className="w-4 h-4" />
                      {item.name}
                      {badge(item)}
                    </Link>
                  );
                }
                return (
                  <div key={item.key}>
                    <div className="flex items-center gap-2 px-3 py-1 text-sm font-bold text-slate-900">
                      <Icon className="w-4 h-4" />
                      {item.name}
                    </div>
                    {item.groups.map((group) => (
                      <div key={group.title} className="ml-6 mt-1">
                        {item.groups!.length > 1 && (
                          <div className="px-2 pt-1 text-[10px] font-bold uppercase tracking-wider text-slate-400">{group.title}</div>
                        )}
                        {group.links.map((link) => (
                          <Link
                            key={link.href}
                            href={link.href}
                            onClick={onCloseMobile}
                            className={`block px-2 py-1.5 rounded-md text-xs ${
                              pathname === link.href ? "bg-blue-50 text-blue-700 font-semibold" : "text-slate-700 hover:bg-slate-100"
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
