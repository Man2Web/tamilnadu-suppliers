"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import type { AuditLog } from "@/lib/types";
import { challanWords } from "@/lib/utils/challanWords";

interface Props {
  entityType: "QUOTATION" | "BILL";
  entityId: string;
  documentNumber?: string;
  sourceQuotationId?: string | null;
  isSuperAdmin?: boolean;
  /** Changes when something was saved, so the list is read again. */
  refreshTrigger?: unknown;
}

const PAID_WORDS: Record<string, string> = { CASH: "cash", UPI: "UPI", BANK_TRANSFER: "bank transfer", CHEQUE: "cheque", ONLINE: "online", TDS: "TDS" };

/** The saved sentence in plain words: who did it is shown on its own, and codes become words. */
function plain(log: AuditLog): string {
  const text = challanWords(String(log.summary || log.details?.summary || log.actionLabel || "Changed"))
    .replace(/ by [^.:;]*?\((SUPER_ADMIN|ADMIN|BILLING|EMPLOYEE|SYSTEM)\)/g, "")
    .replace(/ via (CASH|UPI|BANK_TRANSFER|CHEQUE|ONLINE|TDS)\b/g, (_, m: string) => ` by ${PAID_WORDS[m]}`)
    .replace(/^Direct rental bill #\S+ created for /, "Bill made for ")
    .replace(/^Quotation #\S+ created for /, "Quotation made for ")
    .replace(/#(?=[A-Z])/g, "")
    .trim();
  return text.charAt(0).toUpperCase() + text.slice(1);
}

const when = (at: string) => {
  const d = new Date(at);
  if (Number.isNaN(d.getTime())) return at;
  return `${d.toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "Asia/Kolkata" })}, ${d.toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit", hour12: true, timeZone: "Asia/Kolkata" })}`;
};

/** Who did what and when, newest first. A bill made from a quotation shows the quotation's history below its own. */
export function DocumentActivityHistory({ entityType, entityId, refreshTrigger }: Props) {
  const [logs, setLogs] = useState<AuditLog[] | null>(null);
  const [quote, setQuote] = useState<{ id: string; number: string; logs: AuditLog[] } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [all, setAll] = useState(false);

  useEffect(() => {
    let on = true;
    fetch(`/api/${entityType === "QUOTATION" ? "quotations" : "bills"}/${entityId}/history`, { headers: { "Cache-Control": "no-cache" } })
      .then(async (res) => {
        const data = await res.json().catch(() => null);
        if (!on) return;
        if (!res.ok || !data) return setError(data?.error || "Could not load the history.");
        setError(null);
        setLogs(data.history || []);
        if (data.sourceQuotationId) setQuote({ id: data.sourceQuotationId, number: data.sourceQuotationNumber || "", logs: data.sourceQuotationHistory || [] });
      })
      .catch(() => on && setError("Could not load the history. Check the internet."));
    return () => {
      on = false;
    };
  }, [entityId, entityType, refreshTrigger]);

  const list = (rows: AuditLog[]) => (
    <ul className="divide-y divide-slate-100">
      {rows.map((log) => {
        const changes = (Array.isArray(log.details?.changes) ? (log.details.changes as unknown[]) : []).map(String);
        const words = plain(log);
        const extra = changes.filter((c) => !words.includes(c));
        return (
          <li key={log.id} className="py-2.5 text-base">
            <p className="text-slate-900 break-words">{words}</p>
            {extra.length > 0 && (
              <ul className="list-disc pl-5 text-slate-700">
                {extra.map((c, i) => (
                  <li key={i}>{c}</li>
                ))}
              </ul>
            )}
            <p className="text-sm text-slate-600">
              {log.actorName || "The app"} · {when(log.createdAt)}
            </p>
          </li>
        );
      })}
    </ul>
  );

  const shown = logs ? (all ? logs : logs.slice(0, 8)) : [];
  return (
    <section id="document-activity-history-section" aria-label="History" className="bg-white border border-slate-200 rounded-xl p-4 sm:p-5">
      <h2 className="text-base font-semibold text-slate-900">History</h2>
      {error ? (
        <p role="alert" className="mt-2 text-base text-rose-700">{error}</p>
      ) : !logs ? (
        <p className="mt-2 text-base text-slate-600">Loading…</p>
      ) : logs.length === 0 ? (
        <p className="mt-2 text-base text-slate-600">Nothing yet.</p>
      ) : (
        list(shown)
      )}
      {logs && logs.length > shown.length && (
        <button type="button" onClick={() => setAll(true)} className="mt-1 h-10 text-base font-medium text-blue-700">
          Show all {logs.length}
        </button>
      )}
      {quote && (
        <details className="mt-3 border-t border-slate-200 pt-3">
          <summary className="cursor-pointer text-base font-medium text-slate-900">Made from quotation {quote.number}</summary>
          <Link href={`/quotations/${quote.id}`} className="inline-flex items-center h-10 text-base font-medium text-blue-700">
            Open the quotation
          </Link>
          {list(quote.logs)}
        </details>
      )}
    </section>
  );
}
export default DocumentActivityHistory;
