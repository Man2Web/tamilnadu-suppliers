"use client";

import React, { useMemo, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  BarChart3,
  ChevronRight,
  FolderOpen,
  Home,
  Landmark,
  Package,
  Plus,
  Receipt,
  Search,
  Settings,
  ShoppingBag,
  Wallet,
} from "lucide-react";
import { useAuth } from "@/lib/auth/AuthContext";
import { useAlertCount } from "./TopMenu";

// ============================================================================
// Left sidebar for the owner and accountant (Admin / Super Admin), laid out
// like Zoho Books: Home, Items, Rentals (sales), Purchases, GST, Documents,
// Reports, Settings. Billing staff keep the simple top menu (TopMenu.tsx).
// ============================================================================

type Perm = Parameters<ReturnType<typeof useAuth>["hasPermission"]>[0];
type Icon = React.ComponentType<{ className?: string; strokeWidth?: number }>;

interface SideLink {
  name: string;
  href: string;
  anyOf: string[];
  /** Small "+" beside the link, like Zoho's quick create. */
  create?: { href: string; anyOf: string[]; label: string };
  badge?: "alerts";
  /** Super Admin only (these pages and their APIs refuse every other role, whatever its permissions). */
  superAdminOnly?: boolean;
}

interface SideSection {
  key: string;
  name: string;
  icon: Icon;
  href?: string;
  anyOf?: string[];
  links?: SideLink[];
}

const BILL_VIEW = ["bills:view", "bills:create", "bills:amend"];
const QUOTE_VIEW = ["quotations:view", "quotations:create", "quotations:edit"];

const SECTIONS: SideSection[] = [
  { key: "home", name: "Home", icon: Home, href: "/dashboard", anyOf: [] },
  {
    key: "search",
    name: "Search",
    icon: Search,
    href: "/search",
    anyOf: ["bills:view", "quotations:view", "customers:view", "products:view", "bills:create", "quotations:create"],
  },
  {
    key: "items",
    name: "Items",
    icon: Package,
    links: [
      { name: "Products", href: "/inventory/products", anyOf: ["products:view"] },
      { name: "Stock availability", href: "/inventory/availability", anyOf: ["inventory:availability"] },
      { name: "Stock entry", href: "/inventory/stock-entry", anyOf: ["products:edit", "products:write", "stock:adjust"] },
      { name: "Stock count", href: "/inventory/stock-count", anyOf: ["products:edit", "products:write", "stock:adjust"] },
      { name: "Shortage list", href: "/shortages", anyOf: [...BILL_VIEW, "returns:process"] },
      { name: "Regular customer rates", href: "/customers/rates", anyOf: ["customers:view", "customers:edit"] },
    ],
  },
  {
    key: "rentals",
    name: "Rentals",
    icon: Receipt,
    links: [
      { name: "Customers", href: "/customers", anyOf: ["customers:view"] },
      { name: "Quotations", href: "/quotations", anyOf: QUOTE_VIEW, create: { href: "/quotations/create", anyOf: ["quotations:create"], label: "New quotation" } },
      { name: "Bills", href: "/bills", anyOf: BILL_VIEW, create: { href: "/bills/create", anyOf: ["bills:create"], label: "New bill entry" } },
      { name: "Deliveries due", href: "/alerts", anyOf: [...QUOTE_VIEW, ...BILL_VIEW], badge: "alerts" },
      { name: "Gate passes", href: "/operations/gate-passes", anyOf: ["bills:view"] },
      { name: "Returns and damages", href: "/operations/returns", anyOf: ["returns:process"] },
      { name: "Make bill", href: "/bills/make", anyOf: BILL_VIEW },
      { name: "Payments received", href: "/finance/payments", anyOf: ["payments:record"] },
      { name: "Money to collect", href: "/bills/pending", anyOf: [...BILL_VIEW, "payments:record"] },
      { name: "Finished bills", href: "/bills/finished", anyOf: BILL_VIEW },
      { name: "Cancelled bills", href: "/bills/cancelled", anyOf: BILL_VIEW },
    ],
  },
  {
    key: "purchases",
    name: "Purchases",
    icon: ShoppingBag,
    links: [
      { name: "Vendors", href: "/vendors", anyOf: ["products:view", "products:edit", "inventory:availability"] },
      { name: "Purchase entry", href: "/purchases", anyOf: ["products:view", "products:edit", "inventory:availability"] },
      // Accounts screens: the sidebar is only shown to the owner and admins, who can always use these.
      { name: "Payments made", href: "/purchases/payments", anyOf: [], create: { href: "/purchases/payments?new=1", anyOf: [], label: "Record payment to vendor" } },
      { name: "Expenses", href: "/expenses", anyOf: [], create: { href: "/expenses?new=1", anyOf: [], label: "New expense" } },
    ],
  },
  { key: "banking", name: "Cash and bank", icon: Wallet, href: "/banking", anyOf: [] },
  {
    key: "gst",
    name: "GST",
    icon: Landmark,
    links: [
      { name: "GST search", href: "/gst-search", anyOf: ["customers:view", "customers:create", "quotations:create", "bills:create"] },
      { name: "E-way bills", href: "/eway-bills", anyOf: BILL_VIEW },
    ],
  },
  {
    key: "documents",
    name: "Documents",
    icon: FolderOpen,
    links: [
      { name: "Reprint", href: "/reprint", anyOf: ["bills:pdf", "bills:view", "quotations:pdf", "quotations:view"] },
      { name: "Attachments", href: "/bills/attachments", anyOf: BILL_VIEW },
      { name: "Import old records", href: "/records/import", anyOf: ["bills:create"] },
    ],
  },
  {
    key: "reports",
    name: "Reports",
    icon: BarChart3,
    links: [
      { name: "All reports", href: "/reports", anyOf: ["bills:view"] },
      { name: "Business overview", href: "/overview", anyOf: ["dashboard:view"] },
    ],
  },
  {
    key: "settings",
    name: "Settings",
    icon: Settings,
    links: [
      { name: "Users and access", href: "/admin/users", anyOf: [], superAdminOnly: true },
      { name: "Login activity", href: "/admin/sessions", anyOf: [], superAdminOnly: true },
      { name: "Companies", href: "/companies", anyOf: [], superAdminOnly: true },
      { name: "Financial years", href: "/settings/financial-years", anyOf: ["companies:manage", "bills:view"] },
    ],
  },
];

