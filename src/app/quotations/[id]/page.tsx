"use client";

import React, { use, useCallback, useEffect, useRef, useState } from "react";
import { OtherCompany, useOtherCompany } from "@/components/company/OtherCompany";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowLeft, ArrowRight, CheckCircle2, Download, Loader2, Pencil, Printer, Share2, Trash2 } from "lucide-react";
import NumberInput from "@/components/ui/NumberInput";
import { say } from "@/components/ui/Notice";
import WhatsAppSendDialog from "@/components/WhatsAppSendDialog";
import DocumentPaper from "@/components/documents/DocumentPaper";
import { isGstRegistered } from "@/lib/calculations/financial";
import { KeyHint } from "@/components/layout/KeysHelp";
import PaperChoice from "@/components/documents/PaperChoice";
import { DocumentActivityHistory } from "@/components/history/DocumentActivityHistory";
import { formatDate, primaryBtn, secondaryBtn } from "@/components/makebill/shared";
import { useAuth } from "@/lib/auth/AuthContext";
import { formatINR } from "@/lib/calculations/financial";
import { isWaitingForOk, orderStatusLabel } from "@/lib/statusLabels";
import { takeSavedMessage } from "@/lib/utils/savedMessage";
import type { Quotation } from "@/lib/types";

const toolBtn =
  "inline-flex items-center justify-center gap-1.5 min-h-10 py-1.5 px-4 rounded-lg bg-white hover:bg-slate-50 border border-slate-300 text-slate-800 text-sm font-medium transition-colors disabled:opacity-60";
const boxCls = "w-full h-11 px-3 rounded-lg border border-slate-300 bg-white text-base text-slate-900";

/**
 * One quotation: the paper as it prints, one clear next step (customer's answer, then make the bill), and the history.
 * Changes are made with Edit quotation.
 */
