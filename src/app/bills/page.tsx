"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import WhatsAppSendDialog from "@/components/WhatsAppSendDialog";
import { Plus, Printer, Search, MessageCircle, Download } from "lucide-react";
import { Bill } from "@/lib/types";
import { formatINR } from "@/lib/calculations/financial";
import { StatusPill } from "@/lib/statusLabels";
import { INVOICE_STAGES, invoiceStage, invoiceStageInfo, type InvoiceStage } from "@/lib/books/invoiceStatus";
import { formatDate } from "@/components/makebill/shared";

const todayIST = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date());

// Open bills (not finished, not cancelled): one row per bill, plain words, one "Open" button per row.
// Finished and cancelled bills have their own pages.

// Where the goods are. Words differ from the money words below, so the two never clash.
const GOODS_FILTERS: { value: string; label: string; statuses: string[] }[] = [
  { value: "", label: "All", statuses: [] },
  { value: "BOOKED", label: "Booked", statuses: ["DRAFT", "ISSUED", "ACTIVE"] },
  { value: "OUT", label: "Goods out", statuses: ["OUT_ON_RENT", "PARTIALLY_RETURNED"] },
  { value: "BACK", label: "Goods back", statuses: ["PENDING_SETTLEMENT"] },
  { value: "CHECK", label: "Damage check", statuses: ["RETURN_INSPECTION"] },
];

const FINISHED_OR_CANCELLED = ["CLOSED", "SETTLED", "PAID", "CANCELLED"];