const OPEN_KEY = "tns.sidebar.open";

function useVisibleSections(): SideSection[] {
  const { hasPermission, isSuperAdmin } = useAuth();
  return useMemo(() => {
    const allowed = (perms?: string[]) => !perms || perms.length === 0 || perms.some((p) => hasPermission(p as Perm));
    return SECTIONS.map((s) => {
      if (!s.links) return allowed(s.anyOf) ? s : null;
      const links = s.links
        .filter((l) => (l.superAdminOnly ? isSuperAdmin : allowed(l.anyOf)))
        .map((l) => (l.create && !allowed(l.create.anyOf) ? { ...l, create: undefined } : l));
      return links.length > 0 ? { ...s, links } : null;
    }).filter(Boolean) as SideSection[];
  }, [hasPermission, isSuperAdmin]);
}

/** The link whose address is the longest match for the page, so /bills/pending lights "Money to collect", not "Bills". */
function activeHref(sections: SideSection[], pathname: string): string | null {
  let best: string | null = null;
  const consider = (href: string) => {
    if (pathname === href || pathname.startsWith(`${href}/`)) {
      if (!best || href.length > best.length) best = href;
    }
  };
  for (const s of sections) {
    if (s.href) consider(s.href);
    s.links?.forEach((l) => consider(l.href));
  }
  // New quotation and new bill pages belong to Quotations and Bills.
  if (pathname.startsWith("/quotations/create")) return "/quotations";
  return best;
}

