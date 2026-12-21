"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  ArrowRight,
  BellRing,
  CheckCircle2,
  ClipboardList,
  ClipboardPlus,
  FileCheck2,
  FilePlus2,
  IndianRupee,
  PackageX,
  Printer,
  Search,
  Wallet,
} from "lucide-react";
import { useAuth } from "@/lib/auth/AuthContext";
import { useMyShortcuts } from "@/components/layout/useMyShortcuts";
import BooksHome from "@/components/books/BooksHome";

// ============================================================================
// Home: big buttons for the four steps of the shop's work, in order:
//   1 New quotation -> 2 Bill entry (goods go out) -> 3 Make bill (goods come back) -> 4 Take payment
// plus today's deliveries. Business figures live on /overview.
// ============================================================================

type Perm = Parameters<ReturnType<typeof useAuth>["hasPermission"]>[0];

const BILL_VIEW: Perm[] = ["bills:view", "bills:create", "bills:amend"];
const QUOTE_VIEW: Perm[] = ["quotations:view", "quotations:create", "quotations:edit"];

interface DeliveryRow {
  kind: "ORDER" | "BILL";
  id: string;
  number: string;
  customerName: string;
  customerPhone?: string | null;
  placeOfSupply?: string | null;
  deliveryDate: string;
  deliveryTime?: string | null;
  daysAway: number;
  href: string;
}

const timeLabel = (t?: string | null) => {
  if (!t) return "Any time";
  const [h, m] = t.split(":").map(Number);
  if (Number.isNaN(h)) return t;
  const suffix = h >= 12 ? "pm" : "am";
  const hour = h % 12 === 0 ? 12 : h % 12;
  return `${hour}:${String(m || 0).padStart(2, "0")} ${suffix}`;
};

function StepTile({
  step,
  title,
  hint,
  href,
  icon: Icon,
  keys,
}: {
  step: number;
  title: string;
  hint: string;
  href: string;
  icon: React.ComponentType<{ className?: string; strokeWidth?: number }>;
  keys?: string;
}) {
  return (
    <Link
      href={href}
      className="group relative flex flex-col justify-between min-h-44 p-6 rounded-2xl bg-white border border-slate-200 hover:border-blue-400 hover:shadow-md transition"
    >
      <div className="flex items-start justify-between gap-3">
        <span className="w-14 h-14 rounded-xl bg-blue-50 text-blue-700 flex items-center justify-center group-hover:bg-blue-700 group-hover:text-white transition-colors">
          <Icon className="w-7 h-7" strokeWidth={1.75} />
        </span>
        <span className="text-sm text-slate-500">Step {step}</span>
      </div>
      <div className="mt-5">
        <div className="flex items-center gap-2">
          <span className="text-xl font-semibold text-slate-900">{title}</span>
          <ArrowRight className="w-5 h-5 text-slate-400 group-hover:text-blue-700 group-hover:translate-x-0.5 transition" strokeWidth={1.75} />
        </div>
        <p className="mt-1 text-sm text-slate-600">{hint}</p>
        {keys && (
          <kbd className="hidden lg:inline-block mt-3 text-2xs font-mono px-1.5 py-px rounded border border-slate-200 bg-slate-50 text-slate-500">
            {keys}
          </kbd>
        )}
      </div>
    </Link>
  );
}

function SmallTile({
  title,
  href,
  icon: Icon,
  count,
}: {
  title: string;
  href: string;
  icon: React.ComponentType<{ className?: string; strokeWidth?: number }>;
  count?: number;
}) {
  return (
    <Link
      href={href}
      className="flex items-center gap-3 h-16 px-4 rounded-xl bg-white border border-slate-200 hover:border-blue-400 hover:shadow-sm transition"
    >
      <Icon className="w-6 h-6 text-slate-500 shrink-0" strokeWidth={1.75} />
      <span className="text-base text-slate-900 leading-tight">{title}</span>
      {count !== undefined && count > 0 && (
        <span className="ml-auto min-w-7 h-7 px-2 rounded-full bg-rose-600 text-white text-sm font-semibold tabular-nums flex items-center justify-center">
          {count > 99 ? "99+" : count}
        </span>
      )}
    </Link>
  );
}

