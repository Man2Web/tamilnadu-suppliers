"use client";

import React from "react";
import Link from "next/link";
import { ChevronRight } from "lucide-react";
import { useAuth } from "@/lib/auth/AuthContext";
import { visibleMenu } from "@/components/layout/menuLinks";

// What each report answers. Which ones a person sees comes from the menu list (menuLinks.ts).
const ABOUT: Record<string, { group: string; answers: string }> = {
  "/reports/bills": { group: "Bills", answers: "Every bill with its total, GST and money to collect, by dates and company" },
  "/reports/stock": { group: "Stock", answers: "How many are free on a date, goods out now, items rented most, damaged and missing" },
  "/reports/gst": { group: "Accounts", answers: "GST on sales and purchases, for filing" },
  "/reports/tds": { group: "Accounts", answers: "TDS customers held back" },
  "/reports/profit-loss": { group: "Accounts", answers: "Money earned, money spent and what is left" },
  "/reports/balance-sheet": { group: "Accounts", answers: "What the business owns and owes on a date" },
  "/overview": { group: "Bills", answers: "Bills, money and customers in pictures" },
};

export default function ReportsPage() {
  const { isAdmin, isSuperAdmin, hasPermission, loading } = useAuth();
  if (loading) return <p role="status" className="py-16 text-center text-base text-slate-600">Loading…</p>;
  const links = (visibleMenu({ isAdmin, isSuperAdmin, hasPermission: (p) => hasPermission(p as Parameters<typeof hasPermission>[0]) }).find((s) => s.key === "reports")?.links || []).filter((l) => ABOUT[l.href]);
  const groups = ["Bills", "Stock", "Accounts"].map((g) => ({ g, rows: links.filter((l) => ABOUT[l.href].group === g) })).filter((x) => x.rows.length > 0);
  return (
    <div className="max-w-[1600px] mx-auto space-y-4 pb-12">
      <h1>Reports</h1>
      {groups.length === 0 && <p className="text-base text-slate-600">Your account has no reports. Ask the owner to give you access.</p>}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4 items-start">
        {groups.map(({ g, rows }) => (
          <section key={g} aria-label={g} className="bg-white border border-slate-200 rounded-xl">
            <h2 className="px-4 py-3 text-base font-semibold text-slate-900 border-b border-slate-200">{g}</h2>
            <ul className="divide-y divide-slate-100">
              {rows.map((l) => (
                <li key={l.href}>
                  <Link href={l.href} className="flex items-center gap-3 px-4 py-3 hover:bg-slate-50">
                    <div className="min-w-0 flex-1">
                      <div className="text-base font-semibold text-blue-700">{l.name}</div>
                      <div className="text-base text-slate-600">{ABOUT[l.href].answers}</div>
                    </div>
                    <ChevronRight className="w-5 h-5 text-slate-500 shrink-0" aria-hidden="true" />
                  </Link>
                </li>
              ))}
            </ul>
          </section>
        ))}
      </div>
    </div>
  );
}