export default function QuotationPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const router = useRouter();
  const { fetchWithAuth, isSuperAdmin, hasPermission } = useAuth();
  const [quotation, setQuotation] = useState<Quotation | null>(null);
  const otherCompany = useOtherCompany(quotation);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [showWhatsApp, setShowWhatsApp] = useState(false);
  const [showMakeBill, setShowMakeBill] = useState(false);
  const [advance, setAdvance] = useState(0);
  const [paidBy, setPaidBy] = useState("CASH");
  const [historyKey, setHistoryKey] = useState(0);
  const arrived = useRef(false);

  const load = useCallback(async () => {
    try {
      const res = await fetchWithAuth(`/api/quotations/${id}`);
      const data = await res.json().catch(() => null);
      if (!res.ok || !data) throw new Error(data?.error || "Could not load this quotation. Check the internet and try again.");
      setQuotation(data);
      if (arrived.current) return;
      arrived.current = true;
      setSaved(takeSavedMessage(id));
      // Opened from the Quotations list with ?make=1: open the Make bill box once
      if (new URLSearchParams(window.location.search).get("make") === "1") {
        window.history.replaceState(null, "", window.location.pathname);
        if (data.status === "ACCEPTED" && !data.convertedBillId) setShowMakeBill(true);
      }
    } catch (e) {
      setError((e as Error).message);
    }
  }, [fetchWithAuth, id]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    load();
  }, [load]);

  if (error) {
    return (
      <div className="max-w-xl mx-auto mt-10 bg-white border border-slate-200 rounded-xl p-6 text-center">
        <p role="alert" className="text-lg text-slate-900">{error === "Quotation not found" ? "This quotation could not be found." : error}</p>
        <Link href="/quotations" className={`${primaryBtn} mt-4`}>
          Back to quotations
        </Link>
      </div>
    );
  }
  if (!quotation) {
    return (
      <p role="status" className="mt-16 flex items-center justify-center gap-2 text-base text-slate-600">
        <Loader2 className="w-5 h-5 animate-spin" aria-hidden="true" /> Loading quotation…
      </p>
    );
  }

  if (otherCompany) return <OtherCompany company={otherCompany} word="quotation" />;

  const billMade = quotation.status === "CONVERTED" || Boolean(quotation.convertedBillId);
  const cancelled = quotation.status === "CANCELLED";
  const agreed = quotation.status === "ACCEPTED" && !billMade;
  const saidNo = quotation.status === "REJECTED";
  const waiting = isWaitingForOk(quotation.status) && !billMade;
  const canEdit = !billMade && !cancelled && (isSuperAdmin || hasPermission("quotations:edit"));
  const total = Number(quotation.grandTotal) || 0;
  const advanceTooBig = Math.round(advance * 100) > Math.round(total * 100);
  const older = quotation.revisionHistory || [];

  const changeStatus = async (status: "ACCEPTED" | "REJECTED" | "ISSUED") => {
    setBusy(true);
    try {
      const res = await fetchWithAuth(`/api/quotations/${id}`, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ status }) });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "Could not save the customer's answer.");
      if (data.quotation) setQuotation(data.quotation);
      setHistoryKey((k) => k + 1);
    } catch (e) {
      say((e as Error).message, "problem");
    } finally {
      setBusy(false);
    }
  };

  const makeBill = async () => {
    if (busy || !agreed || advanceTooBig) return;
    setBusy(true);
    try {
      const res = await fetchWithAuth(`/api/quotations/${id}/convert`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ advancePaid: advance, paymentMethod: paidBy }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.bill?.id) throw new Error(data.error || "Could not make the bill.");
      router.push(`/bills/${data.bill.id}`);
    } catch (e) {
      say((e as Error).message, "problem");
      setBusy(false);
    }
  };

  const step = billMade
    ? { title: `Bill made: ${quotation.convertedBillNumber || "open the bill"}`, text: "This quotation is locked now. Make any change on the bill." }
    : cancelled
    ? { title: "Quotation cancelled", text: "Nothing more to do." }
    : saidNo
    ? { title: "The customer said no", text: "If the customer agrees later, press Customer agreed now." }
    : agreed
    ? {
        title: "Customer agreed. Make the bill",
        text: `${quotation.acceptedAt ? `Agreed on ${formatDate(quotation.acceptedAt)}${quotation.acceptedBy ? `, marked by ${quotation.acceptedBy}` : ""}. ` : ""}If you change the amount, ask the customer again.`,
      }
    : {
        title: quotation.sentAt || quotation.status === "SENT" ? "Waiting for the customer's answer" : "Send it to the customer",
        text: quotation.sentAt ? `Sent on ${formatDate(quotation.sentAt)}. When the customer agrees, press Customer OK'd.` : "Send it on WhatsApp or print it. When the customer agrees, press Customer OK'd.",
      };

  const deleteQuotation = async () => {
    if (!window.confirm(`Delete quotation ${quotation.quotationNumber} of ${quotation.customerName}? It moves to the cancelled quotations.`)) return;
    setBusy(true);
    try {
      const res = await fetchWithAuth(`/api/quotations/${id}`, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ status: "CANCELLED" }) });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "Could not delete the quotation. Please try again.");
      say(`Quotation ${quotation.quotationNumber} deleted.`);
      router.push("/quotations");
    } catch (e) {
      say((e as Error).message, "problem");
      setBusy(false);
    }
  };

  return (
    <div className="max-w-[1600px] mx-auto space-y-4 pb-16">
      <header>
        <Link href="/quotations" className="inline-flex items-center gap-1.5 text-sm font-medium text-slate-600 hover:text-slate-900">
          <ArrowLeft className="w-4 h-4" aria-hidden="true" /> All quotations
        </Link>
        <div className="mt-1 flex flex-wrap items-start justify-between gap-x-8 gap-y-3">
          <div className="min-w-0">
            <div className="flex items-center gap-2.5 flex-wrap">
              <h1>Quotation {quotation.quotationNumber}</h1>
              <span className={`pill ${billMade ? "pill-green" : agreed ? "pill-blue" : saidNo || cancelled ? "pill-red" : "pill-orange"}`}>
                {orderStatusLabel(billMade ? "CONVERTED" : quotation.status)}
              </span>
            </div>
            <p className="text-base text-slate-700 mt-0.5">
              <span className="font-medium text-slate-900">{quotation.customerName}</span>
              {quotation.customerPhone && (
                <>
                  {" · "}
                  <a href={`tel:${quotation.customerPhone}`} className="tabular-nums">{quotation.customerPhone}</a>
                </>
              )}
            </p>
          </div>
          <dl className="sm:text-right tabular-nums">
            <dt className="text-sm text-slate-600">Total</dt>
            <dd className="text-xl font-bold text-slate-900">{formatINR(total)}</dd>
          </dl>
        </div>
        <div className="mt-3 flex items-center gap-2 flex-wrap">
          {canEdit && (
            <Link href={`/quotations/${id}/edit`} className={toolBtn}>
              <Pencil className="w-4 h-4" aria-hidden="true" /> Edit quotation <KeyHint>Ctrl+E</KeyHint>
            </Link>
          )}
          {canEdit && (
            <button type="button" disabled={busy} onClick={deleteQuotation} className={`${toolBtn} order-last !text-rose-700`}>
              <Trash2 className="w-4 h-4" aria-hidden="true" /> Delete
            </button>
          )}
          <button type="button" onClick={() => setShowWhatsApp(true)} className={toolBtn}>
            <Share2 className="w-4 h-4 text-emerald-600" aria-hidden="true" /> Send on WhatsApp
          </button>
          {!isGstRegistered(quotation.taxType) && <PaperChoice />}
          <a href={`/api/documents/quotation/${id}/pdf`} target="_blank" rel="noreferrer" className={toolBtn}>
            <Printer className="w-4 h-4" aria-hidden="true" /> Print <KeyHint>Ctrl+P</KeyHint>
          </a>
          <a href={`/api/documents/quotation/${id}/pdf?download=1`} download className={toolBtn} title="Save the quotation as a PDF file">
            <Download className="w-4 h-4" aria-hidden="true" /> Download
          </a>
        </div>
      </header>

      {saved && (
        <p role="status" className="flex items-center gap-2 rounded-xl border border-emerald-300 bg-emerald-50 px-4 py-3 text-base text-emerald-900">
          <CheckCircle2 className="w-5 h-5 shrink-0" aria-hidden="true" /> {saved}
        </p>
      )}

      <section aria-label="What to do next" className="bg-white border border-slate-200 rounded-xl p-4 sm:px-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="min-w-0">
          <h2 className="text-lg font-semibold text-slate-900">{step.title}</h2>
          <p className="text-base text-slate-600">{step.text}</p>
        </div>
        <div className="shrink-0 flex flex-wrap items-center gap-2">
          {waiting && (
            <button type="button" onClick={() => changeStatus("REJECTED")} disabled={busy} className={secondaryBtn}>
              Customer said no
            </button>
          )}
          {(waiting || saidNo) && (
            <button type="button" onClick={() => changeStatus("ACCEPTED")} disabled={busy} className={primaryBtn}>
              {saidNo ? "Customer agreed now" : "Customer OK'd"}
            </button>
          )}
          {agreed && (
            <>
              <button type="button" onClick={() => changeStatus("ISSUED")} disabled={busy} className={secondaryBtn}>
                Not agreed yet
              </button>
              <button
                type="button"
                onClick={() => {
                  setAdvance(0);
                  setShowMakeBill(true);
                }}
                className={primaryBtn}
              >
                Make bill
              </button>
            </>
          )}
          {billMade && quotation.convertedBillId && (
            <Link href={`/bills/${quotation.convertedBillId}`} className={primaryBtn}>
              Open bill <ArrowRight className="w-5 h-5" aria-hidden="true" />
            </Link>
          )}
        </div>
      </section>

      <DocumentPaper kind="quotation" doc={quotation} />

      {older.length > 0 && (
        <details className="max-w-[56rem] mx-auto bg-white border border-slate-200 rounded-xl">
          <summary className="cursor-pointer px-5 py-3 text-base font-medium text-slate-900">Earlier versions ({older.length})</summary>
          <ul className="border-t border-slate-200 divide-y divide-slate-100">
            {older.map((r) => (
              <li key={r.revisionNumber} className="px-5 py-2.5 flex flex-wrap justify-between gap-x-6 text-base">
                <span>
                  Version {r.revisionNumber}, {formatDate(r.createdAt)}
                  {r.reason && <span className="text-slate-600"> · {r.reason}</span>}
                </span>
                <span className="tabular-nums">
                  {(r.items || []).length} items · {formatINR(r.grandTotal)}
                </span>
              </li>
            ))}
          </ul>
        </details>
      )}

      <div className="max-w-[56rem] mx-auto">
        <DocumentActivityHistory entityType="QUOTATION" entityId={quotation.id} documentNumber={quotation.quotationNumber} isSuperAdmin={isSuperAdmin} refreshTrigger={historyKey} />
      </div>

      {showMakeBill && agreed && (
        <div role="dialog" aria-modal="true" aria-labelledby="make-bill-title" className="fixed inset-0 z-[60] bg-slate-900/50 flex items-start justify-center p-4 overflow-y-auto overscroll-contain [&>*]:my-auto">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              makeBill();
            }}
            className="bg-white rounded-xl w-full max-w-md p-5 space-y-4"
          >
            <div>
              <h2 id="make-bill-title" className="text-lg font-semibold text-slate-900">Make the bill</h2>
              <p className="text-base text-slate-600 mt-0.5">
                For {quotation.customerName}, total {formatINR(total)}. Same items, rates and date as the quotation.
              </p>
            </div>
            <div>
              <label htmlFor="make-bill-advance" className="block text-base font-medium text-slate-800 mb-1">Advance paid now (₹)</label>
              <NumberInput id="make-bill-advance" min="0" step="0.01" value={advance || ""} onChange={(e) => setAdvance(Math.max(0, Number(e.target.value) || 0))} placeholder="0" className={boxCls} />
              {advanceTooBig ? (
                <p role="alert" className="text-sm text-rose-700 mt-1">The advance cannot be more than the bill total {formatINR(total)}.</p>
              ) : (
                <p className="text-sm text-slate-600 mt-1">
                  {Number(quotation.advanceRequired) > 0 ? `Asked for: ${formatINR(Number(quotation.advanceRequired))}. ` : ""}Type only money the customer has really paid.
                </p>
              )}
            </div>
            {advance > 0 && (
              <div>
                <label htmlFor="make-bill-paid-by" className="block text-base font-medium text-slate-800 mb-1">Paid by</label>
                <select id="make-bill-paid-by" value={paidBy} onChange={(e) => setPaidBy(e.target.value)} className={boxCls}>
                  <option value="CASH">Cash</option>
                  <option value="UPI">UPI / GPay / PhonePe</option>
                  <option value="BANK_TRANSFER">Bank transfer</option>
                  <option value="CHEQUE">Cheque</option>
                </select>
              </div>
            )}
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setShowMakeBill(false)} disabled={busy} className={secondaryBtn}>
                Cancel
              </button>
              <button type="submit" disabled={busy || advanceTooBig} className={primaryBtn}>
                {busy ? "Making the bill…" : "Make bill"}
              </button>
            </div>
          </form>
        </div>
      )}

      {showWhatsApp && (
        <WhatsAppSendDialog
          documentType="QUOTATION"
          documentId={quotation.id}
          documentNumber={quotation.quotationNumber}
          customerName={quotation.customerName}
          defaultPhone={quotation.customerPhone}
          onClose={() => setShowWhatsApp(false)}
          onSent={() => {
            load();
            setHistoryKey((k) => k + 1);
          }}
        />
      )}
    </div>
  );
}
