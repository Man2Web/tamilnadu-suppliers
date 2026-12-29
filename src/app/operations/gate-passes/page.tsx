"use client";

import React, { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { Printer } from "lucide-react";
import { ListSearch, ShowMore } from "@/components/documents/ListParts";
import { formatDate } from "@/components/makebill/shared";
import type { GatePass } from "@/lib/types";

/** Where the goods went. "Main Branch" is what the app fills in when a bill has no branches; it says nothing. */
const placeOf = (g: GatePass) => (g.destinationBranch && g.destinationBranch !== "Main Branch" ? g.destinationBranch : g.destinationAddress || "");

/** Every delivery challan: the paper staff carry with the goods (no rates on it). Made by Send goods on a bill. */
export default function GatePassesPage() {
  const [passes, setPasses] = useState<GatePass[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [limit, setLimit] = useState(100);

  useEffect(() => {
    let on = true;
    fetch("/api/operations/gate-passes", { credentials: "include" })
      .then(async (res) => {
        const data = await res.json().catch(() => null);
        if (!res.ok) throw new Error(data?.error || "Could not load the delivery challans. Check the internet and try again.");
        if (on) setPasses(Array.isArray(data) ? data : data?.gatePasses || []);
      })
      .catch((e: Error) => on && setError(e.message));
    return () => {
      on = false;
    };
  }, []);

  const rows = useMemo(() => {
    const q = search.trim().toLowerCase();
    return (passes || [])
      .filter((g) => !q || `${g.gatePassNumber} ${g.customerName} ${placeOf(g)} ${g.vehicleNumber || ""} ${g.driverName || ""} ${g.driverPhone || ""}`.toLowerCase().includes(q))
      .sort((a, b) => String(b.dispatchDate || b.createdAt).localeCompare(String(a.dispatchDate || a.createdAt)));
  }, [passes, search]);

  return (
    <div className="space-y-4 max-w-[1600px] mx-auto pb-12">
      <div>
        <h1>Delivery challans</h1>
        <p className="text-base text-slate-600">One is made each time you press Send goods on a bill.</p>
      </div>
      <div className="flex">
        <ListSearch value={search} onChange={setSearch} placeholder="Challan no., customer, vehicle or driver" />
      </div>
      <div className="bg-white rounded-xl overflow-hidden border border-slate-200">
        {error ? (
          <p role="alert" className="p-8 text-center text-base text-rose-700">{error}</p>
        ) : !passes ? (
          <p role="status" className="p-8 text-center text-base text-slate-600">Loading…</p>
        ) : rows.length === 0 ? (
          <p className="p-8 text-center text-base text-slate-600">{search ? "No delivery challans found." : "No delivery challans yet."}</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="cards cards-tab w-full text-left text-base">
              <thead>
                <tr className="border-b border-slate-200 text-sm">
                  <th className="py-2.5 px-4 font-medium">Challan no.</th>
                  <th className="py-2.5 px-3 font-medium">Customer</th>
                  <th className="py-2.5 px-3 font-medium">Sent on</th>
                  <th className="py-2.5 px-3 font-medium">Vehicle and driver</th>
                  <th className="py-2.5 px-3 font-medium text-right">Pieces</th>
                  <th className="py-2.5 px-4"><span className="sr-only">Print</span></th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {rows.slice(0, limit).map((g) => (
                  <tr key={g.id} className="align-top">
                    <td data-label="Challan no." className="py-2.5 px-4 whitespace-nowrap">
                      {g.billId ? <Link href={`/bills/${g.billId}#returns`} className="font-medium text-blue-700 hover:underline">{g.gatePassNumber}</Link> : <span className="font-medium">{g.gatePassNumber}</span>}
                    </td>
                    <td className="card-title py-2.5 px-3">
                      <div className="font-medium text-slate-900">{g.customerName}</div>
                      <div className="text-sm font-normal text-slate-600">{placeOf(g)}</div>
                    </td>
                    <td data-label="Sent on" className="py-2.5 px-3 whitespace-nowrap">{formatDate(String(g.dispatchDate || "").slice(0, 10))}</td>
                    <td data-label="Vehicle and driver" className="py-2.5 px-3">{[g.vehicleNumber, g.driverName, g.driverPhone].filter(Boolean).join(" · ") || "–"}</td>
                    <td data-label="Pieces" className="card-side py-2.5 px-3 text-right tabular-nums">{(g.items || []).reduce((n, i) => n + Number(i.quantityDispatched || 0), 0)}</td>
                    <td className="card-actions py-1.5 px-4 text-right">
                      <a href={`/api/documents/gate-pass/${g.id}/pdf`} target="_blank" rel="noreferrer" aria-label={`Print delivery challan ${g.gatePassNumber}`} className="inline-flex items-center gap-2 h-10 px-4 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-base font-medium text-slate-800">
                        <Printer className="w-5 h-5" strokeWidth={1.75} aria-hidden="true" /> Print
                      </a>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <ShowMore shown={limit} total={rows.length} onMore={() => setLimit((n) => n + 200)} />
      </div>
    </div>
  );
}
