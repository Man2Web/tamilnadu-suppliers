"use client";

import { useLatest } from "@/lib/utils/useLatest";
import { say } from "@/components/ui/Notice";
import React, { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import WhatsAppSendDialog from "@/components/WhatsAppSendDialog";
import {
  Plus,
  Download,
  Share2,
  CheckCircle2,
  Search,
  History,
  Eye,
  X,
} from "lucide-react";
import { Quotation } from "@/lib/types";
import { formatINR } from "@/lib/calculations/financial";
import { quoteDateSummary } from "@/lib/calculations/quoteDates";
import { StatusPill, isWaitingForOk } from "@/lib/statusLabels";
import { formatDate, formatDateTime } from "@/components/makebill/shared";

// Not billed yet: waiting for the customer's OK, or OK'd and waiting for a bill entry
const OPEN_STATUSES = new Set(["DRAFT", "ISSUED", "SENT", "ACCEPTED", "REQUIRES_REVISION"]);
const todayInIndia = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date());
const daysBetween = (from: string, to: string) =>
  Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);
const deliveryDay = (q: Quotation) => String(q.deliveryDate || q.rentalStartDate || q.quotationDate || "").slice(0, 10);

function DueBadge({ daysAway }: { daysAway: number }) {
  if (daysAway < 0)
    return <span className="pill pill-red">{-daysAway} day{daysAway === -1 ? "" : "s"} late</span>;
  if (daysAway === 0)
    return <span className="pill pill-orange">Today</span>;
  if (daysAway === 1)
    return <span className="pill pill-blue">Tomorrow</span>;
  return <span className="text-xs text-slate-500">In {daysAway} days</span>;
}

// Notes and headings between the items are not items
const countItems = (q: Quotation) =>
  q.documentLines?.length
    ? q.documentLines.filter((l) => l.entryType !== "note").length
    : (q.items?.length ? q.items : (q.branches || []).flatMap((b) => b.items || [])).length;

