"use client";

import React, { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { FileText, Loader2, Printer, Receipt, Search, Truck } from "lucide-react";
import type { GatePass } from "@/lib/types";
import { formatINR } from "@/lib/calculations/financial";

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
}

const KINDS: { key: Kind; label: string; icon: React.ElementType; url: string }[] = [
  { key: "BILL", label: "Bills", icon: Receipt, url: "/api/bills" },
  { key: "QUOTATION", label: "Quotations", icon: FileText, url: "/api/quotations" },
  { key: "GATE_PASS", label: "Gate passes", icon: Truck, url: "/api/operations/gate-passes" },
];

const SHOW_LIMIT = 50;

const STATUS_LABEL: Record<string, string> = {
  ACTIVE: "Issued",
  OUT_ON_RENT: "Out on rent",
  PARTIALLY_RETURNED: "Partly returned",
  RETURN_INSPECTION: "Return check",
  PENDING_SETTLEMENT: "Pending settlement",
  REQUIRES_REVISION: "Needs revision",
  DISPATCHED: "Sent out",
  RETURNED: "Returned",
};

function statusClass(status: string) {
  if (["CANCELLED", "REJECTED", "EXPIRED"].includes(status)) return "bg-rose-50 text-rose-700 border-rose-200";
  if (["CLOSED", "SETTLED", "PAID", "CONVERTED", "ACCEPTED", "RETURNED"].includes(status)) return "bg-emerald-50 text-emerald-700 border-emerald-200";
  if (["OUT_ON_RENT", "PARTIALLY_RETURNED", "DISPATCHED", "PENDING_SETTLEMENT", "RETURN_INSPECTION"].includes(status))
    return "bg-amber-50 text-amber-700 border-amber-200";
  if (["ISSUED", "ACTIVE", "SENT"].includes(status)) return "bg-blue-50 text-blue-700 border-blue-200";
  return "bg-slate-100 text-slate-700 border-slate-200";
}

const label = (s: string) => STATUS_LABEL[s] || s.charAt(0) + s.slice(1).toLowerCase().replace(/_/g, " ");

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
    };
  });
}

