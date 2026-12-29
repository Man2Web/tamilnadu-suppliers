"use client";

import React, { Suspense, useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { MessageCircle, Printer } from "lucide-react";
import WhatsAppSendDialog from "@/components/WhatsAppSendDialog";
import { iconBtn, ListSearch, ListTabs, rowOpens, ShowMore } from "@/components/documents/ListParts";
import { linesOf } from "@/components/documents/DocumentPaper";
import { formatDate, todayISO } from "@/components/makebill/shared";
import { say } from "@/components/ui/Notice";
import { formatINR } from "@/lib/calculations/financial";
import { isWaitingForOk, StatusPill } from "@/lib/statusLabels";
import type { Quotation } from "@/lib/types";

const billed = (q: Quotation) => q.status === "CONVERTED" || Boolean(q.convertedBillId);
const waiting = (q: Quotation) => isWaitingForOk(q.status) && !billed(q);
const agreed = (q: Quotation) => q.status === "ACCEPTED" && !billed(q);

const TABS: { key: string; label: string; test: (q: Quotation) => boolean; counted?: boolean; empty: string }[] = [
  { key: "open", label: "Not billed yet", test: (q) => waiting(q) || agreed(q), counted: true, empty: "No quotation is waiting." },
  { key: "waiting", label: "Waiting for customer", test: waiting, counted: true, empty: "No quotation is waiting for a customer's answer." },
  { key: "agreed", label: "Customer agreed", test: agreed, counted: true, empty: "No agreed quotation is waiting for its bill." },
  { key: "billed", label: "Bill made", test: billed, empty: "No quotation has become a bill yet." },
  { key: "no", label: "Customer said no", test: (q) => q.status === "REJECTED" && !billed(q), empty: "Nobody said no." },
  { key: "all", label: "All", test: () => true, empty: "No quotations yet." },
];

const functionDay = (q: Quotation) => String(q.deliveryDate || q.rentalStartDate || q.quotationDate || "").slice(0, 10);
const daysTo = (from: string, day: string) => Math.round((Date.parse(`${day}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);
const howFar = (n: number) => (n < 0 ? `${-n} ${n === -1 ? "day" : "days"} ago` : n === 0 ? "Today" : n === 1 ? "Tomorrow" : `In ${n} days`);

function QuotationsList() {
  const router = useRouter();
  const show = useSearchParams().get("show") || "open";
  const tab = TABS.find((t) => t.key === show) || TABS[0];
  const [quotations, setQuotations] = useState<Quotation[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [saving, setSaving] = useState<string | null>(null);
  const [limit, setLimit] = useState(100);
  const [sending, setSending] = useState<Quotation | null>(null);
  const today = todayISO();

  const load = useCallback(() => {
    fetch("/api/quotations", { credentials: "include" })
      .then(async (res) => {
        const data = await res.json().catch(() => null);
        if (!res.ok || !Array.isArray(data)) throw new Error(data?.error || "Could not load the quotations. Check the internet and try again.");
        setQuotations(data);
        setError(null);
      })
      .catch((e: Error) => setError(e.message));
  }, []);
  useEffect(load, [load]);

  // The customer agreed: only then can the quotation become a bill
  const markAgreed = async (q: Quotation) => {
    setSaving(q.id);
    try {
      const res = await fetch(`/api/quotations/${q.id}`, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ status: "ACCEPTED" }) });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "Could not save the customer's answer.");
      say(`${q.quotationNumber}: customer agreed. Press Make bill when ready.`);
      load();
    } catch (e) {
      say((e as Error).message, "problem");
    } finally {
      setSaving(null);
    }
  };

  const words = search.trim().toLowerCase();
  const found = useMemo(
    () => (quotations || []).filter((q) => !words || `${q.quotationNumber} ${q.customerName} ${q.customerPhone || ""} ${q.placeOfSupply || q.deliveryLocation || ""} ${q.eventName || ""}`.toLowerCase().includes(words)),
    [quotations, words]
  );
  const rows = useMemo(() => {
    const list = found.filter(tab.test);
    // Not billed yet: the nearest function first
    return ["open", "waiting", "agreed"].includes(tab.key) ? [...list].sort((a, b) => functionDay(a).localeCompare(functionDay(b))) : list;
  }, [found, tab]);
  const elsewhere = words ? found.length - rows.length : 0;

  return (
    <div className="space-y-4 max-w-[1600px] mx-auto pb-12">
      <h1>Quotations</h1>
      <ListTabs label="Which quotations" base="/quotations" now={tab.key} tabs={TABS.map((t) => ({ key: t.key, label: t.label, count: t.counted ? (quotations || []).filter(t.test).length : undefined }))} />
      <div className="flex flex-wrap items-center gap-3">
        <ListSearch value={search} onChange={setSearch} placeholder="Quotation no., customer, phone or hall" />
      </div>
      {elsewhere > 0 && (
        <p className="text-base">
          <Link href="/quotations?show=all" scroll={false} className="font-medium text-blue-700 underline underline-offset-4">
            {elsewhere} more {elsewhere === 1 ? "quotation" : "quotations"} with these words in the other lists
          </Link>
        </p>
      )}

      <div className="bg-white rounded-xl overflow-hidden border border-slate-200">
        {error ? (
          <p role="alert" className="p-8 text-center text-base text-rose-700">{error}</p>
        ) : !quotations ? (
          <p role="status" className="p-8 text-center text-base text-slate-600">Loading…</p>
        ) : rows.length === 0 ? (
          <p className="p-8 text-center text-base text-slate-600">{words ? "No quotations found." : tab.empty}</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="cards cards-tab w-full text-left text-base">
              <thead>
                <tr className="border-b border-slate-200 text-sm">
                  <th className="py-2.5 px-4 font-medium">Quotation no.</th>
                  <th className="py-2.5 px-3 font-medium">Customer</th>
                  <th className="py-2.5 px-3 font-medium">Function date</th>
                  <th className="py-2.5 px-3 font-medium text-right">Items</th>
                  <th className="py-2.5 px-3 font-medium text-right">Total</th>
                  <th className="py-2.5 px-3 font-medium">Status</th>
                  <th className="py-2.5 px-4"><span className="sr-only">Next step, print or send</span></th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {rows.slice(0, limit).map((q) => {
                  const away = daysTo(today, functionDay(q));
                  return (
                    <tr key={q.id} onClick={rowOpens(() => router.push(`/quotations/${q.id}`))} className="hover:bg-slate-50 cursor-pointer align-top">
                      <td data-label="Quotation no." className="card-hide py-2.5 px-4 whitespace-nowrap">
                        <Link href={`/quotations/${q.id}`} className="doc-no font-medium text-blue-700 hover:underline">{q.quotationNumber}</Link>
                        <div className="text-sm text-slate-600">
                          {formatDate(q.quotationDate)}
                          {(q.revisionNumber || 1) > 1 && ` · version ${q.revisionNumber}`}
                        </div>
                      </td>
                      <td className="card-title py-2.5 px-3">
                        <div className="font-medium text-slate-900">{q.customerName}</div>
                        <div className="text-sm font-normal text-slate-600">{[q.customerPhone, q.placeOfSupply || q.deliveryLocation].filter(Boolean).join(" · ")}</div>
                        <div className="xl:hidden text-sm font-normal text-slate-600">
                          <Link href={`/quotations/${q.id}`} className="doc-no font-medium text-blue-700">{q.quotationNumber}</Link> · {formatDate(q.quotationDate)}
                        </div>
                      </td>
                      <td data-label="Function date" className="py-2.5 px-3 whitespace-nowrap">
                        {formatDate(functionDay(q))}
                        {!billed(q) && Number.isFinite(away) && <div className={`text-sm ${away < 0 ? "text-rose-700" : away <= 1 ? "text-amber-800 font-medium" : "text-slate-600"}`}>{howFar(away)}</div>}
                      </td>
                      <td data-label="Items" className="card-hide py-2.5 px-3 text-right tabular-nums">{linesOf(q).filter((l) => l.entryType !== "note").length}</td>
                      <td data-label="Total" className="card-side py-2.5 px-3 text-right tabular-nums">{formatINR(q.grandTotal)}</td>
                      <td data-label="Status" className="py-2.5 px-3">
                        <StatusPill status={billed(q) ? "CONVERTED" : q.status} kind="ORDER" />
                        {billed(q) && q.convertedBillId && (
                          <div className="text-sm mt-0.5">
                            <Link href={`/bills/${q.convertedBillId}`} className="font-medium text-blue-700 hover:underline">{q.convertedBillNumber || "Open bill"}</Link>
                          </div>
                        )}
                      </td>
                      <td className="card-actions py-1.5 px-4">
                        <div className="flex items-center justify-end gap-1">
                          {agreed(q) && (
                            <Link href={`/quotations/${q.id}?make=1`} className="inline-flex items-center h-10 px-4 rounded-lg bg-blue-700 hover:bg-blue-800 text-white text-base font-medium whitespace-nowrap">
                              Make bill
                            </Link>
                          )}
                          {waiting(q) && (
                            <button type="button" onClick={() => markAgreed(q)} disabled={saving === q.id} title="Press when the customer agrees" className="inline-flex items-center h-10 px-4 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-900 text-base font-medium whitespace-nowrap disabled:opacity-60">
                              Customer OK&apos;d
                            </button>
                          )}
                          <a href={`/api/documents/quotation/${q.id}/pdf`} target="_blank" rel="noreferrer" title="Print quotation" aria-label={`Print quotation ${q.quotationNumber}`} className={iconBtn}>
                            <Printer className="w-5 h-5" strokeWidth={1.75} aria-hidden="true" />
                          </a>
                          <button type="button" onClick={() => setSending(q)} title="Send on WhatsApp" aria-label={`Send quotation ${q.quotationNumber} on WhatsApp`} className={iconBtn}>
                            <MessageCircle className="w-5 h-5" strokeWidth={1.75} aria-hidden="true" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
        <ShowMore shown={limit} total={rows.length} onMore={() => setLimit((n) => n + 200)} />
      </div>

      {sending && (
        <WhatsAppSendDialog
          documentType="QUOTATION"
          documentId={sending.id}
          documentNumber={sending.quotationNumber}
          customerName={sending.customerName}
          defaultPhone={sending.customerPhone}
          onClose={() => setSending(null)}
          onSent={load}
        />
      )}
    </div>
  );
}

export default function QuotationsPage() {
  return (
    <Suspense fallback={<p role="status" className="p-8 text-center text-base text-slate-600">Loading…</p>}>
      <QuotationsList />
    </Suspense>
  );
}
