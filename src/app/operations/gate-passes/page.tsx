"use client";

import React, { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { Printer, Search } from "lucide-react";
import { GatePass } from "@/lib/types";

// Gate passes: one per trip of goods going out. Print gives the staff copy (items and quantities, no rates).

const STATUS: Record<string, { label: string; cls: string }> = {
  DISPATCHED: { label: "Goods out", cls: "bg-amber-50 text-amber-800 border-amber-200" },
  PARTIALLY_RETURNED: { label: "Part returned", cls: "bg-amber-50 text-amber-800 border-amber-200" },
  RETURNED: { label: "All back", cls: "bg-emerald-50 text-emerald-700 border-emerald-200" },
  CLOSED: { label: "All back", cls: "bg-emerald-50 text-emerald-700 border-emerald-200" },
};

const indiaDate = (iso?: string | null) => {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return String(iso);
  return d.toLocaleString("en-IN", { timeZone: "Asia/Kolkata", day: "2-digit", month: "short", year: "numeric", hour: "numeric", minute: "2-digit", hour12: true });
};

const ddmmyyyy = (iso?: string | null) => {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(iso || ""));
  return m ? `${m[3]}-${m[2]}-${m[1]}` : iso || "—";
};

export default function GatePassesPage() {
  const [gatePasses, setGatePasses] = useState<GatePass[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState("");

  useEffect(() => {
    let cancelled = false;
    fetch("/api/operations/gate-passes")
      .then(async (res) => {
        const data = await res.json().catch(() => null);
        if (cancelled) return;
        if (!res.ok) throw new Error(data?.error || "Could not load gate passes.");
        setGatePasses(Array.isArray(data) ? data : []);
      })
      .catch((e: Error) => {
        if (cancelled) return;
        setError(e.message);
        setGatePasses([]);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const rows = useMemo(() => {
    const q = query.trim().toLowerCase();
    return (gatePasses || [])
      .filter((gp) => !q || [gp.gatePassNumber, gp.customerName, gp.vehicleNumber, gp.driverName].some((v) => v && String(v).toLowerCase().includes(q)))
      .sort((a, b) => String(b.dispatchDate || b.createdAt).localeCompare(String(a.dispatchDate || a.createdAt)));
  }, [gatePasses, query]);

  return (
    <div className="space-y-5 max-w-[1600px] mx-auto pb-12">
      <div>
        <h1 className="text-2xl font-semibold text-slate-900">Gate passes</h1>
        <p className="text-sm text-slate-600 mt-1">
          A gate pass is made each time goods are sent. Print it for the staff loading the goods. It shows items and quantities only, no rates.
        </p>
      </div>

      <div className="bg-white border border-slate-200 p-3 rounded-xl">
        <label className="relative block max-w-xl">
          <span className="sr-only">Search</span>
          <Search className="w-5 h-5 absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" strokeWidth={1.75} />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Gate pass no., customer, vehicle or driver"
            className="w-full h-11 pl-10 pr-3 bg-white border border-slate-300 rounded-lg text-base text-slate-900 focus:outline-none focus:border-blue-600 focus:ring-4 focus:ring-blue-100"
          />
        </label>
      </div>

      {error && <div className="p-3 rounded-lg bg-rose-50 border border-rose-200 text-rose-800 text-base">{error}</div>}

      <div className="bg-white rounded-xl overflow-hidden border border-slate-200">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead>
              <tr className="bg-slate-50 text-slate-600 border-b border-slate-200 [&_th]:font-medium">
                <th className="py-3 px-4">Gate pass no.</th>
                <th className="py-3 px-3">Customer</th>
                <th className="py-3 px-3">Sent on</th>
                <th className="py-3 px-3">Return by</th>
                <th className="py-3 px-3 text-right">Pieces</th>
                <th className="py-3 px-3">Vehicle / driver</th>
                <th className="py-3 px-3">Status</th>
                <th className="py-3 px-4">
                  <span className="sr-only">Print</span>
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {gatePasses === null ? (
                <tr>
                  <td colSpan={8} className="py-10 text-center text-base text-slate-500">
                    Loading…
                  </td>
                </tr>
              ) : rows.length === 0 ? (
                <tr>
                  <td colSpan={8} className="py-10 text-center text-base text-slate-500">
                    {query ? "No gate pass found." : "No gate passes yet. One is made when goods are sent from a bill."}
                  </td>
                </tr>
              ) : (
                rows.map((gp) => {
                  const st = STATUS[gp.status] || { label: gp.status, cls: "bg-slate-100 text-slate-700 border-slate-200" };
                  const pieces = (gp.items || []).reduce((sum, it) => sum + Number(it.quantityDispatched || 0), 0);
                  return (
                    <tr key={gp.id} className="hover:bg-slate-50 transition-colors">
                      <td className="py-3 px-4 font-mono text-slate-800">{gp.gatePassNumber}</td>
                      <td className="py-3 px-3">
                        <div className="text-slate-900">{gp.customerName}</div>
                        {gp.billId && (
                          <Link href={`/bills/${gp.billId}`} className="text-xs text-blue-800 hover:underline">
                            Open bill
                          </Link>
                        )}
                      </td>
                      <td className="py-3 px-3 text-slate-700 tabular-nums whitespace-nowrap">{indiaDate(gp.dispatchDate)}</td>
                      <td className="py-3 px-3 text-slate-700 tabular-nums whitespace-nowrap">{ddmmyyyy(gp.expectedReturnDate)}</td>
                      <td className="py-3 px-3 text-right tabular-nums text-slate-900">{pieces}</td>
                      <td className="py-3 px-3 text-slate-700">{[gp.vehicleNumber, gp.driverName].filter(Boolean).join(" · ") || "—"}</td>
                      <td className="py-3 px-3">
                        <span className={`inline-flex px-2.5 py-0.5 rounded-full border text-xs font-medium whitespace-nowrap ${st.cls}`}>{st.label}</span>
                      </td>
                      <td className="py-3 px-4 text-right">
                        <a
                          href={`/api/documents/gate-pass/${gp.id}/pdf`}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-1.5 h-9 px-3 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-800 font-medium"
                        >
                          <Printer className="w-4 h-4 text-slate-500" />
                          Print
                        </a>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