export default function ReprintPage() {
  const [kind, setKind] = useState<Kind>("BILL");
  const [rowsByKind, setRowsByKind] = useState<Partial<Record<Kind, Row[]>>>({});
  const [errors, setErrors] = useState<Partial<Record<Kind, string>>>({});
  const [search, setSearch] = useState("");
  const [printingId, setPrintingId] = useState<string | null>(null);
  const [printError, setPrintError] = useState<string | null>(null);

  const rows = rowsByKind[kind];
  const loadError = errors[kind];
  const loading = !rows && !loadError;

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
        String(r.phone || "").includes(q)
    );
  }, [rows, search]);
  const shown = filtered.slice(0, SHOW_LIMIT);

  const printGatePass = async (row: Row) => {
    if (!row.gatePass) return;
    setPrintError(null);
    setPrintingId(row.id);
    // Open the tab now (while the click is still "fresh") so the browser does not block it as a pop-up.
    const tab = window.open("", "_blank");
    try {
      const { generateGatePassPDF } = await import("@/lib/pdf/generator");
      const doc = generateGatePassPDF(row.gatePass);
      if (tab) {
        tab.location.href = String(doc.output("bloburl"));
      } else {
        doc.save(`${row.number.replace(/[^\w-]+/g, "_")}.pdf`);
      }
    } catch {
      tab?.close();
      setPrintError("Could not prepare the gate pass for printing. Please try again.");
    } finally {
      setPrintingId(null);
    }
  };

  const printHref = (row: Row) =>
    kind === "BILL" ? `/api/documents/bill/${row.id}/pdf` : kind === "QUOTATION" ? `/api/documents/quotation/${row.id}/pdf` : "";
  const openHref = (row: Row) => (kind === "BILL" ? `/bills/${row.id}` : kind === "QUOTATION" ? `/quotations/${row.id}` : null);

  return (
    <div className="space-y-6 max-w-7xl mx-auto pb-12">
      <div>
        <h1 className="text-xl font-bold text-slate-900 flex items-center gap-2.5">
          <Printer className="w-5 h-5 text-indigo-600" />
          Reprint
        </h1>
        <p className="text-xs text-slate-500 mt-1">Find a bill, quotation or gate pass and print it again.</p>
      </div>

      <div className="bg-white border border-slate-200 p-3 rounded-xl flex flex-col md:flex-row md:items-center gap-3 shadow-xs">
        <div className="flex rounded-lg border border-slate-200 overflow-hidden text-xs font-semibold shrink-0" role="tablist">
          {KINDS.map((k) => {
            const Icon = k.icon;
            const active = k.key === kind;
            return (
              <button
                key={k.key}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setKind(k.key)}
                className={`flex items-center gap-1.5 px-3 py-2 ${active ? "bg-indigo-600 text-white" : "bg-white text-slate-700 hover:bg-slate-50"}`}
              >
                <Icon className="w-3.5 h-3.5" /> {k.label}
              </button>
            );
          })}
        </div>
        <div className="relative flex-1">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search by number, customer name or phone"
            className="w-full pl-9 pr-3 py-2 bg-white border border-slate-300 rounded-lg text-xs text-slate-900 focus:outline-none focus:ring-1 focus:ring-indigo-500"
          />
        </div>
      </div>

      {printError && <div className="p-3 bg-rose-50 border border-rose-200 rounded-xl text-xs text-rose-800">{printError}</div>}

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
              <table className="w-full text-xs text-left">
                <thead className="bg-slate-50 text-[10px] uppercase tracking-wider text-slate-500 border-b border-slate-200">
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
                      <td colSpan={6} className="py-8 text-center text-slate-400">
                        {search ? "Nothing matches your search." : "Nothing to show yet."}
                      </td>
                    </tr>
                  )}
                  {shown.map((r) => {
                    const href = openHref(r);
                    return (
                      <tr key={r.id} className="hover:bg-slate-50/60">
                        <td className="py-2 px-3 font-mono font-semibold text-slate-900 whitespace-nowrap">
                          {href ? (
                            <Link href={href} className="text-indigo-700 hover:underline">
                              {r.number}
                            </Link>
                          ) : (
                            r.number
                          )}
                        </td>
                        <td className="py-2 px-3">
                          <div className="font-semibold text-slate-800">{r.customer}</div>
                          {r.phone && <div className="text-[10px] text-slate-500 font-mono">{r.phone}</div>}
                        </td>
                        <td className="py-2 px-3 font-mono whitespace-nowrap">{r.date || "—"}</td>
                        <td className="py-2 px-3 text-right font-mono whitespace-nowrap">{r.amount !== null ? formatINR(r.amount) : r.amountNote}</td>
                        <td className="py-2 px-3">
                          <span className={`text-[10px] px-2 py-0.5 rounded-full font-bold border whitespace-nowrap ${statusClass(r.status)}`}>
                            {label(r.status)}
                          </span>
                        </td>
                        <td className="py-2 px-3 text-right">
                          {kind === "GATE_PASS" ? (
                            <button
                              type="button"
                              onClick={() => printGatePass(r)}
                              disabled={printingId === r.id}
                              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-800 font-semibold border border-slate-300 disabled:opacity-60"
                            >
                              {printingId === r.id ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Printer className="w-3.5 h-3.5" />}
                              Print
                            </button>
                          ) : (
                            <a
                              href={printHref(r)}
                              target="_blank"
                              rel="noreferrer"
                              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-800 font-semibold border border-slate-300"
                            >
                              <Printer className="w-3.5 h-3.5" /> Print
                            </a>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <div className="px-3 py-2 border-t border-slate-100 text-[11px] text-slate-500">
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