export default function QuotationsPage() {
  const [quotations, setQuotations] = useState<Quotation[]>([]);
  // The choice above the list whose quotations are on the screen; another one = still loading
  const [loadedFor, setLoadedFor] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  // Opens on the quotations still to be billed (what the old Order list showed)
  const [statusFilter, setStatusFilter] = useState("OPEN");
  // Quotation being marked as OK'd (its button waits while it saves)
  const [convertingId, setConvertingId] = useState<string | null>(null);

  // History Modal State
  const [historyQuote, setHistoryQuote] = useState<Quotation | null>(null);

  const ask = useLatest();
  const loadQuotations = () => {
    const isLatest = ask();
    fetch(`/api/quotations?status=${encodeURIComponent(statusFilter === "OPEN" ? "" : statusFilter)}`)
      .then((res) => res.json())
      .then((data) => {
        if (isLatest() && Array.isArray(data)) setQuotations(data);
      })
      .catch(() => {})
      .finally(() => isLatest() && setLoadedFor(statusFilter));
  };

  useEffect(() => {
    loadQuotations();
  }, [statusFilter]);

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
      say(e instanceof Error ? e.message : "Could not mark it as OK'd.", "problem");
    } finally {
      setConvertingId(null);
    }
  };

  // Send on WhatsApp: the PDF and a short message, no link
  const [waDoc, setWaDoc] = useState<Quotation | null>(null);
  const handleWhatsApp = (quote: Quotation) => setWaDoc(quote);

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
            Shows quotations not billed yet, nearest delivery first. When the customer agrees, press &ldquo;Customer OK&apos;d&rdquo;, then &ldquo;Make bill entry&rdquo;.
          </p>
        </div>

        <Link
          href="/quotations/create"
          className="inline-flex shrink-0 items-center gap-2 h-11 px-5 whitespace-nowrap rounded-lg bg-blue-700 hover:bg-blue-800 text-white text-base font-medium transition-colors"
        >
          <Plus className="w-5 h-5" strokeWidth={1.75} />
          <span>New quotation</span>
        </Link>
      </div>

      {/* Filter Bar */}
      <div className="bg-white border border-slate-200 p-3 rounded-xl flex flex-col sm:flex-row sm:items-center gap-3 shadow-xs">
        <div className="relative flex-1">
          <Search className="w-4 h-4 absolute left-3 top-3 text-slate-500" />
          <input
            type="text"
            placeholder="Quotation no., customer name or phone"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="w-full bg-slate-50 border border-slate-200 rounded-lg pl-9 pr-3 h-10 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-indigo-500"
          />
        </div>

        <select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
          className="w-full sm:w-auto h-10 bg-slate-50 border border-slate-200 rounded-lg px-3 text-sm text-slate-700 focus:outline-none"
        >
          <option value="OPEN">Not billed yet</option>
          <option value="">All quotations</option>
          <option value="ISSUED">Waiting for OK</option>
          <option value="SENT">Sent – waiting for OK</option>
          <option value="ACCEPTED">Customer OK&apos;d – make bill entry</option>
          <option value="CONVERTED">Bill made</option>
          <option value="REJECTED">Customer said no</option>
        </select>
      </div>

      {/* Table */}
      <div className="bg-white rounded-xl overflow-hidden border border-slate-200 shadow-xs">
        <div className="overflow-x-auto">
          <table className="cards cards-tab w-full text-left text-xs">
            <thead>
              <tr className="bg-slate-50 text-slate-600 font-semibold border-b border-slate-200 text-xs">
                <th className="py-3 px-4">Quotation no.</th>
                <th className="py-3 px-3">Customer</th>
                <th className="py-3 px-3">Date</th>
                <th className="py-3 px-3 text-center">Items</th>
                <th className="py-3 px-3 text-right">Total</th>
                <th className="py-3 px-3 text-center">Status</th>
                <th className="py-3 px-4 text-right"><span className="sr-only">Actions</span></th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 bg-white">
              {filtered.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-8 text-center text-slate-500">
                    {loadedFor !== statusFilter ? "Loading quotations…" : statusFilter === "OPEN" ? "No quotations waiting. Choose “All quotations” to see old ones." : "No quotations found."}
                  </td>
                </tr>
              ) : (
                filtered.map((q) => (
                  <tr key={q.id} className="hover:bg-slate-50 transition">
                    <td data-label="Quotation no." className="py-3 px-4 font-mono font-semibold text-indigo-600 whitespace-nowrap">
                      <Link
                        href={`/quotations/${q.id}`}
                        className="hover:underline flex items-center gap-1.5"
                      >
                        <span>{q.quotationNumber}</span>
                        {(q.revisionNumber || 1) > 1 && (
                          <span className="pill pill-orange">
                            Rev {q.revisionNumber}
                          </span>
                        )}
                      </Link>
                    </td>
                    <td className="card-title py-3 px-3 font-medium text-slate-900">
                      {q.customerName}
                      <div className="text-xs font-normal text-slate-500">{q.companySnapshot?.displayName || "Tamilnadu Suppliers"}</div>
                    </td>
                    <td data-label="Date" className="py-3 px-3 text-slate-700">
                      {quoteDateSummary(q).text.replace(/\d{4}-\d{2}-\d{2}/g, (d) => formatDate(d))}
                      {statusFilter === "OPEN" && deliveryDay(q) && (
                        <div className="mt-1">
                          <DueBadge daysAway={daysBetween(today, deliveryDay(q))} />
                        </div>
                      )}
                    </td>
                    <td data-label="Items" className="py-3 px-3 text-center font-mono font-semibold text-blue-600">
                      {countItems(q)}
                    </td>
                    <td data-label="Total" className="card-side py-3 px-3 text-right font-mono font-semibold text-slate-900">
                      {formatINR(q.grandTotal)}
                    </td>
                    <td data-label="Status" className="py-3 px-3 text-center">
                      <StatusPill status={q.status} kind="ORDER" />
                    </td>
                    <td className="card-actions py-3 px-4 text-right space-x-1.5 whitespace-nowrap">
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
                        // One place makes the bill: the quotation page's Make bill entry box (opened by ?make=1)
                        <Link
                          href={`/quotations/${q.id}?make=1`}
                          className="inline-flex items-center gap-1 text-xs bg-emerald-600 hover:bg-emerald-700 text-white font-semibold px-2.5 py-1 rounded shadow-xs transition"
                        >
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          <span>Make bill entry</span>
                        </Link>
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
        <div className="fixed inset-0 z-50 bg-slate-900/40 backdrop-blur-xs flex items-start justify-center p-4 overflow-y-auto overscroll-contain [&>*]:my-auto">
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
                className="w-10 h-10 shrink-0 inline-flex items-center justify-center rounded-full text-slate-500 hover:bg-slate-100 hover:text-slate-800"
                              aria-label="Close"
              >
                <X className="w-5 h-5" strokeWidth={1.75} aria-hidden="true" />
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
                      Saved on {formatDateTime(rev.createdAt)}
                    </span>
                  </div>

                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 pt-1 border-t border-slate-200 text-xs">
                    <div>
                      <span className="text-slate-500 block">Dates</span>
                      <span className="font-medium text-slate-700">{quoteDateSummary(rev).text}</span>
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

      {waDoc && (
        <WhatsAppSendDialog
          documentType="QUOTATION"
          documentId={waDoc.id}
          documentNumber={waDoc.quotationNumber}
          customerName={waDoc.customerName}
          defaultPhone={waDoc.customerPhone}
          onClose={() => setWaDoc(null)}
          onSent={() => loadQuotations()}
        />
      )}
    </div>
  );
}
