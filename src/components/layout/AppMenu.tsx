"use client";

import React, { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import {
  BarChart3,
  BellRing,
  CheckCircle2,
  ChevronRight,
  FileCheck2,
  FileText,
  FolderOpen,
  Home,
  IndianRupee,
  KeyRound,
  Landmark,
  LogOut,
  MoreHorizontal,
  Package,
  PackageX,
  Plus,
  Printer,
  Receipt,
  ReceiptText,
  Search,
  Settings,
  ShoppingBag,
  User,
  Users,
  Wallet,
  X,
} from "lucide-react";
import { useAuth } from "@/lib/auth/AuthContext";
import { visibleSidebarSections, visibleStaffSections, type SideSectionData } from "./menuLinks";
import { useAlertCount } from "./useAlertCount";
import { useMyShortcuts } from "./useMyShortcuts";
import { NotificationsBell, type Notifications } from "./NotificationsBell";

// ============================================================================
// The frame around every screen, laid out like Geetha Timbers:
//   computer         light side menu with the logo, Search, a red "New bill entry" button and the person at the bottom
//   phone and tablet slim bar at the top, tab bar at the bottom (Home, Quotations, +, Bills, More)
// Owner and staff see their own links (menuLinks.ts); the names are the same as on the pages.
// ============================================================================

type Icon = React.ComponentType<{ className?: string; strokeWidth?: number }>;

const ICONS: Record<string, Icon> = {
  home: Home,
  items: Package,
  rentals: Receipt,
  purchases: ShoppingBag,
  banking: Wallet,
  gst: Landmark,
  documents: FolderOpen,
  reports: BarChart3,
  settings: Settings,
  "bill-entry": ReceiptText,
  "make-bill": FileCheck2,
  quotations: FileText,
  alerts: BellRing,
  reprint: Printer,
  finished: CheckCircle2,
  pending: Wallet,
  shortage: PackageX,
  account: IndianRupee,
  "home-Stock and purchase": Package,
  "home-Customers and GST": Users,
  "home-Settings": Settings,
};
const iconFor = (key: string): Icon => ICONS[key] || FolderOpen;

const OPEN_KEY = "tns.sidebar.open";

/** This person's menu. "Search" is the box at the top, so it is not repeated in the list. */
export function useMenu() {
  const { hasPermission, isSuperAdmin, isAdmin } = useAuth();
  return useMemo(() => {
    const allow = (p: string) => hasPermission(p);
    const all: SideSectionData[] = isAdmin ? visibleSidebarSections(allow, isSuperAdmin) : visibleStaffSections(allow);
    return {
      sections: all.filter((s) => s.key !== "search"),
      canSearch: all.some((s) => s.key === "search"),
      canQuote: hasPermission("quotations:create"),
      canBill: hasPermission("bills:create"),
      canPay: hasPermission("payments:record"),
    };
  }, [hasPermission, isSuperAdmin, isAdmin]);
}

/** The link whose address is the longest match for the page, so /bills/pending lights "Money to collect", not "Bills". */
export function activeHref(sections: SideSectionData[], pathname: string): string | null {
  // New quotation and new bill pages belong to Quotations and Bills
  const path = pathname.startsWith("/quotations/create") ? "/quotations" : pathname;
  let best: string | null = null;
  const consider = (href: string) => {
    if ((path === href || path.startsWith(`${href}/`)) && (!best || href.length > best.length)) best = href;
  };
  for (const s of sections) {
    if (s.href) consider(s.href);
    s.links?.forEach((l) => consider(l.href));
  }
  return best;
}

const roleName = (isSuperAdmin: boolean, role?: string) => (isSuperAdmin ? "Owner" : role === "ADMIN" ? "Admin" : "Staff");

function CountBadge({ n }: { n: number }) {
  if (n <= 0) return null;
  return (
    <span className="ml-auto min-w-5 h-5 px-1.5 rounded-full bg-[var(--brand)] text-white text-2xs font-semibold tabular-nums flex items-center justify-center">
      {n > 99 ? "99+" : n}
    </span>
  );
}

function Avatar({ name }: { name?: string }) {
  const initials = (name || "?")
    .split(" ")
    .filter(Boolean)
    .map((n) => n[0])
    .join("")
    .slice(0, 2)
    .toUpperCase();
  return (
    <span aria-hidden className="w-8 h-8 rounded-full bg-gradient-to-b from-[#6b6a6d] to-[#414042] text-white text-xs font-semibold flex items-center justify-center shrink-0">
      {initials}
    </span>
  );
}

export function Brand({ compact = false }: { compact?: boolean }) {
  return (
    <span className="flex items-center gap-2.5 min-w-0">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src="/brand/mark.png" alt="" width={compact ? 34 : 46} height={compact ? 30 : 40} className={compact ? "h-[30px] w-auto shrink-0" : "h-10 w-auto shrink-0"} />
      <span className={`font-bold tracking-tight text-[#414042] leading-tight ${compact ? "text-base truncate" : "text-[15px]"}`}>Tamilnadu Suppliers</span>
    </span>
  );
}

// ---------------------------------------------------------------------------
// Computer: side menu
// ---------------------------------------------------------------------------

export function SideMenu({ notifications }: { notifications: Notifications }) {
  const pathname = usePathname() || "/";
  const router = useRouter();
  const { currentUser, isSuperAdmin, logout } = useAuth();
  const { sections, canSearch, canQuote, canBill } = useMenu();
  const { hint } = useMyShortcuts();
  const active = activeHref(sections, pathname);
  const activeSection = sections.find((s) => s.href === active || s.links?.some((l) => l.href === active))?.key;
  const alertCount = useAlertCount(sections.some((s) => s.badge === "alerts" || s.links?.some((l) => l.badge === "alerts")));
  const [find, setFind] = useState("");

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
  const toggle = (key: string, isOpen: boolean) =>
    setOpen((prev) => {
      const next = { ...prev, [key]: !isOpen };
      try {
        localStorage.setItem(OPEN_KEY, JSON.stringify(next));
      } catch {
        /* private mode */
      }
      return next;
    });

  const row = "w-full flex items-center gap-2.5 h-9 px-2.5 rounded-lg text-sm transition-colors";
  const quoteKeys = hint("/quotations/create");
  const billKeys = hint("/bills/create");

  return (
    <aside className="hidden lg:flex w-60 shrink-0 flex-col sticky top-0 h-dvh bg-[#f7f7f9] border-r border-[var(--hairline)] print:hidden">
      <div className="px-3 pt-4 pb-3 flex items-center gap-1">
        <Link href="/dashboard" className="flex-1 min-w-0 rounded-lg p-1 hover:bg-black/5">
          <Brand />
        </Link>
        <NotificationsBell notifications={notifications} align="left" />
      </div>

      <div className="px-3 pb-3 space-y-2">
        {canSearch && (
          <form
            role="search"
            onSubmit={(e) => {
              e.preventDefault();
              router.push(find.trim() ? `/search?q=${encodeURIComponent(find.trim())}` : "/search");
            }}
            className="relative"
          >
            <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-500 pointer-events-none" strokeWidth={1.75} />
            <input
              type="search"
              value={find}
              onChange={(e) => setFind(e.target.value)}
              placeholder="Search"
              aria-label="Search bills, customers and items"
              className="w-full h-9 pl-8 pr-2.5 rounded-lg border border-transparent bg-white text-sm text-slate-900 [&::-webkit-search-cancel-button]:hidden"
            />
          </form>
        )}
        {canBill && (
          <Link href="/bills/create" className="flex items-center justify-center gap-1.5 h-10 rounded-lg bg-blue-700 hover:bg-blue-800 text-white text-sm font-semibold">
            <Plus className="w-4 h-4" strokeWidth={2.25} /> New bill entry
            {billKeys && <kbd className="ml-1 text-2xs font-normal text-white/80">{billKeys}</kbd>}
          </Link>
        )}
        {canQuote && (
          <Link href="/quotations/create" className="flex items-center justify-center gap-1.5 h-10 rounded-lg bg-black/5 hover:bg-black/10 text-slate-900 text-sm font-semibold">
            <Plus className="w-4 h-4" strokeWidth={2.25} /> New quotation
            {quoteKeys && <kbd className="ml-1 text-2xs font-normal text-slate-500">{quoteKeys}</kbd>}
          </Link>
        )}
      </div>

      <nav aria-label="Main menu" className="flex-1 min-h-0 overflow-y-auto overscroll-contain px-3 pb-4 space-y-px">
        {sections.map((s) => {
          const Icon = iconFor(s.key);
          const holdsActive = s.key === activeSection;
          if (s.href) {
            return (
              <Link
                key={s.key}
                href={s.href}
                aria-current={holdsActive ? "page" : undefined}
                className={`${row} ${holdsActive ? "bg-black/[0.07] text-slate-900 font-semibold" : "text-slate-700 hover:bg-black/5"}`}
              >
                <Icon className={`w-[18px] h-[18px] shrink-0 ${holdsActive ? "text-blue-700" : "text-slate-500"}`} strokeWidth={1.75} />
                <span className="truncate">{s.name}</span>
                {s.badge === "alerts" && <CountBadge n={alertCount} />}
              </Link>
            );
          }
          const isOpen = open[s.key] ?? holdsActive;
          return (
            <div key={s.key}>
              <button
                type="button"
                onClick={() => toggle(s.key, isOpen)}
                aria-expanded={isOpen}
                className={`${row} ${holdsActive && !isOpen ? "bg-black/[0.07] text-slate-900 font-semibold" : holdsActive ? "text-slate-900 font-semibold" : "text-slate-700 hover:bg-black/5"}`}
              >
                <Icon className={`w-[18px] h-[18px] shrink-0 ${holdsActive ? "text-blue-700" : "text-slate-500"}`} strokeWidth={1.75} />
                <span className="flex-1 text-left truncate">{s.name}</span>
                <ChevronRight className={`w-4 h-4 shrink-0 text-slate-400 transition-transform ${isOpen ? "rotate-90" : ""}`} strokeWidth={1.75} />
              </button>
              {isOpen && (
                <ul className="mt-px mb-1.5 space-y-px">
                  {s.links!.map((l) => {
                    const on = active === l.href;
                    return (
                      <li key={l.href} className="group relative">
                        <Link
                          href={l.href}
                          aria-current={on ? "page" : undefined}
                          className={`flex items-center h-8 pl-[2.375rem] pr-2 rounded-lg text-sm transition-colors ${
                            on ? "bg-black/[0.07] text-slate-900 font-semibold" : "text-slate-600 hover:bg-black/5 hover:text-slate-900"
                          } ${l.create ? "pr-9" : ""}`}
                        >
                          <span className="truncate">{l.name}</span>
                          {l.badge === "alerts" && <CountBadge n={alertCount} />}
                        </Link>
                        {l.create && (
                          <Link
                            href={l.create.href}
                            title={l.create.label}
                            aria-label={l.create.label}
                            className="absolute right-1 top-1 w-6 h-6 rounded-md flex items-center justify-center text-slate-500 hover:bg-blue-700 hover:text-white opacity-0 group-hover:opacity-100 focus-visible:opacity-100"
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

      {currentUser && (
        <div className="border-t border-[var(--hairline)] p-3 flex items-center gap-1">
          <Link href="/my-account" title="My account" className="flex-1 min-w-0 flex items-center gap-2.5 p-1 rounded-lg hover:bg-black/5">
            <Avatar name={currentUser.name} />
            <span className="min-w-0">
              <span className="block text-sm font-medium text-slate-900 truncate leading-tight">{currentUser.name}</span>
              <span className="block text-2xs text-slate-500 leading-tight">{roleName(isSuperAdmin, currentUser.role)}</span>
            </span>
          </Link>
          <button
            type="button"
            id="menu-logout-button"
            onClick={() => logout()}
            aria-label="Sign out"
            title="Sign out"
            className="w-9 h-9 shrink-0 rounded-lg flex items-center justify-center text-slate-500 hover:bg-black/5 hover:text-slate-900"
          >
            <LogOut className="w-[18px] h-[18px]" strokeWidth={1.75} />
          </button>
        </div>
      )}
    </aside>
  );
}

// ---------------------------------------------------------------------------
// Phone and tablet: top bar, tab bar, "+" and "More"
// ---------------------------------------------------------------------------

export function TopBar({ notifications }: { notifications: Notifications }) {
  const { currentUser } = useAuth();
  const { canSearch } = useMenu();
  const iconButton = "w-11 h-11 rounded-full flex items-center justify-center text-slate-600 active:bg-black/5";
  return (
    <header className="material-bar lg:hidden sticky top-0 z-30 border-b border-[var(--hairline)] pt-[env(safe-area-inset-top)] print:hidden">
      <div className="h-[3.25rem] pl-4 pr-1.5 flex items-center gap-0.5">
        <Link href="/dashboard" className="flex-1 min-w-0 flex items-center min-h-11">
          <Brand compact />
        </Link>
        {canSearch && (
          <Link href="/search" aria-label="Search" className={iconButton}>
            <Search className="w-[22px] h-[22px]" strokeWidth={1.75} />
          </Link>
        )}
        <NotificationsBell notifications={notifications} align="right" />
        {currentUser && (
          <Link href="/my-account" aria-label="My account" className="w-11 h-11 flex items-center justify-center">
            <Avatar name={currentUser.name} />
          </Link>
        )}
      </div>
    </header>
  );
}

/** Screens with their own bar at the bottom (new bill, new quotation) hide the tab bar, like the compose screens of a phone app. */
export const isComposing = (pathname: string) => /^\/(bills|quotations)\/create$/.test(pathname);

export function TabBar() {
  const pathname = usePathname() || "/";
  const menu = useMenu();
  const [sheet, setSheet] = useState<{ kind: "new" | "more"; path: string } | null>(null);
  // A sheet belongs to the page it was opened on, so it closes by itself after going somewhere
  const open = sheet && sheet.path === pathname ? sheet.kind : null;
  const show = (kind: "new" | "more") => setSheet(open === kind ? null : { kind, path: pathname });
  const close = () => setSheet(null);

  const links = menu.sections.flatMap((s) => (s.href ? [s.href] : (s.links || []).map((l) => l.href)));
  const active = activeHref(menu.sections, pathname);
  const tabs = [
    { href: "/dashboard", label: "Home", icon: Home, on: active === "/dashboard" },
    { href: "/quotations", label: "Quotations", icon: FileText, on: active === "/quotations" },
    { href: "/bills", label: "Bills", icon: ReceiptText, on: active === "/bills" || /^\/bills\/[0-9a-f-]{20,}/.test(pathname) },
  ].filter((t) => t.href === "/dashboard" || links.includes(t.href));
  const actions = [
    menu.canBill && { href: "/bills/create", label: "New bill entry", icon: ReceiptText },
    menu.canQuote && { href: "/quotations/create", label: "New quotation", icon: FileText },
    menu.canPay && { href: "/finance/payments", label: "Take payment", icon: IndianRupee },
  ].filter(Boolean) as { href: string; label: string; icon: Icon }[];

  if (isComposing(pathname)) return null;

  const tab = "w-full min-w-0 h-14 flex flex-col items-center justify-center gap-0.5 text-2xs font-medium tracking-tight";
  const moreOn = open === "more" || (!open && !tabs.some((t) => t.on));
  const [home, ...rest] = tabs;
  const quote = rest.find((t) => t.href === "/quotations");
  const bills = rest.find((t) => t.href === "/bills");
  const tabLink = (t: (typeof tabs)[number]) => (
    <Link key={t.href} href={t.href} onClick={close} aria-current={t.on ? "page" : undefined} className={`${tab} ${t.on && !open ? "text-blue-700" : "text-slate-500"}`}>
      <t.icon className="w-6 h-6" strokeWidth={t.on && !open ? 2.1 : 1.75} />
      {t.label}
    </Link>
  );

  return (
    <>
      <nav aria-label="Main" className="material-bar lg:hidden fixed inset-x-0 bottom-0 z-40 border-t border-[var(--hairline)] pb-[env(safe-area-inset-bottom)] print:hidden">
        <div className="mx-auto max-w-2xl grid grid-flow-col auto-cols-fr items-center">
          {tabLink(home)}
          {quote && tabLink(quote)}
          {actions.length > 0 && (
            <button type="button" onClick={() => show("new")} aria-label="New bill, quotation or payment" aria-expanded={open === "new"} className="h-14 flex items-center justify-center">
              <span className={`w-11 h-11 rounded-full bg-blue-700 text-white flex items-center justify-center transition-transform ${open === "new" ? "rotate-45" : ""}`}>
                <Plus className="w-6 h-6" strokeWidth={2.25} />
              </span>
            </button>
          )}
          {bills && tabLink(bills)}
          <button type="button" onClick={() => show("more")} aria-expanded={open === "more"} className={`${tab} ${moreOn ? "text-blue-700" : "text-slate-500"}`}>
            <MoreHorizontal className="w-6 h-6" strokeWidth={moreOn ? 2.1 : 1.75} />
            More
          </button>
        </div>
      </nav>

      {open === "new" && (
        <Sheet label="Make new" onClose={close}>
          <ul className="p-2">
            {actions.map((a) => (
              <li key={a.href}>
                <Link href={a.href} onClick={close} className="flex items-center gap-3.5 min-h-14 px-3 rounded-xl text-[17px] font-medium text-slate-900 active:bg-black/5">
                  <span className="w-10 h-10 rounded-xl bg-slate-100 text-blue-700 flex items-center justify-center">
                    <a.icon className="w-5 h-5" strokeWidth={1.75} />
                  </span>
                  {a.label}
                </Link>
              </li>
            ))}
          </ul>
        </Sheet>
      )}
      {open === "more" && <MoreMenu onClose={close} />}
    </>
  );
}

/** A panel that comes up from the bottom, above the tab bar. */
function Sheet({ label, onClose, children }: { label: string; onClose: () => void; children: React.ReactNode }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);
  return (
    <div role="dialog" aria-modal="true" aria-label={label} className="lg:hidden fixed inset-0 z-[35] bg-black/40 flex items-end justify-center" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div className="w-full max-w-2xl bg-white rounded-t-2xl mb-[var(--tab-bar)] max-h-[calc(100dvh-var(--tab-bar)-3rem)] overflow-y-auto overscroll-contain">{children}</div>
    </div>
  );
}

function MoreMenu({ onClose }: { onClose: () => void }) {
  const pathname = usePathname() || "/";
  const { currentUser, isSuperAdmin, logout } = useAuth();
  const { sections } = useMenu();
  const alertCount = useAlertCount(sections.some((s) => s.badge === "alerts" || s.links?.some((l) => l.badge === "alerts")));
  const active = activeHref(sections, pathname);
  useEffect(() => {
    const before = document.documentElement.style.overflow;
    document.documentElement.style.overflow = "hidden";
    return () => {
      document.documentElement.style.overflow = before;
    };
  }, []);

  // Single links stand together in one card; each group gets its own card, like the settings of a phone
  const single = sections.filter((s) => s.href);
  const groups = sections.filter((s) => !s.href);
  const rowCls = "relative flex items-center gap-3 min-h-12 px-4 text-base text-slate-900 active:bg-black/5 after:absolute after:left-4 after:right-0 after:bottom-0 after:h-px after:bg-[var(--hairline)] last:after:hidden";
  const card = "bg-white rounded-xl overflow-hidden shadow-[var(--shadow-card)]";

  return (
    <div role="dialog" aria-modal="true" aria-label="Menu" className="lg:hidden fixed inset-x-0 top-0 bottom-[var(--tab-bar)] z-[35] bg-[var(--page)] overflow-y-auto overscroll-contain pt-[env(safe-area-inset-top)]">
      <div className="mx-auto max-w-2xl px-4 pb-8">
        <div className="flex items-center justify-between pt-4 pb-4">
          <h2 className="text-[26px] font-bold tracking-tight text-slate-900">Menu</h2>
          <button type="button" onClick={onClose} aria-label="Close menu" className="w-11 h-11 -mr-2 rounded-full flex items-center justify-center text-slate-600">
            <X className="w-6 h-6" strokeWidth={1.75} />
          </button>
        </div>

        <div className="space-y-5">
          <div className={card}>
            {single.map((s) => {
              const Icon = iconFor(s.key);
              return (
                <Link key={s.key} href={s.href!} onClick={onClose} className={`${rowCls} ${active === s.href ? "font-semibold" : ""}`}>
                  <Icon className={`w-5 h-5 shrink-0 ${active === s.href ? "text-blue-700" : "text-slate-500"}`} strokeWidth={1.75} />
                  <span className="flex-1">{s.name}</span>
                  {s.badge === "alerts" && <CountBadge n={alertCount} />}
                  <ChevronRight className="w-4 h-4 text-slate-400" />
                </Link>
              );
            })}
          </div>

          {groups.map((s) => (
            <section key={s.key}>
              <h3 className="px-4 mb-1.5 text-xs font-semibold text-slate-500">{s.name}</h3>
              <div className={card}>
                {s.links!.map((l) => (
                  <Link key={l.href} href={l.href} onClick={onClose} className={`${rowCls} ${active === l.href ? "font-semibold text-blue-700" : ""}`}>
                    <span className="flex-1">{l.name}</span>
                    {l.badge === "alerts" && <CountBadge n={alertCount} />}
                    <ChevronRight className="w-4 h-4 text-slate-400" />
                  </Link>
                ))}
              </div>
            </section>
          ))}

          {currentUser && (
            <section>
              <h3 className="px-4 mb-1.5 text-xs font-semibold text-slate-500">
                {currentUser.name} · {roleName(isSuperAdmin, currentUser.role)}
              </h3>
              <div className={card}>
                <Link href="/my-account" onClick={onClose} className={rowCls}>
                  <User className="w-5 h-5 text-slate-500" strokeWidth={1.75} />
                  <span className="flex-1">My account</span>
                  <ChevronRight className="w-4 h-4 text-slate-400" />
                </Link>
                <Link href="/change-password" onClick={onClose} className={rowCls}>
                  <KeyRound className="w-5 h-5 text-slate-500" strokeWidth={1.75} />
                  <span className="flex-1">Change password</span>
                  <ChevronRight className="w-4 h-4 text-slate-400" />
                </Link>
                <button type="button" onClick={() => logout()} className={`${rowCls} w-full text-left`}>
                  <LogOut className="w-5 h-5 text-slate-500" strokeWidth={1.75} />
                  <span className="flex-1">Sign out</span>
                </button>
              </div>
            </section>
          )}
        </div>
      </div>
    </div>
  );
}
