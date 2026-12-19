"use client";

import React, { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import {
  Plus,
  Download,
  Share2,
  CheckCircle2,
  Search,
  History,
  Calendar,
  X,
  Eye,
} from "lucide-react";
import { Quotation, QuotationRevision } from "@/lib/types";
import { formatINR } from "@/lib/calculations/financial";
import { StatusPill, isWaitingForOk } from "@/lib/statusLabels";

// Not billed yet: waiting for the customer's OK, or OK'd and waiting for a bill entry
const OPEN_STATUSES = new Set(["DRAFT", "ISSUED", "SENT", "ACCEPTED", "REQUIRES_REVISION"]);
const todayInIndia = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date());
const daysBetween = (from: string, to: string) =>
  Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);
const deliveryDay = (q: Quotation) => String(q.deliveryDate || q.rentalStartDate || q.quotationDate || "").slice(0, 10);

function DueBadge({ daysAway }: { daysAway: number }) {
  if (daysAway < 0)
    return <span className="px-2 py-0.5 rounded-full bg-rose-50 text-rose-700 border border-rose-200 text-xs font-medium">{-daysAway} day{daysAway === -1 ? "" : "s"} late</span>;
  if (daysAway === 0)
    return <span className="px-2 py-0.5 rounded-full bg-amber-50 text-amber-800 border border-amber-200 text-xs font-medium">Today</span>;
  if (daysAway === 1)
    return <span className="px-2 py-0.5 rounded-full bg-blue-50 text-blue-800 border border-blue-200 text-xs font-medium">Tomorrow</span>;
  return <span className="text-xs text-slate-500">In {daysAway} days</span>;
}

