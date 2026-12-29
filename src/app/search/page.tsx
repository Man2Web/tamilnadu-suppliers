"use client";

import React, { Suspense, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { FileSpreadsheet, FileText, Loader2, Package, Receipt, Search, ShoppingCart, Store, Users } from "lucide-react";
import { formatINR } from "@/lib/calculations/financial";
import { billStatusLabel, orderStatusLabel } from "@/lib/statusLabels";
import { formatDate } from "@/components/makebill/shared";

type HitKind = "BILL" | "QUOTATION" | "CUSTOMER" | "PRODUCT" | "VENDOR" | "PURCHASE" | "EWAY_BILL";

interface SearchHit {
  kind: HitKind;
  id: string;
  title: string;
  subtitle?: string;
  status?: string;
  amount?: number;
  date?: string;
  href: string;
}

const KIND_INFO: Record<HitKind, { label: string; icon: React.ElementType }> = {
  BILL: { label: "Bills", icon: Receipt },
  QUOTATION: { label: "Quotations", icon: FileText },
  CUSTOMER: { label: "Customers", icon: Users },
  PRODUCT: { label: "Products", icon: Package },
  VENDOR: { label: "Vendors", icon: Store },
  PURCHASE: { label: "Purchases", icon: ShoppingCart },
  EWAY_BILL: { label: "E-way bills", icon: FileSpreadsheet },
};
const KIND_ORDER: HitKind[] = ["BILL", "QUOTATION", "CUSTOMER", "PRODUCT", "PURCHASE", "VENDOR", "EWAY_BILL"];

const prettyStatus = (s: string, kind: HitKind) =>
  kind === "BILL" ? billStatusLabel(s) : kind === "QUOTATION" ? orderStatusLabel(s) : s.charAt(0) + s.slice(1).toLowerCase().replace(/_/g, " ");

function SearchScreen() {
  const searchParams = useSearchParams();
  const asked = searchParams.get("q") || "";
  const [query, setQuery] = useState(asked);
  // Searched again from the box in the side menu while this page is open
  const [lastAsked, setLastAsked] = useState(asked);
  if (asked !== lastAsked) {
    setLastAsked(asked);
    if (asked.trim() !== query.trim()) setQuery(asked);
  }
  const [result, setResult] = useState<{ term: string; hits: SearchHit[]; error?: string } | null>(null);

  const term = query.trim();
  const active = term.length >= 2;
  const loading = active && result?.term !== term;

  useEffect(() => {
    if (term.length < 2) return;
    let ignore = false;
    const timer = setTimeout(() => {
      window.history.replaceState(null, "", `/search?q=${encodeURIComponent(term)}`);
      fetch(`/api/search?q=${encodeURIComponent(term)}`, { credentials: "include" })
        .then(async (res) => {
          const data = await res.json().catch(() => null);
          if (ignore) return;
          if (!res.ok) {
            setResult({ term, hits: [], error: data?.error || "Search failed. Please try again." });
            return;
          }
          setResult({ term, hits: Array.isArray(data?.results) ? data.results : [] });
        })
        .catch(() => !ignore && setResult({ term, hits: [], error: "Search failed. Please check the connection." }));
    }, 300);
    return () => {
      ignore = true;
      clearTimeout(timer);
    };
  }, [term]);

  const groups = useMemo(() => {
    if (!active || !result || result.term !== term) return [];
    return KIND_ORDER.map((kind) => ({ kind, hits: result.hits.filter((h) => h.kind === kind) })).filter((g) => g.hits.length > 0);
  }, [active, result, term]);

  const total = groups.reduce((s, g) => s + g.hits.length, 0);

  return (
    <div className="space-y-6 max-w-5xl mx-auto pb-12">
      <div>
        <h1 className="text-xl font-semibold text-slate-900 flex items-center gap-2.5">
          <Search className="w-5 h-5 text-indigo-600" />
          Search
        </h1>
        <p className="text-xs text-slate-500 mt-1">Find bills, quotations, customers, products, purchases, vendors and e-way bills in one place.</p>
      </div>

      <div className="relative">
        <Search className="w-5 h-5 text-slate-500 absolute left-3 top-3.5" />
        <input
          type="search"
          autoFocus
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Type a bill number, customer name, phone number, product…"
          aria-label="Search"
          className="w-full pl-11 pr-10 py-3 bg-white border-2 border-slate-300 focus:border-indigo-500 rounded-xl text-base text-slate-900 focus:outline-none"
        />
        {loading && <Loader2 className="w-4 h-4 text-indigo-500 animate-spin absolute right-3 top-4" />}
      </div>

      {!active ? (
        <div className="text-xs text-slate-500">Type at least 2 letters or numbers to search.</div>
      ) : result?.error && result.term === term ? (
        <div className="p-3 bg-rose-50 border border-rose-200 rounded-xl text-xs text-rose-800">{result.error}</div>
      ) : loading && groups.length === 0 ? (
        <div className="text-xs text-slate-500">Searching…</div>
      ) : total === 0 ? (
        <div className="p-8 bg-white border border-slate-200 rounded-xl text-center text-slate-500 text-xs">
          Nothing found for &quot;{term}&quot;.
        </div>
      ) : (
        <div className="space-y-4">
          <div className="text-xs text-slate-500">
            {total} result{total === 1 ? "" : "s"} for &quot;{term}&quot;
          </div>
          {groups.map((g) => {
            const info = KIND_INFO[g.kind];
            const Icon = info.icon;
            return (
              <section key={g.kind} className="bg-white border border-slate-200 rounded-xl shadow-xs overflow-hidden">
                <h2 className="px-4 py-2 bg-slate-50 border-b border-slate-200 text-xs font-semibold text-slate-700 flex items-center gap-2">
                  <Icon className="w-4 h-4 text-indigo-600" /> {info.label}
                  <span className="font-normal text-slate-500 normal-case tracking-normal">({g.hits.length})</span>
                </h2>
                <ul className="divide-y divide-slate-100">
                  {g.hits.map((h) => (
                    <li data-row key={`${h.kind}-${h.id}`}>
                      <Link href={h.href} className="px-4 py-2.5 flex items-center justify-between gap-3 hover:bg-indigo-50/50 text-xs">
                        <span className="min-w-0">
                          <span className="block font-semibold text-slate-900 truncate">{h.title}</span>
                          {h.subtitle && <span className="block text-slate-500 truncate">{h.subtitle}</span>}
                        </span>
                        <span className="flex items-center gap-2 shrink-0 text-right">
                          {h.date && <span className="text-slate-500 hidden sm:inline">{formatDate(String(h.date))}</span>}
                          {typeof h.amount === "number" && <span className="font-mono text-slate-800">{formatINR(h.amount)}</span>}
                          {h.status && (
                            <span className="pill pill-gray">
                              {prettyStatus(h.status, h.kind)}
                            </span>
                          )}
                        </span>
                      </Link>
                    </li>
                  ))}
                </ul>
              </section>
            );
          })}
        </div>
      )}
    </div>
  );
}

export default function SearchPage() {
  return (
    <Suspense fallback={<div className="p-8 text-center text-slate-500 text-sm">Loading…</div>}>
      <SearchScreen />
    </Suspense>
  );
}
