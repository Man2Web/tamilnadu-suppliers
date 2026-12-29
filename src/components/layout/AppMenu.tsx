"use client";

import React, { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import {
  BarChart3,
  ChevronRight,
  FileText,
  FolderOpen,
  Home,
  IndianRupee,
  KeyRound,
  LogOut,
  MoreHorizontal,
  Package,
  Plus,
  ReceiptText,
  Search,
  Settings,
  Truck,
  User,
  Users,
  Wallet,
  X,
  Keyboard,
} from "lucide-react";
import { useAuth } from "@/lib/auth/AuthContext";
import { canSearch as maySearch, tabsOf, visibleMenu, type MenuSection } from "./menuLinks";
import { useCompany } from "@/components/company/CompanyContext";
import { CompanyMark, CompanySwitcher } from "@/components/company/CompanySwitcher";
import { isComposing } from "./composing";
import { useAlertCount } from "./useAlertCount";
import { useMyShortcuts } from "./useMyShortcuts";
import { NotificationsBell, type Notifications } from "./NotificationsBell";

// ============================================================================
// The frame around every screen, laid out like Zoho Books, in the logo's charcoal and red:
//   computer         charcoal side menu with ten words; bar at the top with search, New quotation and New bill
//   phone and tablet slim bar at the top, tab bar at the bottom (Home, Quotations, +, Bills, More)
// The pages inside a menu word are tabs at the top of the screen (SectionTabs).
// ============================================================================

type Icon = React.ComponentType<{ className?: string; strokeWidth?: number }>;

const ICONS: Record<string, Icon> = {
  home: Home,
  quotations: FileText,
  bills: ReceiptText,
  goods: Truck,
  stock: Package,
  customers: Users,
  payments: IndianRupee,
  expenses: Wallet,
  reports: BarChart3,
  settings: Settings,
};
const iconFor = (key: string): Icon => ICONS[key] || FolderOpen;

export function useMenu() {
  const { hasPermission, isSuperAdmin, isAdmin } = useAuth();
  return useMemo(() => {
    const account = { isAdmin, isSuperAdmin, hasPermission: (p: string) => hasPermission(p) };
    return {
      sections: visibleMenu(account),
      canSearch: maySearch(account),
      canQuote: hasPermission("quotations:create"),
      canBill: hasPermission("bills:create"),
      canPay: hasPermission("payments:record"),
    };
  }, [hasPermission, isSuperAdmin, isAdmin]);
}

/** The menu word a page belongs to: the longest address that fits, so /bills/pending is Payments and not Bills. */
export function sectionOf(sections: MenuSection[], pathname: string): { section: MenuSection; href: string } | null {
  let best: { section: MenuSection; href: string } | null = null;
  for (const section of sections) {
    for (const l of section.links) {
      if (l.href.includes("?")) continue;
      if ((pathname === l.href || pathname.startsWith(`${l.href}/`)) && (!best || l.href.length > best.href.length)) best = { section, href: l.href };
    }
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
    <span aria-hidden className="w-8 h-8 rounded-full bg-[#414042] text-white text-xs font-semibold flex items-center justify-center shrink-0">
      {initials}
    </span>
  );
}

/** The logo and name of the company being worked in. */
function Brand({ compact = false }: { compact?: boolean }) {
  const { current } = useCompany();
  return (
    <span className="flex items-center gap-2.5 min-w-0">
      <CompanyMark company={current} className={compact ? "h-[30px] w-auto shrink-0" : "h-9 w-auto shrink-0"} />
      <span className={`font-bold tracking-tight text-[#414042] leading-tight ${compact ? "text-base truncate" : "text-sm line-clamp-2"}`}>{current?.name || "Tamilnadu Suppliers"}</span>
    </span>
  );
}

/** The top of the menu: with two companies or more it switches between them, with one it opens Home. */
function BrandButton({ compact = false }: { compact?: boolean }) {
  const { companies } = useCompany();
  if (companies.length > 1) {
    return (
      <CompanySwitcher className={compact ? "min-h-11 pr-1 rounded-lg" : "h-11 px-1.5 rounded-lg hover:bg-black/5"}>
        <Brand compact={compact} />
      </CompanySwitcher>
    );
  }
  return (
    <Link href="/dashboard" className="flex-1 min-w-0 flex items-center min-h-11">
      <Brand compact={compact} />
    </Link>
  );
}

// ---------------------------------------------------------------------------
// Computer: side menu
// ---------------------------------------------------------------------------

export function SideMenu({ onKeys }: { onKeys: () => void }) {
  const pathname = usePathname() || "/";
  const { sections } = useMenu();
  const here = sectionOf(sections, pathname)?.section.key;
  const alertCount = useAlertCount(sections.some((s) => s.badge === "alerts"));

  return (
    <aside className="hidden lg:flex w-64 shrink-0 flex-col sticky top-0 h-dvh bg-[var(--menu)] print:hidden">
      <div className="h-14 shrink-0 px-2 flex items-center bg-white border-b border-r border-[var(--hairline)]">
        <BrandButton />
      </div>
      <nav aria-label="Main menu" className="flex-1 min-h-0 overflow-y-auto overscroll-contain px-2 py-3 space-y-0.5">
        {sections.map((s, i) => {
          const Icon = iconFor(s.key);
          const on = s.key === here;
          // Alt + this number opens it (src/lib/utils/pageKeys.ts)
          const menuKey = i < 10 ? String((i + 1) % 10) : undefined;
          return (
            <Link
              key={s.key}
              href={tabsOf(s)[0].href}
              data-menu-key={menuKey}
              title={menuKey && `Alt + ${menuKey}`}
              aria-current={on ? "page" : undefined}
              className={`flex items-center gap-2.5 h-10 px-3 rounded-lg text-[15px] transition-colors ${on ? "bg-[var(--color-blue-700)] text-white font-semibold" : "text-white/80 hover:bg-white/10 hover:text-white"}`}
            >
              <Icon className="w-[18px] h-[18px] shrink-0" strokeWidth={1.75} />
              <span className="truncate">{s.name}</span>
              {s.badge === "alerts" && <CountBadge n={alertCount} />}
              {menuKey && <span aria-hidden="true" className={`hidden pointer-fine:inline text-xs font-normal tabular-nums opacity-60 ${s.badge === "alerts" && alertCount ? "" : "ml-auto"}`}>{menuKey}</span>}
            </Link>
          );
        })}
      </nav>
      <button type="button" onClick={onKeys} className="hidden pointer-fine:flex shrink-0 items-center gap-2.5 h-11 mx-2 mb-2 px-3 rounded-lg text-[15px] text-white/80 hover:bg-white/10 hover:text-white">
        <Keyboard className="w-[18px] h-[18px] shrink-0" strokeWidth={1.75} />
        Keyboard keys
        <span aria-hidden="true" className="ml-auto text-xs opacity-60">?</span>
      </button>
    </aside>
  );
}

/** The pages inside the open menu word. Not shown on a page inside a page (one bill, one customer). */
export function SectionTabs() {
  const pathname = usePathname() || "/";
  const { sections } = useMenu();
  const here = sectionOf(sections, pathname);
  const tabs = here ? tabsOf(here.section) : [];
  if (!here || here.section.noTabs || tabs.length < 2 || !tabs.some((t) => t.href === pathname)) return null;
  return (
    <nav aria-label={`${here.section.name} pages`} className="bg-white border-b border-[var(--hairline)] print:hidden">
      <div className="flex gap-1 overflow-x-auto overscroll-x-contain px-3 md:px-5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
        {tabs.map((t) => (
          <Link
            key={t.href}
            href={t.href}
            aria-current={t.href === pathname ? "page" : undefined}
            ref={t.href === pathname ? (el) => el?.scrollIntoView({ block: "nearest", inline: "center" }) : undefined}
            className={`shrink-0 h-11 px-3 inline-flex items-center border-b-2 text-[15px] whitespace-nowrap ${
              t.href === pathname ? "border-[var(--brand)] text-slate-900 font-semibold" : "border-transparent text-slate-600 hover:text-slate-900"
            }`}
          >
            {t.name}
          </Link>
        ))}
      </div>
    </nav>
  );
}

// ---------------------------------------------------------------------------
// The bar at the top; phone and tablet: tab bar, "+" and "More"
// ---------------------------------------------------------------------------

export function TopBar({ notifications }: { notifications: Notifications }) {
  const router = useRouter();
  const { currentUser, isSuperAdmin, logout } = useAuth();
  const { canSearch, canQuote, canBill } = useMenu();
  const { hint } = useMyShortcuts();
  const [find, setFind] = useState("");
  const iconButton = "w-11 h-11 rounded-full flex items-center justify-center text-slate-600 active:bg-black/5";
  return (
    <header className="sticky top-0 z-30 bg-white border-b border-[var(--hairline)] pt-[env(safe-area-inset-top)] print:hidden">
      <div className="lg:hidden h-[3.25rem] pl-4 pr-1.5 flex items-center gap-0.5">
        <div className="flex-1 min-w-0 flex">
          <BrandButton compact />
        </div>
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

      <div className="max-lg:hidden h-14 px-6 flex items-center gap-2.5">
        <div className="flex-1 min-w-0">
          {canSearch && (
            <form
              role="search"
              onSubmit={(e) => {
                e.preventDefault();
                router.push(find.trim() ? `/search?q=${encodeURIComponent(find.trim())}` : "/search");
              }}
              className="relative max-w-md"
            >
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-500 pointer-events-none" strokeWidth={1.75} />
              <input
                type="search"
                value={find}
                onChange={(e) => setFind(e.target.value)}
                placeholder="Find a bill, customer, phone or item"
                aria-label="Search bills, customers and items"
                className="w-full h-9 pl-9 pr-2.5 rounded-lg border border-transparent bg-slate-100 text-[15px] text-slate-900 focus:bg-white [&::-webkit-search-cancel-button]:hidden"
              />
            </form>
          )}
        </div>
        {canQuote && (
          <Link href="/quotations/create" title={hint("/quotations/create") || undefined} className="h-9 px-3.5 inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-900 text-[15px] font-semibold">
            <Plus className="w-4 h-4" strokeWidth={2.25} /> New quotation
          </Link>
        )}
        {canBill && (
          <Link href="/bills/create" title={hint("/bills/create") || undefined} className="h-9 px-3.5 inline-flex items-center gap-1.5 rounded-lg bg-blue-700 hover:bg-blue-800 text-white text-[15px] font-semibold">
            <Plus className="w-4 h-4" strokeWidth={2.25} /> New bill
          </Link>
        )}
        <NotificationsBell notifications={notifications} align="right" />
        {currentUser && (
          <Link href="/my-account" title="My account" className="flex items-center gap-2 p-1 rounded-lg hover:bg-black/5">
            <Avatar name={currentUser.name} />
            <span className="max-xl:hidden max-w-36">
              <span className="block text-sm font-medium text-slate-900 truncate leading-tight">{currentUser.name}</span>
              <span className="block text-2xs text-slate-500 leading-tight">{roleName(isSuperAdmin, currentUser.role)}</span>
            </span>
          </Link>
        )}
        <button type="button" id="menu-logout-button" onClick={() => logout()} aria-label="Sign out" title="Sign out" className="w-9 h-9 shrink-0 rounded-lg flex items-center justify-center text-slate-500 hover:bg-black/5 hover:text-slate-900">
          <LogOut className="w-[18px] h-[18px]" strokeWidth={1.75} />
        </button>
      </div>
    </header>
  );
}

export function TabBar() {
  const pathname = usePathname() || "/";
  const menu = useMenu();
  const [sheet, setSheet] = useState<{ kind: "new" | "more"; path: string } | null>(null);
  // A sheet belongs to the page it was opened on, so it closes by itself after going somewhere
  const open = sheet && sheet.path === pathname ? sheet.kind : null;
  const show = (kind: "new" | "more") => setSheet(open === kind ? null : { kind, path: pathname });
  const close = () => setSheet(null);

  const here = sectionOf(menu.sections, pathname)?.section.key;
  const tabs = menu.sections.filter((s) => ["home", "quotations", "bills"].includes(s.key)).map((s) => ({ href: tabsOf(s)[0].href, label: s.name, icon: iconFor(s.key), on: s.key === here }));
  const actions = [
    menu.canBill && { href: "/bills/create", label: "New bill", icon: ReceiptText },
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
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.preventDefault();
      onClose();
    };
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
  const { current, companies } = useCompany();
  const alertCount = useAlertCount(sections.some((s) => s.badge === "alerts"));
  const here = sectionOf(sections, pathname)?.href;
  useEffect(() => {
    const before = document.documentElement.style.overflow;
    document.documentElement.style.overflow = "hidden";
    return () => {
      document.documentElement.style.overflow = before;
    };
  }, []);

  // A word with one page is a row of the first card; a word with more pages gets its own card, like the settings of a phone
  const single = sections.filter((s) => tabsOf(s).length === 1 || s.noTabs);
  const groups = sections.filter((s) => !single.includes(s));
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
          {companies.length > 1 && current && (
            <section>
              <h3 className="px-4 mb-1.5 text-xs font-semibold text-slate-500">Company</h3>
              <div className="bg-white rounded-xl shadow-[var(--shadow-card)]">
                <CompanySwitcher className="min-h-12 px-4 rounded-xl" panelClass="w-full! max-w-full!">
                  <span className="block truncate text-base font-medium text-slate-900">{current.name}</span>
                </CompanySwitcher>
              </div>
            </section>
          )}
          <div className={card}>
            {single.map((s) => {
              const Icon = iconFor(s.key);
              const href = tabsOf(s)[0].href;
              return (
                <Link key={s.key} href={href} onClick={onClose} className={`${rowCls} ${here === href ? "font-semibold" : ""}`}>
                  <Icon className={`w-5 h-5 shrink-0 ${here === href ? "text-blue-700" : "text-slate-500"}`} strokeWidth={1.75} />
                  <span className="flex-1">{s.name}</span>
                  <ChevronRight className="w-4 h-4 text-slate-400" />
                </Link>
              );
            })}
          </div>

          {groups.map((s) => (
            <section key={s.key}>
              <h3 className="px-4 mb-1.5 text-xs font-semibold text-slate-500">{s.name}</h3>
              <div className={card}>
                {tabsOf(s).map((l, i) => (
                  <Link key={l.href} href={l.href} onClick={onClose} className={`${rowCls} ${here === l.href ? "font-semibold text-blue-700" : ""}`}>
                    <span className="flex-1">{l.name}</span>
                    {i === 0 && s.badge === "alerts" && <CountBadge n={alertCount} />}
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
