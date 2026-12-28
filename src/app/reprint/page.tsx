"use client";

import React, { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { FileText, Loader2, Printer, Receipt, Search, Truck } from "lucide-react";
import type { GatePass } from "@/lib/types";
import { formatINR } from "@/lib/calculations/financial";
import { billStatusLabel, orderStatusLabel } from "@/lib/statusLabels";
import { formatDate } from "@/components/makebill/shared";

type Kind = "BILL" | "QUOTATION" | "GATE_PASS";

interface Row {
  id: string;
  number: string;
  customer: string;
  phone?: string | null;
  date: string;
  sortKey: string;
  amount: number | null;
  amountNote?: string;
  status: string;
  gatePass?: GatePass;
  /** Gate passes: vehicle and driver, shown under the customer and matched by the search */
  vehicleDriver?: string;
}

// `tab` is the word used in the address: /reprint?tab=gatepasses opens the gate passes
const KINDS: { key: Kind; tab: string; label: string; icon: React.ElementType; url: string }[] = [
  { key: "BILL", tab: "bills", label: "Bills", icon: Receipt, url: "/api/bills" },
  { key: "QUOTATION", tab: "quotations", label: "Quotations", icon: FileText, url: "/api/quotations" },
  { key: "GATE_PASS", tab: "gatepasses", label: "Gate passes", icon: Truck, url: "/api/operations/gate-passes" },
];

/** The tab named in the address (?tab=gatepasses, gate-passes, quotations, bills ...), if any. */
function kindFromTab(tab: string | null): Kind | null {
  const t = String(tab || "").toLowerCase().replace(/[^a-z]/g, "");
  if (!t) return null;
  if (t.startsWith("gate")) return "GATE_PASS";
  if (t.startsWith("quot") || t.startsWith("order")) return "QUOTATION";
  if (t.startsWith("bill") || t.startsWith("invoice")) return "BILL";
  return null;
}

const SHOW_LIMIT = 50;

const GATE_PASS_LABEL: Record<string, string> = { DISPATCHED: "Sent out", RETURNED: "Returned" };

function statusClass(status: string) {
  if (["CANCELLED", "REJECTED", "EXPIRED"].includes(status)) return "pill-red";
  if (["CLOSED", "SETTLED", "PAID", "CONVERTED", "ACCEPTED", "RETURNED"].includes(status)) return "pill-green";
  if (["OUT_ON_RENT", "PARTIALLY_RETURNED", "DISPATCHED", "PENDING_SETTLEMENT", "RETURN_INSPECTION"].includes(status))
    return "pill-orange";
  if (["ISSUED", "ACTIVE", "SENT"].includes(status)) return "pill-blue";
  return "pill-gray";
}

const label = (s: string, kind: Kind) =>
  kind === "GATE_PASS" ? GATE_PASS_LABEL[s] || orderStatusLabel(s) : kind === "QUOTATION" ? orderStatusLabel(s) : billStatusLabel(s);

function toRows(kind: Kind, data: any[]): Row[] {
  if (kind === "BILL") {
    return data.map((b) => ({
      id: b.id,
      number: b.billNumber,
      customer: b.customerName,
      phone: b.customerPhone,
      date: b.billDate,
      sortKey: `${b.billDate || ""}|${b.createdAt || ""}`,
      amount: Number(b.grandTotal || 0),
      status: b.status,
    }));
  }
  if (kind === "QUOTATION") {
    return data.map((q) => ({
      id: q.id,
      number: q.quotationNumber + (q.revisionNumber ? ` (Rev ${q.revisionNumber})` : ""),
      customer: q.customerName,
      phone: q.customerPhone,
      date: q.quotationDate,
      sortKey: `${q.quotationDate || ""}|${q.createdAt || ""}`,
      amount: Number(q.grandTotal || 0),
      status: q.status,
    }));
  }
  return data.map((g: GatePass) => {
    const units = (g.items || []).reduce((sum, it) => sum + Number(it.quantityDispatched || 0), 0);
    return {
      id: g.id,
      number: g.gatePassNumber,
      customer: g.customerName,
      date: String(g.dispatchDate || "").slice(0, 10),
      sortKey: `${g.dispatchDate || ""}|${g.createdAt || ""}`,
      amount: null,
      amountNote: `${units} unit${units === 1 ? "" : "s"}`,
      status: g.status,
      gatePass: g,
      vehicleDriver: [g.vehicleNumber, g.driverName, g.driverPhone].filter(Boolean).join(" · ") || undefined,
    };
  });
}

export default function ReprintPage() {
  const [kind, setKind] = useState<Kind>("BILL");
  const [rowsByKind, setRowsByKind] = useState<Partial<Record<Kind, Row[]>>>({});
  const [errors, setErrors] = useState<Partial<Record<Kind, string>>>({});
  const [search, setSearch] = useState("");

  const rows = rowsByKind[kind];
  const loadError = errors[kind];
  const loading = !rows && !loadError;

  // Open the tab named in the address, e.g. /reprint?tab=gatepasses (the old Gate passes page comes here)
  useEffect(() => {
    const fromAddress = kindFromTab(new URLSearchParams(window.location.search).get("tab"));
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (fromAddress) setKind(fromAddress);
  }, []);

  const chooseKind = (next: Kind) => {
    setKind(next);
    const tab = KINDS.find((k) => k.key === next)?.tab;
    // Keep the tab in the address, so a refresh or a saved link opens the same list
    if (tab) window.history.replaceState(null, "", `${window.location.pathname}?tab=${tab}`);
  };

  useEffect(() => {
    if (rowsByKind[kind] || errors[kind]) return;
    let ignore = false;
    const def = KINDS.find((k) => k.key === kind)!;
    fetch(def.url, { credentials: "include" })
      .then(async (res) => {
        const data = await res.json().catch(() => null);
        if (ignore) return;
        if (!res.ok) {
          const msg = res.status === 403 ? `You do not have access to ${def.label.toLowerCase()}.` : data?.error || `Could not load ${def.label.toLowerCase()}.`;
          setErrors((e) => ({ ...e, [kind]: msg }));
          return;
        }
        const list = Array.isArray(data) ? data : data?.gatePasses || [];
        setRowsByKind((r) => ({ ...r, [kind]: toRows(kind, list) }));
      })
      .catch(() => !ignore && setErrors((e) => ({ ...e, [kind]: `Could not load ${def.label.toLowerCase()}.` })));
    return () => {
      ignore = true;
    };
  }, [kind, rowsByKind, errors]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = [...(rows || [])].sort((a, b) => b.sortKey.localeCompare(a.sortKey));
    if (!q) return list;
    return list.filter(
      (r) =>
        r.number?.toLowerCase().includes(q) ||
        r.customer?.toLowerCase().includes(q) ||
        String(r.phone || "").includes(q) ||
        String(r.vehicleDriver || "").toLowerCase().includes(q)
    );
  }, [rows, search]);
  const shown = filtered.slice(0, SHOW_LIMIT);

  // Gate pass print comes from the server, so it includes the bill no., phone, place and hall for each item (no rates).
  const printHref = (row: Row) =>
    kind === "BILL"
      ? `/api/documents/bill/${row.id}/pdf`
      : kind === "QUOTATION"
        ? `/api/documents/quotation/${row.id}/pdf`
        : `/api/documents/gate-pass/${row.id}/pdf`;
  const openHref = (row: Row) => (kind === "BILL" ? `/bills/${row.id}` : kind === "QUOTATION" ? `/quotations/${row.id}` : null);

  return (
    <div className="space-y-6 max-w-[1600px] mx-auto pb-12">
      <div>
        <h1 className="text-xl font-semibold text-slate-900 flex items-center gap-2.5">
          <Printer className="w-5 h-5 text-indigo-600" />
          Reprint
        </h1>
        <p className="text-xs text-slate-500 mt-1">Find a bill, quotation or gate pass and print it again.</p>
      </div>

      <div className="bg-white border border-slate-200 p-3 rounded-xl flex flex-col md:flex-row md:items-center gap-3 shadow-xs">
        <div className="inline-flex flex-wrap max-w-full gap-0.5 p-0.5 rounded-xl bg-[var(--fill)] text-sm shrink-0" role="tablist">
          {KINDS.map((k) => {
            const Icon = k.icon;
            const active = k.key === kind;
            return (
              <button
                key={k.key}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => chooseKind(k.key)}
                className={`flex items-center gap-1.5 px-3 h-9 rounded-[1rem] ${active ? "bg-white text-slate-900 font-semibold shadow-[0_2px_6px_rgb(0_0_0/0.1),0_0_0_0.5px_rgb(0_0_0/0.05)]" : "text-slate-700 hover:text-slate-900"}`}
              >
                <Icon className="w-3.5 h-3.5" /> {k.label}
              </button>
            );
          })}
        </div>
        <div className="relative flex-1">
          <Search className="w-4 h-4 text-slate-500 absolute left-3 top-2.5" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={kind === "GATE_PASS" ? "Search by number, customer, vehicle or driver" : "Search by number, customer name or phone"}
            className="w-full pl-9 pr-3 py-2 bg-white border border-slate-300 rounded-lg text-xs text-slate-900 focus:outline-none focus:ring-1 focus:ring-indigo-500"
          />
        </div>
      </div>

      <div className="bg-white border border-slate-200 rounded-xl shadow-xs overflow-hidden">
        {loading ? (
          <div className="p-8 text-center text-slate-500 text-xs flex items-center justify-center gap-2">
            <Loader2 className="w-4 h-4 animate-spin" /> Loading…
          </div>
        ) : loadError ? (
          <div className="p-6 text-center text-rose-700 text-xs">{loadError}</div>
        ) : (
          <>
            <div className="overflow-x-auto">
              <table className="cards w-full text-xs text-left">
                <thead className="bg-slate-50 text-2xs text-slate-500 border-b border-slate-200">
                  <tr>
                    <th className="py-2.5 px-3">Number</th>
                    <th className="py-2.5 px-3">Customer</th>
                    <th className="py-2.5 px-3">Date</th>
                    <th className="py-2.5 px-3 text-right">{kind === "GATE_PASS" ? "Goods" : "Amount"}</th>
                    <th className="py-2.5 px-3">Status</th>
                    <th className="py-2.5 px-3 text-right">Print</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {shown.length === 0 && (
                    <tr>
                      <td colSpan={6} className="py-8 text-center text-slate-500">
                        {search ? "Nothing matches your search." : "Nothing to show yet."}
                      </td>
                    </tr>
                  )}
                  {shown.map((r) => {
                    const href = openHref(r);
                    return (
                      <tr key={r.id} className="hover:bg-slate-50/60">
                        <td data-label="Number" className="py-2 px-3 font-mono font-semibold text-slate-900 whitespace-nowrap">
                          {href ? (
                            <Link href={href} className="text-indigo-700 hover:underline">
                              {r.number}
                            </Link>
                          ) : (
                            r.number
                          )}
                        </td>
                        <td className="card-title py-2 px-3">
                          <div className="font-semibold text-slate-800">{r.customer}</div>
                          {r.phone && <div className="text-2xs text-slate-500 font-mono">{r.phone}</div>}
                          {r.vehicleDriver && <div className="text-2xs text-slate-500">{r.vehicleDriver}</div>}
                        </td>
                        <td data-label="Date" className="py-2 px-3 whitespace-nowrap">{formatDate(r.date)}</td>
                        <td data-label={kind === "GATE_PASS" ? "Goods" : "Amount"} className="py-2 px-3 text-right font-mono whitespace-nowrap">{r.amount !== null ? formatINR(r.amount) : r.amountNote}</td>
                        <td data-label="Status" className="py-2 px-3">
                          <span className={`pill ${statusClass(r.status)}`}>
                            {label(r.status, kind)}
                          </span>
                        </td>
                        <td className="card-actions py-2 px-3 text-right">
                          <a
                            href={printHref(r)}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-800 font-semibold border border-slate-300"
                          >
                            <Printer className="w-3.5 h-3.5" /> Print
                          </a>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <div className="px-3 py-2 border-t border-slate-100 text-xs text-slate-500">
              {filtered.length > SHOW_LIMIT
                ? `Showing the latest ${SHOW_LIMIT} of ${filtered.length}. Type a number or name to find older ones.`
                : `${filtered.length} shown.`}
            </div>
          </>
        )}
      </div>
    </div>
  );
}