/** Shown when the app sent the user here from a page their account cannot open. */
function AccessDeniedNotice() {
  const [show, setShow] = useState(false);
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.get("error") === "access_denied") {
      setShow(true);
      window.history.replaceState(null, "", "/dashboard");
    }
  }, []);
  if (!show) return null;
  return (
    <div role="alert" className="mb-6 flex items-start justify-between gap-4 rounded-lg border border-amber-300 bg-amber-50 px-4 py-3 text-base text-amber-900">
      <span>Your account cannot open that page. Ask the owner to give you access.</span>
      <button onClick={() => setShow(false)} className="shrink-0 text-sm font-medium text-amber-900 underline">
        OK
      </button>
    </div>
  );
}

export default function HomePage() {
  const router = useRouter();
  const { hasPermission, hasAnyPermission, loading, isAdmin } = useAuth();
  // This person's own keys (Settings -> Shortcuts)
  const { hint } = useMyShortcuts();
  const [query, setQuery] = useState("");
  const [deliveries, setDeliveries] = useState<DeliveryRow[] | null>(null);

  const can = (perms: Perm[]) => hasAnyPermission(perms);
  // The owner and accountant get the Zoho-style dashboard instead of the step tiles.
  const canDeliveries = !loading && !isAdmin && can([...QUOTE_VIEW, ...BILL_VIEW]);

  useEffect(() => {
    if (!canDeliveries) return;
    let cancelled = false;
    fetch("/api/alerts?days=0", { credentials: "include" })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (!cancelled) setDeliveries(Array.isArray(d?.alerts) ? d.alerts : []);
      })
      .catch(() => !cancelled && setDeliveries([]));
    return () => {
      cancelled = true;
    };
  }, [canDeliveries]);

  if (loading) return <div className="py-16 text-center text-base text-slate-500">Loading…</div>;
  if (isAdmin)
    return (
      <>
        <AccessDeniedNotice />
        <BooksHome />
      </>
    );

  const todayLabel = new Date().toLocaleDateString("en-IN", {
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
    timeZone: "Asia/Kolkata",
  });

  const steps = [
    can(["quotations:create"]) && {
      step: 1,
      title: "New quotation",
      hint: "Customer books items for a function",
      href: "/quotations/create",
      icon: ClipboardPlus,
      keys: hint("/quotations/create") || undefined,
    },
    can(["bills:create"]) && {
      step: 2,
      title: "New bill entry",
      hint: "Goods are going out to the customer",
      href: "/bills/create",
      icon: FilePlus2,
      keys: hint("/bills/create") || undefined,
    },
    can(BILL_VIEW) && {
      step: 3,
      title: "Make bill",
      hint: "Goods came back. Make the final bill",
      href: "/bills/make",
      icon: FileCheck2,
    },
    can(["payments:record"]) && {
      step: 4,
      title: "Take payment",
      hint: "Customer paid money for a bill",
      href: "/finance/payments",
      icon: IndianRupee,
    },
  ].filter(Boolean) as Array<React.ComponentProps<typeof StepTile>>;

  const dueToday = (deliveries || []).filter((d) => d.daysAway <= 0);

  const shortcuts = [
    canDeliveries && { title: "Deliveries due", href: "/alerts", icon: BellRing, count: dueToday.length },
    can(QUOTE_VIEW) && { title: "Quotations", href: "/quotations", icon: ClipboardList },
    can([...BILL_VIEW, "payments:record"]) && { title: "Money to collect", href: "/bills/pending", icon: Wallet },
    can(BILL_VIEW) && { title: "Finished bills", href: "/bills/finished", icon: CheckCircle2 },
    can(["bills:pdf", "bills:view", "quotations:pdf", "quotations:view"]) && { title: "Reprint", href: "/reprint", icon: Printer },
    can([...BILL_VIEW, "returns:process"]) && { title: "Shortage list", href: "/shortages", icon: PackageX },
  ].filter(Boolean) as Array<React.ComponentProps<typeof SmallTile>>;

  const canSearch = can(["bills:view", "quotations:view", "customers:view", "products:view", "bills:create", "quotations:create"]);

  return (
    <div className="max-w-[1400px] mx-auto space-y-8 pb-16">
      <AccessDeniedNotice />
      {/* Title */}
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="text-sm text-slate-500">{todayLabel}</p>
          <h1 className="mt-1 text-3xl font-semibold text-slate-900">What do you want to do?</h1>
        </div>
        {hasPermission("dashboard:view") && (
          <Link href="/overview" className="inline-flex items-center gap-1.5 text-base text-blue-700 hover:text-blue-800 hover:underline">
            Business overview
            <ArrowRight className="w-4 h-4" strokeWidth={1.75} />
          </Link>
        )}
      </div>

      {/* Search */}
      {canSearch && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            const q = query.trim();
            router.push(q ? `/search?q=${encodeURIComponent(q)}` : "/search");
          }}
          className="flex gap-3"
          role="search"
        >
          <label className="relative flex-1">
            <span className="sr-only">Search</span>
            <Search className="absolute left-4 top-1/2 -translate-y-1/2 w-5 h-5 text-slate-400" strokeWidth={1.75} />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Find a bill, customer name or phone number"
              className="w-full h-14 pl-12 pr-4 text-lg bg-white border border-slate-300 rounded-xl text-slate-900 focus:outline-none focus:border-blue-600 focus:ring-4 focus:ring-blue-100"
            />
          </label>
          <button type="submit" className="h-14 px-6 rounded-xl bg-blue-700 hover:bg-blue-800 text-white text-base font-medium transition-colors">
            Search
          </button>
        </form>
      )}

      {/* The four steps */}
      {steps.length > 0 && (
        <section aria-label="Daily work">
          <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
            {steps.map((s) => (
              <StepTile key={s.href} {...s} />
            ))}
          </div>
        </section>
      )}

      {/* Other places */}
      {shortcuts.length > 0 && (
        <section aria-label="Other pages" className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-3">
          {shortcuts.map((s) => (
            <SmallTile key={s.href} {...s} />
          ))}
        </section>
      )}

      {/* Today's deliveries */}
      {canDeliveries && (
        <section className="bg-white rounded-2xl border border-slate-200">
          <div className="flex items-center justify-between gap-3 px-6 pt-5 pb-3">
            <div>
              <h2 className="text-lg font-semibold text-slate-900">Deliveries due today</h2>
              <p className="text-sm text-slate-500">Including any that are late</p>
            </div>
            <Link href="/alerts" className="inline-flex items-center gap-1 text-base text-blue-700 hover:underline">
              All deliveries
              <ArrowRight className="w-4 h-4" strokeWidth={1.75} />
            </Link>
          </div>
          {deliveries === null ? (
            <p className="px-6 pb-6 text-base text-slate-500">Loading…</p>
          ) : dueToday.length === 0 ? (
            <p className="px-6 pb-6 text-base text-slate-600">No deliveries due today.</p>
          ) : (
            <ul className="divide-y divide-slate-100 border-t border-slate-100">
              {dueToday.slice(0, 8).map((d) => (
                <li key={`${d.kind}-${d.id}`}>
                  <Link href={d.href} className="flex flex-wrap items-center gap-x-5 gap-y-1 px-6 py-4 hover:bg-slate-50 transition-colors">
                    <span className={`w-24 text-base font-semibold tabular-nums ${d.daysAway < 0 ? "text-rose-700" : "text-slate-900"}`}>
                      {d.daysAway < 0 ? `${-d.daysAway} day${d.daysAway === -1 ? "" : "s"} late` : timeLabel(d.deliveryTime)}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block text-base text-slate-900 truncate">{d.customerName}</span>
                      <span className="block text-sm text-slate-500 truncate">
                        {[d.placeOfSupply, d.customerPhone].filter(Boolean).join(" · ") || "No place entered"}
                      </span>
                    </span>
                    <span className="text-sm text-slate-600">{d.kind === "ORDER" ? "Quotation" : "Bill"}</span>
                    <span className="font-mono text-sm text-slate-700 bg-slate-50 border border-slate-200 rounded-md px-2 py-0.5">{d.number}</span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}
    </div>
  );
}
