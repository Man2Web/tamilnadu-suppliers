"use client";

import React, { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { Ban, Loader2, Search } from "lucide-react";
import type { Bill } from "@/lib/types";
import { formatINR } from "@/lib/calculations/financial";
import { formatDate } from "@/components/makebill/shared";

const formatWhen = (iso?: string | null) =>
  iso ? new Date(iso).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" }) : "—";

export default function CancelledBillsPage() {
  const [bills, setBills] = useState<Bill[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState("");

  useEffect(() => {
    let ignore = false;
    fetch("/api/bills", { credentials: "include" })
      .then(async (res) => {
        const data = await res.json().catch(() => null);
        if (!res.ok) throw new Error(data?.error || "Could not load bills.");
        if (!ignore) setBills((Array.isArray(data) ? data : []).filter((b: Bill) => b.status === "CANCELLED"));
      })
      .catch((e: Error) => !ignore && setError(e.message));
    return () => {
      ignore = true;
    };
  }, []);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return (bills || [])
      .filter(
        (b) =>
          !q ||
          `${b.billNumber} ${b.customerName} ${b.customerPhone || ""} ${b.cancelReason || ""} ${b.cancelledBy || ""}`.toLowerCase().includes(q)
      )
      .sort((a, b) => String(b.cancelledAt || b.updatedAt || "").localeCompare(String(a.cancelledAt || a.updatedAt || "")));
  }, [bills, search]);

  return (
    <div className="space-y-6 max-w-[1600px] mx-auto pb-12">
      <div>
        <h1 className="text-xl font-semibold text-slate-900 flex items-center gap-2.5">
          <Ban className="w-5 h-5 text-rose-600" />
          Cancelled bills
        </h1>
        <p className="text-xs text-slate-500 mt-1">
          Bills that were cancelled before goods went out, with the reason and who cancelled them. To cancel a bill, open it, press
          More options, then Cancel bill.
        </p>
      </div>

      <div className="bg-white border border-slate-200 p-3 rounded-xl flex items-center gap-3 shadow-xs">
        <div className="relative flex-1">
          <Search className="w-4 h-4 text-slate-500 absolute left-3 top-2.5" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search by bill no., customer, reason or staff name"
            className="w-full pl-9 pr-3 py-2 bg-white border border-slate-300 rounded-lg text-xs text-slate-900 focus:outline-none focus:ring-1 focus:ring-indigo-500"
          />
        </div>
        {bills && <span className="text-xs text-slate-500 shrink-0">{filtered.length} bill(s)</span>}
      </div>

      <div className="bg-white border border-slate-200 rounded-xl shadow-xs overflow-hidden">
        {error ? (
          <div className="p-6 text-center text-rose-700 text-xs">{error}</div>
        ) : !bills ? (
          <div className="p-8 text-center text-slate-500 text-xs flex items-center justify-center gap-2">
            <Loader2 className="w-4 h-4 animate-spin" /> Loading…
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="cards cards-tab w-full text-xs text-left">
              <thead className="bg-slate-50 text-2xs text-slate-500 border-b border-slate-200">
                <tr>
                  <th className="py-2.5 px-3">Bill No.</th>
                  <th className="py-2.5 px-3">Customer</th>
                  <th className="py-2.5 px-3">Bill date</th>
                  <th className="py-2.5 px-3 text-right">Amount</th>
                  <th className="py-2.5 px-3">Reason</th>
                  <th className="py-2.5 px-3">Cancelled by</th>
                  <th className="py-2.5 px-3">Cancelled on</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filtered.length === 0 && (
                  <tr>
                    <td colSpan={7} className="py-8 text-center text-slate-500">
                      {bills.length === 0 ? "No bill has been cancelled." : "No cancelled bills match your search."}
                    </td>
                  </tr>
                )}
                {filtered.map((b) => (
                  <tr key={b.id} className="hover:bg-slate-50/60 align-top">
                    <td data-label="Bill No." className="py-2 px-3 font-mono font-semibold whitespace-nowrap">
                      <Link href={`/bills/${b.id}`} className="text-indigo-700 hover:underline">
                        {b.billNumber}
                      </Link>
                    </td>
                    <td className="card-title py-2 px-3">
                      <div className="font-semibold text-slate-800">{b.customerName}</div>
                      {b.customerPhone && <div className="text-2xs text-slate-500 font-mono">{b.customerPhone}</div>}
                    </td>
                    <td data-label="Bill date" className="py-2 px-3 whitespace-nowrap">{formatDate(b.billDate)}</td>
                    <td data-label="Amount" className="card-side py-2 px-3 text-right font-mono">{formatINR(Number(b.grandTotal || 0))}</td>
                    <td data-label="Reason" className="py-2 px-3 text-slate-800 min-w-[200px]">{b.cancelReason || <span className="text-slate-500">Not recorded</span>}</td>
                    <td data-label="Cancelled by" className="py-2 px-3 whitespace-nowrap">{b.cancelledBy || "—"}</td>
                    <td data-label="Cancelled on" className="py-2 px-3 whitespace-nowrap">{formatWhen(b.cancelledAt)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
