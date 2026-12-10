"use client";

import React, { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { CreditCard, IndianRupee, Loader2, Search, Users } from "lucide-react";
import type { Bill } from "@/lib/types";
import { formatINR } from "@/lib/calculations/financial";
import { useAuth } from "@/lib/auth/AuthContext";

/** Whole days from date a to date b (both YYYY-MM-DD). */
function daysBetween(a: string, b: string): number {
  const ms = Date.parse(`${b}T00:00:00Z`) - Date.parse(`${String(a).slice(0, 10)}T00:00:00Z`);
  return Number.isFinite(ms) ? Math.max(0, Math.round(ms / 86400000)) : 0;
}

interface CustomerGroup {
  key: string;
  name: string;
  phone?: string | null;
  bills: Bill[];
  oldestDate: string;
  grand: number;
  paid: number;
  balance: number;
}

export default function PendingBillsPage() {
  const { isSuperAdmin, hasPermission } = useAuth();
  const canRecordPayment = isSuperAdmin || hasPermission("payments:record");
  const [today] = useState(() => new Date().toLocaleDateString("en-CA"));
  const [bills, setBills] = useState<Bill[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [byCustomer, setByCustomer] = useState(false);

  useEffect(() => {
    let ignore = false;
    fetch("/api/bills", { credentials: "include" })
      .then(async (res) => {
        const data = await res.json().catch(() => null);
        if (!res.ok) throw new Error(data?.error || "Could not load bills.");
        if (ignore) return;
        setBills(
          (Array.isArray(data) ? data : []).filter(
            (b: Bill) => b.status !== "CANCELLED" && b.status !== "DRAFT" && Number(b.balanceDue || 0) > 0.005
          )
        );
      })
      .catch((e: Error) => !ignore && setError(e.message));
    return () => {
      ignore = true;
    };
  }, []);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return (bills || [])
      .filter((b) => !q || `${b.billNumber} ${b.customerName} ${b.customerPhone || ""}`.toLowerCase().includes(q))
      .sort((a, b) => String(a.billDate).localeCompare(String(b.billDate)) || String(a.billNumber).localeCompare(String(b.billNumber)));
  }, [bills, search]);

  const totals = useMemo(
    () =>
      filtered.reduce(
        (acc, b) => {
          acc.grand += Number(b.grandTotal || 0);
          acc.paid += Number(b.amountPaid || 0) + Number(b.advancePaid || 0);
          acc.balance += Number(b.balanceDue || 0);
          return acc;
        },
        { grand: 0, paid: 0, balance: 0 }
      ),
    [filtered]
  );

  const groups = useMemo(() => {
    const map = new Map<string, CustomerGroup>();
    for (const b of filtered) {
      const key = b.customerId || b.customerName;
      const g = map.get(key) || { key, name: b.customerName, phone: b.customerPhone, bills: [], oldestDate: b.billDate, grand: 0, paid: 0, balance: 0 };
      g.bills.push(b);
      if (String(b.billDate) < g.oldestDate) g.oldestDate = b.billDate;
      g.grand += Number(b.grandTotal || 0);
      g.paid += Number(b.amountPaid || 0) + Number(b.advancePaid || 0);
      g.balance += Number(b.balanceDue || 0);
      map.set(key, g);
    }
    return [...map.values()].sort((a, b) => b.balance - a.balance);
  }, [filtered]);

  const ageClass = (days: number) => (days > 60 ? "text-rose-700 font-semibold" : days > 30 ? "text-amber-700 font-semibold" : "text-slate-700");

  return (
    <div className="space-y-6 max-w-[1600px] mx-auto pb-12">
      <div>
        <h1 className="text-xl font-semibold text-slate-900 flex items-center gap-2.5">
          <IndianRupee className="w-5 h-5 text-rose-600" />
          Amount Pending Bills
        </h1>
        <p className="text-xs text-slate-500 mt-1">Bills where money is still to be collected, oldest first.</p>
      </div>

      <div className="bg-white border border-slate-200 p-3 rounded-xl flex flex-col sm:flex-row sm:items-center gap-3 shadow-xs">
        <div className="relative flex-1">
          <Search className="w-4 h-4 text-slate-500 absolute left-3 top-2.5" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search by bill no., customer or phone"
            className="w-full pl-9 pr-3 py-2 bg-white border border-slate-300 rounded-lg text-xs text-slate-900 focus:outline-none focus:ring-1 focus:ring-indigo-500"
          />
        </div>
        <label className="inline-flex items-center gap-2 text-xs font-semibold text-slate-700 cursor-pointer select-none">
          <input type="checkbox" checked={byCustomer} onChange={(e) => setByCustomer(e.target.checked)} className="w-4 h-4 accent-indigo-600" />
          <Users className="w-4 h-4 text-slate-500" /> Group by customer
        </label>
      </div>

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
        <div className="bg-white border border-slate-200 rounded-xl p-3">
          <div className="text-slate-500 font-semibold">Bills</div>
          <div className="text-lg font-semibold text-slate-900 font-mono">{filtered.length}</div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-3">
          <div className="text-slate-500 font-semibold">Bill value</div>
          <div className="text-lg font-semibold text-slate-900 font-mono">{formatINR(totals.grand)}</div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-3">
          <div className="text-slate-500 font-semibold">Received</div>
          <div className="text-lg font-semibold text-emerald-700 font-mono">{formatINR(totals.paid)}</div>
        </div>
        <div className="bg-white border border-rose-200 rounded-xl p-3 bg-rose-50/40">
          <div className="text-rose-700 font-semibold">To collect</div>
          <div className="text-lg font-semibold text-rose-700 font-mono">{formatINR(totals.balance)}</div>
        </div>
      </div>

      <div className="bg-white border border-slate-200 rounded-xl shadow-xs overflow-hidden">
        {error ? (
          <div className="p-6 text-center text-rose-700 text-xs">{error}</div>
        ) : !bills ? (
          <div className="p-8 text-center text-slate-500 text-xs flex items-center justify-center gap-2">
            <Loader2 className="w-4 h-4 animate-spin" /> Loading…
          </div>
        ) : filtered.length === 0 ? (
          <div className="p-8 text-center text-slate-500 text-xs">
            {bills.length === 0 ? "No money pending on any bill." : "No pending bills match your search."}
          </div>
        ) : byCustomer ? (
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead className="bg-slate-50 text-2xs text-slate-500 border-b border-slate-200">
                <tr>
                  <th className="py-2.5 px-3">Customer</th>
                  <th className="py-2.5 px-3">Phone</th>
                  <th className="py-2.5 px-3 text-right">Bills</th>
                  <th className="py-2.5 px-3">Oldest bill</th>
                  <th className="py-2.5 px-3 text-right">Bill value</th>
                  <th className="py-2.5 px-3 text-right">Received</th>
                  <th className="py-2.5 px-3 text-right">To collect</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {groups.map((g) => {
                  const days = daysBetween(g.oldestDate, today);
                  return (
                    <tr key={g.key} className="hover:bg-slate-50/60 align-top">
                      <td className="py-2 px-3">
                        <div className="font-semibold text-slate-800">{g.name}</div>
                        <div className="flex flex-wrap gap-1 mt-1">
                          {g.bills.map((b) => (
                            <Link key={b.id} href={`/bills/${b.id}`} className="font-mono text-2xs px-1.5 py-0.5 rounded border border-slate-200 text-indigo-700 hover:bg-indigo-50">
                              {b.billNumber}
                            </Link>
                          ))}
                        </div>
                      </td>
                      <td className="py-2 px-3 font-mono">{g.phone || "—"}</td>
                      <td className="py-2 px-3 text-right font-mono">{g.bills.length}</td>
                      <td className="py-2 px-3 font-mono whitespace-nowrap">
                        {g.oldestDate} <span className={ageClass(days)}>({days}d)</span>
                      </td>
                      <td className="py-2 px-3 text-right font-mono">{formatINR(g.grand)}</td>
                      <td className="py-2 px-3 text-right font-mono text-emerald-700">{formatINR(g.paid)}</td>
                      <td className="py-2 px-3 text-right font-mono text-rose-700 font-semibold">{formatINR(g.balance)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead className="bg-slate-50 text-2xs text-slate-500 border-b border-slate-200">
                <tr>
                  <th className="py-2.5 px-3">Bill No.</th>
                  <th className="py-2.5 px-3">Customer</th>
                  <th className="py-2.5 px-3">Phone</th>
                  <th className="py-2.5 px-3">Bill date</th>
                  <th className="py-2.5 px-3 text-right">Days</th>
                  <th className="py-2.5 px-3 text-right">Grand total</th>
                  <th className="py-2.5 px-3 text-right">Paid</th>
                  <th className="py-2.5 px-3 text-right">Balance</th>
                  <th className="py-2.5 px-3 text-right"></th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filtered.map((b) => {
                  const days = daysBetween(b.billDate, today);
                  return (
                    <tr key={b.id} className="hover:bg-slate-50/60">
                      <td className="py-2 px-3 font-mono font-semibold whitespace-nowrap">
                        <Link href={`/bills/${b.id}`} className="text-indigo-700 hover:underline">
                          {b.billNumber}
                        </Link>
                      </td>
                      <td className="py-2 px-3 font-semibold text-slate-800">{b.customerName}</td>
                      <td className="py-2 px-3 font-mono">{b.customerPhone || "—"}</td>
                      <td className="py-2 px-3 font-mono whitespace-nowrap">{b.billDate}</td>
                      <td className={`py-2 px-3 text-right font-mono ${ageClass(days)}`}>{days}</td>
                      <td className="py-2 px-3 text-right font-mono">{formatINR(Number(b.grandTotal || 0))}</td>
                      <td className="py-2 px-3 text-right font-mono text-emerald-700">{formatINR(Number(b.amountPaid || 0) + Number(b.advancePaid || 0))}</td>
                      <td className="py-2 px-3 text-right font-mono text-rose-700 font-semibold">{formatINR(Number(b.balanceDue || 0))}</td>
                      <td className="py-2 px-3 text-right whitespace-nowrap">
                        {canRecordPayment && (
                          <Link
                            href={`/bills/${b.id}#payments`}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-semibold"
                          >
                            <CreditCard className="w-3.5 h-3.5" /> Take payment
                          </Link>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