export default function QuotationsPage() {
  const [quotations, setQuotations] = useState<Quotation[]>([]);
  const [search, setSearch] = useState("");
  // Opens on the quotations still to be billed (what the old Order list showed)
  const [statusFilter, setStatusFilter] = useState("OPEN");
  const [convertingId, setConvertingId] = useState<string | null>(null);

  // Conversion Modal with single Advance Paid (₹) input
  const [convertModalQuote, setConvertModalQuote] = useState<Quotation | null>(null);
  const [advancePaidInput, setAdvancePaidInput] = useState<number>(0);
  const [paymentModeInput, setPaymentModeInput] = useState<string>("CASH");

  // History Modal State
  const [historyQuote, setHistoryQuote] = useState<Quotation | null>(null);

  const loadQuotations = () => {
    fetch(`/api/quotations?status=${encodeURIComponent(statusFilter === "OPEN" ? "" : statusFilter)}`)
      .then((res) => res.json())
      .then((data) => {
        if (Array.isArray(data)) setQuotations(data);
      });
  };

  useEffect(() => {
    loadQuotations();
  }, [statusFilter]);

  const handleConfirmConvert = async () => {
    if (!convertModalQuote) return;
    setConvertingId(convertModalQuote.id);
    try {
      const res = await fetch(`/api/quotations/${convertModalQuote.id}/convert`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          advancePaid: advancePaidInput,
          paymentMethod: paymentModeInput,
        }),
      });
      const data = await res.json();
      if (data.success) {
        alert(`Bill made: ${data.bill?.billNumber || ""}. It is a Draft until you share, print or mark it as sent.`);
        setConvertModalQuote(null);
        loadQuotations();
      } else {
        alert(data.error || "Could not make the bill.");
      }
    } catch (e: any) {
      alert(e.message);
    } finally {
      setConvertingId(null);
    }
  };

  // The customer agreed: only an OK'd quotation can become a bill.
  const markOk = async (quote: Quotation) => {
    setConvertingId(quote.id);
    try {
      const res = await fetch(`/api/quotations/${quote.id}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status: "ACCEPTED" }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Could not mark it as OK'd.");
      loadQuotations();
    } catch (e) {
      alert(e instanceof Error ? e.message : "Could not mark it as OK'd.");
    } finally {
      setConvertingId(null);
    }
  };

  const handleWhatsApp = async (quote: Quotation) => {
    const phone = prompt("Enter customer WhatsApp phone number:", quote.customerPhone);
    if (!phone) return;

    try {
      const res = await fetch("/api/whatsapp/share", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          documentType: "QUOTATION",
          documentId: quote.id,
          phone,
        }),
      });
      const data = await res.json();
      if (data.handoffUrl) {
        window.open(data.handoffUrl, "_blank");
      }
    } catch (e: any) {
      alert(e.message);
    }
  };

  const today = todayInIndia();
  const filtered = useMemo(() => {
    const term = search.trim().toLowerCase();
    const rows = quotations.filter((q) => {
      if (statusFilter === "OPEN" && (!OPEN_STATUSES.has(q.status) || q.convertedBillId)) return false;
      if (!term) return true;
      return [q.quotationNumber, q.customerName, q.customerPhone, q.deliveryLocation, q.eventName]
        .some((v) => v && String(v).toLowerCase().includes(term));
    });
    // Not billed yet: nearest delivery first
    return statusFilter === "OPEN" ? [...rows].sort((a, b) => deliveryDay(a).localeCompare(deliveryDay(b))) : rows;
  }, [quotations, search, statusFilter]);

  return (
    <div className="space-y-6 max-w-[1600px] mx-auto pb-12">
      {/* Header */}
      <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold text-slate-900">Quotations</h1>
          <p className="text-sm text-slate-600 mt-1">
            Shows quotations not billed yet, nearest delivery first. When the customer agrees, press &ldquo;Customer OK&apos;d&rdquo;, then &ldquo;Make bill&rdquo;.
          </p>
        </div>

        <Link
          href="/quotations/create"
          className="inline-flex items-center gap-2 h-11 px-5 rounded-lg bg-blue-700 hover:bg-blue-800 text-white text-base font-medium transition-colors"
        >
          <Plus className="w-5 h-5" strokeWidth={1.75} />
          <span>New quotation</span>
        </Link>
      </div>

      {/* Filter Bar */}
      <div className="bg-white border border-slate-200 p-3 rounded-xl flex items-center gap-3 shadow-xs">
        <div className="relative flex-1">
          <Search className="w-4 h-4 absolute left-3 top-2.5 text-slate-500" />
          <input
            type="text"
            placeholder="Quotation no., customer name or phone"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="w-full bg-slate-50 border border-slate-200 rounded-lg pl-9 pr-3 py-1.5 text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-indigo-500"
          />
        </div>

        <select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
          className="bg-slate-50 border border-slate-200 rounded-lg px-3 py-1.5 text-xs text-slate-700 focus:outline-none"
        >
          <option value="OPEN">Not billed yet</option>
          <option value="">All quotations</option>
          <option value="ISSUED">Waiting for OK</option>
          <option value="SENT">Sent – waiting for OK</option>
          <option value="ACCEPTED">Customer OK&apos;d – make bill</option>
          <option value="CONVERTED">Bill made</option>
          <option value="REJECTED">Customer said no</option>
        </select>
      </div>

      {/* Table */}
      <div className="bg-white rounded-xl overflow-hidden border border-slate-200 shadow-xs">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="bg-slate-50 text-slate-600 font-semibold border-b border-slate-200 text-xs">
                <th className="py-3 px-4">Quotation no.</th>
                <th className="py-3 px-3">Company</th>
                <th className="py-3 px-3">Customer</th>
                <th className="py-3 px-3">From – to</th>
                <th className="py-3 px-3 text-center">Items</th>
                <th className="py-3 px-3 text-right">Total</th>
                <th className="py-3 px-3 text-center">Status</th>
                <th className="py-3 px-4 text-right"><span className="sr-only">Actions</span></th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 bg-white">
              {filtered.length === 0 ? (
                <tr>
                  <td colSpan={8} className="py-8 text-center text-slate-500">
                    {statusFilter === "OPEN" ? "No quotations waiting. Choose “All quotations” to see old ones." : "No quotations found."}
                  </td>
                </tr>
              ) : (
                filtered.map((q) => (
                  <tr key={q.id} className="hover:bg-slate-50 transition">
                    <td className="py-3 px-4 font-mono font-semibold text-indigo-600">
                      <Link
                        href={`/quotations/${q.id}`}
                        className="hover:underline flex items-center gap-1.5"
                      >
                        <span>{q.quotationNumber}</span>
                        {(q.revisionNumber || 1) > 1 && (
                          <span className="text-2xs px-1.5 py-0.2 rounded font-semibold bg-amber-100 text-amber-800">
                            Rev {q.revisionNumber}
                          </span>
                        )}
                      </Link>
                    </td>
                    <td className="py-3 px-3 text-slate-600 truncate max-w-[150px]">
                      {q.companySnapshot?.displayName || "Tamilnadu Suppliers"}
                    </td>
                    <td className="py-3 px-3 font-medium text-slate-900">{q.customerName}</td>
                    <td className="py-3 px-3 text-slate-500 font-mono text-xs">
                      {q.rentalStartDate} to {q.rentalEndDate} ({q.rentalDays}d)
                      {statusFilter === "OPEN" && deliveryDay(q) && (
                        <div className="mt-1 font-sans">
                          <DueBadge daysAway={daysBetween(today, deliveryDay(q))} />
                        </div>
                      )}
                    </td>
                    <td className="py-3 px-3 text-center font-mono font-semibold text-blue-600">
                      {(q.items || (q.branches || []).flatMap((b) => b.items) || []).length}
                    </td>
                    <td className="py-3 px-3 text-right font-mono font-semibold text-slate-900">
                      {formatINR(q.grandTotal)}
                    </td>
                    <td className="py-3 px-3 text-center">
                      <StatusPill status={q.status} kind="ORDER" />
                    </td>
                    <td className="py-3 px-4 text-right space-x-1.5 whitespace-nowrap">
                      {/* View / Edit Action */}
                      <Link
                        href={`/quotations/${q.id}`}
                        className={`inline-flex items-center gap-1 text-xs px-2 py-1 rounded transition font-semibold ${
                          q.status === "CONVERTED" || Boolean(q.convertedBillId)
                            ? "bg-slate-100 hover:bg-slate-200 text-slate-700 border border-slate-200"
                            : "bg-indigo-50 hover:bg-indigo-100 text-indigo-700 border border-indigo-200"
                        }`}
                        title={q.status === "CONVERTED" || Boolean(q.convertedBillId) ? "View Quotation" : "Edit Quotation"}
                      >
                        <Eye className="w-3 h-3 text-indigo-600" />
                        <span>{q.status === "CONVERTED" || Boolean(q.convertedBillId) ? "View Quotation" : "Edit Quotation"}</span>
                      </Link>
                      {/* Revision History */}
                      {q.revisionHistory && q.revisionHistory.length > 0 && (
                        <button
                          onClick={() => setHistoryQuote(q)}
                          className="inline-flex items-center gap-1 text-xs bg-slate-100 hover:bg-slate-200 text-slate-700 border border-slate-200 px-2 py-1 rounded transition"
                          title="View Previous Revisions"
                        >
                          <History className="w-3 h-3 text-amber-600" />
                          <span>History ({q.revisionHistory.length})</span>
                        </button>
                      )}

                      <a
                        href={`/api/documents/quotation/${q.id}/pdf`}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1 text-xs bg-slate-100 hover:bg-slate-200 text-slate-700 border border-slate-200 px-2 py-1 rounded transition"
                        title="Download PDF"
                      >
                        <Download className="w-3 h-3 text-blue-600" />
                        <span>PDF</span>
                      </a>

                      <button
                        onClick={() => handleWhatsApp(q)}
                        className="inline-flex items-center gap-1 text-xs bg-emerald-50 hover:bg-emerald-100 text-emerald-700 border border-emerald-200 px-2 py-1 rounded transition"
                        title="Share WhatsApp"
                      >
                        <Share2 className="w-3 h-3 text-emerald-600" />
                      </button>

                      {q.status === "CONVERTED" || q.convertedBillId ? (
                        <span className="text-2xs text-slate-500 font-mono">
                          Bill: {q.convertedBillNumber}
                        </span>
                      ) : q.status === "ACCEPTED" ? (
                        <button
                          onClick={() => {
                            setConvertModalQuote(q);
                            setAdvancePaidInput(0);
                          }}
                          disabled={convertingId === q.id}
                          className="inline-flex items-center gap-1 text-xs bg-emerald-600 hover:bg-emerald-700 text-white font-semibold px-2.5 py-1 rounded shadow-xs transition"
                        >
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          <span>Make bill</span>
                        </button>
                      ) : isWaitingForOk(q.status) ? (
                        <button
                          onClick={() => markOk(q)}
                          disabled={convertingId === q.id}
                          className="inline-flex items-center gap-1 text-xs bg-blue-700 hover:bg-blue-800 text-white font-semibold px-2.5 py-1 rounded shadow-xs transition disabled:opacity-50"
                          title="Press when the customer agrees to this quotation"
                        >
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          <span>Customer OK&apos;d</span>
                        </button>
                      ) : null}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Revision History Modal */}
      {historyQuote && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-2xl w-full p-6 space-y-4 shadow-xl border border-slate-200 max-h-[85vh] overflow-y-auto">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <div>
                <h3 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
                  <History className="w-4 h-4 text-amber-600" />
                  Revision History — {historyQuote.quotationNumber}
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Current: <strong className="text-slate-800">Revision {historyQuote.revisionNumber || 1}</strong> • Total {historyQuote.revisionHistory?.length || 0} historical revisions preserved
                </p>
              </div>
              <button
                onClick={() => setHistoryQuote(null)}
                className="text-slate-500 hover:text-slate-600 text-sm font-semibold"
              >
                ✕
              </button>
            </div>

            <div className="space-y-3">
              {(historyQuote.revisionHistory || []).map((rev, idx) => (
                <div key={idx} className="p-3 bg-slate-50 border border-slate-200 rounded-xl space-y-2 text-xs">
                  <div className="flex items-center justify-between">
                    <span className="font-semibold text-slate-900 font-mono text-sm">
                      Revision #{rev.revisionNumber}
                    </span>
                    <span className="text-slate-500 text-xs font-mono">
                      Archived: {new Date(rev.createdAt).toLocaleString()}
                    </span>
                  </div>

                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 pt-1 border-t border-slate-200 text-xs">
                    <div>
                      <span className="text-slate-500 block">Dates</span>
                      <span className="font-medium text-slate-700">{rev.rentalStartDate} to {rev.rentalEndDate} ({rev.rentalDays}d)</span>
                    </div>
                    <div>
                      <span className="text-slate-500 block">Items</span>
                      <span className="font-medium text-slate-700">{(rev.items || rev.branches?.flatMap(b => b.items) || []).length} items</span>
                    </div>
                    <div>
                      <span className="text-slate-500 block">Grand Total</span>
                      <span className="font-semibold font-mono text-slate-900">{formatINR(rev.grandTotal)}</span>
                    </div>
                    <div>
                      <span className="text-slate-500 block">Notes</span>
                      <span className="text-slate-600 truncate">{rev.notes || "None"}</span>
                    </div>
                  </div>
                </div>
              ))}
            </div>

            <div className="flex justify-end pt-3 border-t border-slate-100">
              <button
                onClick={() => setHistoryQuote(null)}
                className="px-4 py-1.5 text-xs bg-slate-100 hover:bg-slate-200 text-slate-700 font-semibold rounded-lg transition"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Quotation-to-Bill Conversion Modal with Single Advance Paid (₹) Input */}
      {convertModalQuote && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-md w-full p-6 space-y-4 shadow-xl border border-slate-200">
            <div className="flex items-center justify-between pb-3 border-b border-slate-200">
              <div>
                <h3 className="text-base font-semibold text-slate-900 flex items-center gap-2">
                  <CheckCircle2 className="w-5 h-5 text-indigo-600" />
                  Make bill from this quotation
                </h3>
                <p className="text-xs text-slate-500 font-medium">
                  #{convertModalQuote.quotationNumber} • {convertModalQuote.customerName}
                </p>
              </div>
              <button
                onClick={() => setConvertModalQuote(null)}
                className="text-slate-500 hover:text-slate-600 p-1 rounded-lg"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="space-y-4 text-xs">
              {/* Grand Total Preserved */}
              <div className="p-3.5 bg-slate-50 rounded-xl border border-slate-200 flex items-center justify-between">
                <div>
                  <span className="text-2xs font-semibold text-slate-500 block">
                    Preserved Quotation Grand Total
                  </span>
                  <span className="text-lg font-semibold text-slate-900">
                    {formatINR(convertModalQuote.grandTotal)}
                  </span>
                </div>
                <div className="text-right text-xs text-slate-500 font-medium">
                  {convertModalQuote.rentalDays || 1} rental day(s)
                </div>
              </div>

              {/* Single Advance Paid (₹) Field */}
              <div>
                <label className="block text-slate-800 font-semibold mb-1.5 text-xs">
                  Advance paid now (₹)
                </label>
                <input
                  type="number"
                  min="0"
                  max={convertModalQuote.grandTotal}
                  value={advancePaidInput === 0 ? "" : advancePaidInput}
                  onChange={(e) => {
                    const val = Number(e.target.value) || 0;
                    setAdvancePaidInput(Math.min(convertModalQuote.grandTotal, Math.max(0, val)));
                  }}
                  placeholder="0.00"
                  className="w-full bg-slate-50 border border-slate-300 focus:bg-white focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20 rounded-xl px-3.5 py-2.5 text-sm font-mono font-semibold text-slate-900 outline-none transition"
                />
                <p className="text-xs text-slate-500 mt-1">
                  Money the customer is paying today, if any.
                </p>
              </div>

              {/* Payment Mode Selection */}
              <div>
                <label className="block text-slate-700 font-semibold mb-1">
                  Paid by
                </label>
                <select
                  value={paymentModeInput}
                  onChange={(e) => setPaymentModeInput(e.target.value)}
                  className="w-full bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-xs text-slate-800"
                >
                  <option value="CASH">Cash</option>
                  <option value="UPI">UPI / GPay / PhonePe</option>
                  <option value="BANK_TRANSFER">Bank transfer</option>
                  <option value="CHEQUE">Cheque</option>
                </select>
              </div>

              {/* Live Remaining Balance Calculation */}
              <div className="p-3.5 bg-indigo-50/60 rounded-xl border border-indigo-100 space-y-2">
                <div className="flex justify-between text-slate-600">
                  <span>Total</span>
                  <span className="font-mono font-semibold text-slate-900">
                    {formatINR(convertModalQuote.grandTotal)}
                  </span>
                </div>
                <div className="flex justify-between text-indigo-700">
                  <span>Advance paid</span>
                  <span className="font-mono font-semibold">
                    - {formatINR(advancePaidInput)}
                  </span>
                </div>
                <div className="pt-2 border-t border-indigo-200 flex justify-between text-sm font-semibold text-slate-900">
                  <span>Balance to pay</span>
                  <span className="font-mono text-indigo-700">
                    {formatINR(Math.max(0, convertModalQuote.grandTotal - advancePaidInput))}
                  </span>
                </div>
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-100">
              <button
                onClick={() => setConvertModalQuote(null)}
                className="h-11 px-4 text-base text-slate-700 border border-slate-300 hover:bg-slate-50 rounded-lg transition"
              >
                Cancel
              </button>
              <button
                onClick={handleConfirmConvert}
                disabled={convertingId === convertModalQuote.id}
                className="h-11 px-5 text-base font-medium bg-blue-700 hover:bg-blue-800 text-white rounded-lg transition disabled:opacity-50"
              >
                {convertingId === convertModalQuote.id ? "Making bill…" : "Make bill"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