export default function BillsPage() {
  const [bills, setBills] = useState<Bill[] | null>(null);
  const [search, setSearch] = useState("");
  const [goodsFilter, setGoodsFilter] = useState("");
  const [stageFilter, setStageFilter] = useState<"" | InvoiceStage>("");
  const today = todayIST();

  useEffect(() => {
    let cancelled = false;
    fetch(`/api/bills`)
      .then((res) => res.json())
      .then((data) => {
        if (!cancelled) setBills(Array.isArray(data) ? data.filter((b: Bill) => !FINISHED_OR_CANCELLED.includes(String(b.status))) : []);
      })
      .catch(() => !cancelled && setBills([]));
    return () => {
      cancelled = true;
    };
  }, []);

  // Send on WhatsApp: the PDF and a short message, no link
  const [waDoc, setWaDoc] = useState<Bill | null>(null);
  const handleWhatsApp = (bill: Bill) => setWaDoc(bill);

  const q = search.trim().toLowerCase();
  const goodsStatuses = GOODS_FILTERS.find((g) => g.value === goodsFilter)?.statuses || [];
  const filtered = (bills || []).filter(
    (b) =>
      (!q ||
        b.billNumber.toLowerCase().includes(q) ||
        b.customerName.toLowerCase().includes(q) ||
        String(b.customerPhone || "").includes(q)) &&
      (goodsStatuses.length === 0 || goodsStatuses.includes(String(b.status))) &&
      (!stageFilter || invoiceStage(b, today) === stageFilter)
  );

  return (
    <div className="space-y-5 max-w-[1600px] mx-auto pb-12">
      {/* Header */}
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold text-slate-900">Bills</h1>
          <p className="text-sm text-slate-600 mt-1">
            Open bills. Click a bill to send goods, record returns or take payment. Finished and cancelled bills are on their own pages.
          </p>
        </div>

        <Link
          href="/bills/create"
          className="inline-flex items-center gap-2 h-11 px-5 rounded-lg bg-blue-700 hover:bg-blue-800 text-white text-base font-medium transition-colors"
        >
          <Plus className="w-5 h-5" strokeWidth={1.75} />
          New bill entry
        </Link>
      </div>

      {/* Search and filter */}
      <div className="bg-white border border-slate-200 p-3 rounded-xl flex flex-wrap items-center gap-3">
        <label className="relative flex-1 min-w-64">
          <span className="sr-only">Search</span>
          <Search className="w-5 h-5 absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" strokeWidth={1.75} />
          <input
            type="text"
            placeholder="Bill no., customer name or phone"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="w-full h-11 bg-white border border-slate-300 rounded-lg pl-10 pr-3 text-base text-slate-900 focus:outline-none focus:border-blue-600 focus:ring-4 focus:ring-blue-100"
          />
        </label>

        <label className="flex items-center gap-2 text-sm text-slate-600 max-sm:w-full max-sm:justify-between [&>select]:max-sm:w-3/4">
          Goods
          <select
            value={goodsFilter}
            onChange={(e) => setGoodsFilter(e.target.value)}
            className="h-11 bg-white border border-slate-300 rounded-lg px-3 text-base text-slate-900 focus:outline-none focus:border-blue-600"
          >
            {GOODS_FILTERS.map((s) => (
              <option key={s.value} value={s.value}>
                {s.label}
              </option>
            ))}
          </select>
        </label>

        <label className="flex items-center gap-2 text-sm text-slate-600 max-sm:w-full max-sm:justify-between [&>select]:max-sm:w-3/4">
          Money
          <select
            value={stageFilter}
            onChange={(e) => setStageFilter(e.target.value as "" | InvoiceStage)}
            className="h-11 bg-white border border-slate-300 rounded-lg px-3 text-base text-slate-900 focus:outline-none focus:border-blue-600"
          >
            <option value="">All</option>
            {INVOICE_STAGES.filter((s) => s.key !== "CANCELLED").map((s) => (
              <option key={s.key} value={s.key}>
                {s.label}
              </option>
            ))}
          </select>
        </label>
      </div>

      {/* Table */}
      <div className="bg-white rounded-xl overflow-hidden border border-slate-200">
        <div className="overflow-x-auto">
          <table className="cards cards-tab w-full text-left text-sm">
            <thead>
              <tr className="bg-slate-50 text-slate-600 border-b border-slate-200">
                <th className="py-3 px-4 font-medium">Bill no.</th>
                <th className="py-3 px-3 font-medium">Date</th>
                <th className="py-3 px-3 font-medium">Customer</th>
                <th className="py-3 px-3 font-medium text-right">Total</th>
                <th className="py-3 px-3 font-medium text-right">Balance to pay</th>
                <th className="py-3 px-3 font-medium">Status</th>
                <th className="py-3 px-4 font-medium text-right">
                  <span className="sr-only">Actions</span>
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 bg-white">
              {bills === null ? (
                <tr>
                  <td colSpan={7} className="py-10 text-center text-base text-slate-500">
                    Loading…
                  </td>
                </tr>
              ) : filtered.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-10 text-center text-base text-slate-500">
                    No bills found.
                  </td>
                </tr>
              ) : (
                filtered.map((b) => (
                  <tr key={b.id} className="hover:bg-slate-50 transition-colors">
                    <td data-label="Bill no." className="py-3 px-4">
                      <Link href={`/bills/${b.id}`} className="font-mono font-medium text-blue-800 hover:underline whitespace-nowrap">
                        {b.billNumber}
                      </Link>
                      {b.isOverdue && (
                        <span className="ml-2 pill pill-red">
                          Late
                        </span>
                      )}
                    </td>
                    <td data-label="Date" className="py-3 px-3 text-slate-700 tabular-nums">
                      <span className="whitespace-nowrap">{formatDate(b.billDate)}</span>
                      {b.expectedReturnDate && (
                        <div className="text-xs text-slate-500">
                          Back by <span className="whitespace-nowrap">{formatDate(b.expectedReturnDate)}</span>
                        </div>
                      )}
                    </td>
                    <td className="card-title py-3 px-3">
                      <div className="text-slate-900">{b.customerName}</div>
                      {b.customerPhone && <div className="text-xs text-slate-500 tabular-nums">{b.customerPhone}</div>}
                    </td>
                    <td data-label="Total" className="card-side py-3 px-3 text-right tabular-nums text-slate-900">
                      {formatINR(b.grandTotal)}
                      {(b.amountPaid || 0) + (b.advancePaid || 0) > 0 && (
                        <div className="text-xs text-slate-500">Paid {formatINR((b.amountPaid || 0) + (b.advancePaid || 0))}</div>
                      )}
                    </td>
                    <td data-label="Balance to pay"
                      className={`py-3 px-3 text-right tabular-nums font-medium ${
                        (b.balanceDue || 0) > 0 ? "text-rose-700" : "text-slate-500"
                      }`}
                    >
                      {formatINR(b.balanceDue)}
                    </td>
                    <td data-label="Status" className="py-3 px-3">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <StatusPill status={b.status} />
                        {b.status !== "CANCELLED" &&
                          (() => {
                            const stage = invoiceStageInfo(invoiceStage(b, today));
                            return (
                              <span title={stage.hint} className={`pill ${stage.badge}`}>
                                {stage.label}
                              </span>
                            );
                          })()}
                      </div>
                    </td>
                    <td className="card-actions py-3 px-4">
                      <div className="flex items-center justify-end gap-1.5">
                        <a
                          href={`/api/documents/bill/${b.id}/pdf`}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center justify-center w-9 h-9 rounded-lg border border-slate-200 text-slate-600 hover:bg-slate-100 transition-colors"
                          title="Print bill"
                          aria-label={`Print bill ${b.billNumber}`}
                        >
                          <Printer className="w-[18px] h-[18px]" strokeWidth={1.75} />
                        </a>
                        <a
                          href={`/api/documents/bill/${b.id}/pdf?download=1`}
                          download
                          className="inline-flex items-center justify-center w-9 h-9 rounded-lg border border-slate-200 text-slate-600 hover:bg-slate-100 transition-colors"
                          title="Download bill"
                          aria-label={`Download bill ${b.billNumber}`}
                        >
                          <Download className="w-[18px] h-[18px]" strokeWidth={1.75} />
                        </a>
                        <button
                          type="button"
                          onClick={() => handleWhatsApp(b)}
                          className="inline-flex items-center justify-center w-9 h-9 rounded-lg border border-slate-200 text-slate-600 hover:bg-slate-100 transition-colors"
                          title="Send on WhatsApp"
                          aria-label={`Send bill ${b.billNumber} on WhatsApp`}
                        >
                          <MessageCircle className="w-[18px] h-[18px]" strokeWidth={1.75} />
                        </button>
                        <Link
                          href={`/bills/${b.id}`}
                          className="inline-flex items-center h-9 px-3 rounded-lg bg-blue-50 hover:bg-blue-100 text-blue-800 border border-blue-200 font-medium transition-colors"
                        >
                          Open
                        </Link>
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
      {waDoc && (
        <WhatsAppSendDialog
          documentType="BILL"
          documentId={waDoc.id}
          documentNumber={waDoc.billNumber}
          customerName={waDoc.customerName}
          defaultPhone={waDoc.customerPhone}
          onClose={() => setWaDoc(null)}
        />
      )}
    </div>
  );
}