export default function Sidebar({ mobileOpen, onCloseMobile }: { mobileOpen: boolean; onCloseMobile: () => void }) {
  const pathname = usePathname() || "/";
  const sections = useVisibleSections();
  const active = activeHref(sections, pathname);
  const activeSection = sections.find((s) => s.href === active || s.links?.some((l) => l.href === active))?.key;
  const alertCount = useAlertCount(sections.some((s) => s.links?.some((l) => l.badge === "alerts")));

  // Only rendered in the browser after sign-in is known, so localStorage is safe to read here.
  const [open, setOpen] = useState<Record<string, boolean>>(() => {
    if (typeof window === "undefined") return {};
    try {
      const saved = JSON.parse(localStorage.getItem(OPEN_KEY) || "{}");
      return saved && typeof saved === "object" ? saved : {};
    } catch {
      return {};
    }
  });
  const toggle = (key: string, isOpen: boolean) => {
    setOpen((prev) => {
      const next = { ...prev, [key]: !isOpen };
      try {
        localStorage.setItem(OPEN_KEY, JSON.stringify(next));
      } catch {
        /* private mode */
      }
      return next;
    });
  };

  const nav = (
    <nav aria-label="Main menu" className="flex flex-col gap-1 px-3 py-4">
      {sections.map((s) => {
        const Icon = s.icon;
        if (s.href) {
          const isActive = active === s.href;
          return (
            <Link
              key={s.key}
              href={s.href}
              onClick={onCloseMobile}
              aria-current={isActive ? "page" : undefined}
              className={`flex items-center gap-3 h-9 px-3 rounded-lg text-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-400 ${
                isActive ? "bg-white/10 text-white" : "text-[#c4c8cf] hover:bg-white/5 hover:text-white"
              }`}
            >
              <Icon className="w-[18px] h-[18px] shrink-0" strokeWidth={1.5} />
              <span>{s.name}</span>
            </Link>
          );
        }

        const isOpen = open[s.key] ?? s.key === activeSection;
        const holdsActive = s.key === activeSection;
        return (
          <div key={s.key}>
            <button
              type="button"
              onClick={() => toggle(s.key, isOpen)}
              aria-expanded={isOpen}
              className={`w-full flex items-center gap-3 h-9 px-3 rounded-lg text-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-400 ${
                holdsActive && !isOpen ? "bg-white/10 text-white" : holdsActive ? "text-white" : "text-[#c4c8cf] hover:bg-white/5 hover:text-white"
              }`}
            >
              <Icon className="w-[18px] h-[18px] shrink-0" strokeWidth={1.5} />
              <span className="flex-1 text-left">{s.name}</span>
              <ChevronRight
                className={`w-4 h-4 shrink-0 text-[#7f848d] transition-transform ${isOpen ? "rotate-90" : ""}`}
                strokeWidth={1.5}
              />
            </button>
            {isOpen && (
              <ul className="mt-0.5 mb-1 flex flex-col gap-0.5">
                {s.links!.map((l) => {
                  const isActive = active === l.href;
                  const count = l.badge === "alerts" ? alertCount : 0;
                  return (
                    <li key={l.href} className="group relative">
                      <Link
                        href={l.href}
                        onClick={onCloseMobile}
                        aria-current={isActive ? "page" : undefined}
                        className={`flex items-center h-8 pl-10 pr-2 rounded-md text-[13px] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-400 ${
                          isActive
                            ? "bg-white/10 text-white shadow-[inset_2px_0_0_0_#60a5fa]"
                            : "text-[#a9aeb6] hover:bg-white/5 hover:text-white"
                        } ${l.create ? "pr-9" : ""}`}
                      >
                        <span className="truncate">{l.name}</span>
                        {count > 0 && (
                          <span className="ml-auto min-w-5 h-5 px-1.5 rounded-full bg-rose-600 text-white text-[11px] font-medium tabular-nums flex items-center justify-center">
                            {count > 99 ? "99+" : count}
                          </span>
                        )}
                      </Link>
                      {l.create && (
                        <Link
                          href={l.create.href}
                          onClick={onCloseMobile}
                          title={l.create.label}
                          aria-label={l.create.label}
                          className="absolute right-1.5 top-1 w-6 h-6 rounded-md flex items-center justify-center text-[#a9aeb6] bg-white/5 hover:bg-blue-600 hover:text-white lg:opacity-0 lg:group-hover:opacity-100 focus-visible:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-400 transition"
                        >
                          <Plus className="w-3.5 h-3.5" strokeWidth={2} />
                        </Link>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        );
      })}
    </nav>
  );

  return (
    <>
      {/* Laptops and desktops: always visible */}
      <aside className="hidden lg:flex w-60 shrink-0 flex-col bg-[#1c1f24] overflow-y-auto print:hidden">{nav}</aside>

      {/* Phones and tablets: drawer under the top bar */}
      {mobileOpen && (
        <div className="lg:hidden fixed inset-x-0 top-14 bottom-0 z-40 flex">
          <aside className="w-72 max-w-[85vw] bg-[#1c1f24] overflow-y-auto shadow-xl">{nav}</aside>
          <button type="button" aria-label="Close menu" className="flex-1 bg-black/40" onClick={onCloseMobile} />
        </div>
      )}
    </>
  );
}
