"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { ExternalLink, FileText, Loader2, Paperclip, Search, X } from "lucide-react";
import type { Bill } from "@/lib/types";
import type { Attachment } from "@/lib/types/modules";
import SearchableSelect from "@/components/ui/SearchableSelect";
import AttachmentsPanel from "@/components/ui/AttachmentsPanel";
import { useAuth } from "@/lib/auth/AuthContext";

interface BillGroup {
  billId: string;
  label: string;
  bill?: Bill;
  files: Attachment[];
  latest: string;
}

const isPreviewable = (mime: string) => mime.startsWith("image/") && !/hei[cf]/.test(mime);

export default function BillAttachmentsPage() {
  const { isSuperAdmin, hasPermission } = useAuth();
  const canUpload = isSuperAdmin || hasPermission("bills:amend") || hasPermission("bills:create") || hasPermission("dispatch:manage");

  const [attachments, setAttachments] = useState<Attachment[] | null>(null);
  const [bills, setBills] = useState<Bill[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [targetBillId, setTargetBillId] = useState("");
  const [preview, setPreview] = useState<Attachment | null>(null);

  const loadAttachments = useCallback(async () => {
    const res = await fetch("/api/attachments?entityType=BILL", { credentials: "include" });
    const data = await res.json().catch(() => null);
    if (!res.ok) throw new Error(res.status === 403 ? "You do not have access to bill attachments." : data?.error || "Could not load attachments.");
    return (Array.isArray(data) ? data : []) as Attachment[];
  }, []);

  useEffect(() => {
    let ignore = false;
    loadAttachments()
      .then((list) => !ignore && setAttachments(list))
      .catch((e: Error) => !ignore && setError(e.message));
    fetch("/api/bills", { credentials: "include" })
      .then((res) => (res.ok ? res.json() : []))
      .then((data) => !ignore && Array.isArray(data) && setBills(data))
      .catch(() => {});
    return () => {
      ignore = true;
    };
  }, [loadAttachments]);

  const refresh = () => {
    loadAttachments()
      .then(setAttachments)
      .catch((e: Error) => setError(e.message));
  };

  const billById = useMemo(() => new Map(bills.map((b) => [b.id, b])), [bills]);

  const groups = useMemo(() => {
    const q = search.trim().toLowerCase();
    const map = new Map<string, BillGroup>();
    for (const a of attachments || []) {
      const bill = billById.get(a.entityId);
      const label = bill?.billNumber || a.entityLabel || "Unknown bill";
      if (q) {
        const hay = `${label} ${bill?.customerName || ""} ${a.fileName} ${a.caption || ""}`.toLowerCase();
        if (!hay.includes(q)) continue;
      }
      const g = map.get(a.entityId) || { billId: a.entityId, label, bill, files: [], latest: a.createdAt };
      g.files.push(a);
      if (a.createdAt > g.latest) g.latest = a.createdAt;
      map.set(a.entityId, g);
    }
    return [...map.values()].sort((a, b) => b.latest.localeCompare(a.latest));
  }, [attachments, billById, search]);

  const billOptions = useMemo(
    () =>
      bills
        .filter((b) => b.status !== "CANCELLED")
        .sort((a, b) => String(b.billDate).localeCompare(String(a.billDate)))
        .map((b) => ({
          value: b.id,
          label: `${b.billNumber} — ${b.customerName}`,
          searchText: `${b.billNumber} ${b.customerName} ${b.customerPhone || ""}`,
          hint: b.billDate,
        })),
    [bills]
  );
  const targetBill = targetBillId ? billById.get(targetBillId) : undefined;
  const totalFiles = attachments?.length || 0;

  return (
    <div className="space-y-6 max-w-[1600px] mx-auto pb-12">
      <div>
        <h1 className="text-xl font-semibold text-slate-900 flex items-center gap-2.5">
          <Paperclip className="w-5 h-5 text-indigo-600" />
          Bill Attachments
        </h1>
        <p className="text-xs text-slate-500 mt-1">Photos and PDF files saved against bills — delivery photos, signed copies, receipts.</p>
      </div>

      {canUpload && (
        <div className="bg-white border border-slate-200 rounded-xl p-4 shadow-xs space-y-3 text-xs">
          <div className="font-semibold text-slate-800">Add files to a bill</div>
          <div className="max-w-xl">
            <SearchableSelect
              options={billOptions}
              value={targetBillId}
              onChange={(v) => setTargetBillId(v)}
              placeholder="Choose a bill…"
              searchPlaceholder="Type bill no., customer or phone"
              emptyText="No bill matches"
              clearLabel="Clear"
              ariaLabel="Bill to attach files to"
            />
          </div>
          {targetBill && (
            <AttachmentsPanel
              key={targetBill.id}
              entityType="BILL"
              entityId={targetBill.id}
              entityLabel={targetBill.billNumber}
              canEdit
              title={`Files for ${targetBill.billNumber}`}
              onChange={refresh}
            />
          )}
        </div>
      )}

      <div className="bg-white border border-slate-200 p-3 rounded-xl flex items-center gap-3 shadow-xs">
        <div className="relative flex-1">
          <Search className="w-4 h-4 text-slate-500 absolute left-3 top-2.5" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search by bill no., customer, file name or caption"
            className="w-full pl-9 pr-3 py-2 bg-white border border-slate-300 rounded-lg text-xs text-slate-900 focus:outline-none focus:ring-1 focus:ring-indigo-500"
          />
        </div>
        {attachments && (
          <span className="text-xs text-slate-500 shrink-0">
            {totalFiles} file(s) on {new Set(attachments.map((a) => a.entityId)).size} bill(s)
          </span>
        )}
      </div>

      {error ? (
        <div className="p-6 bg-white border border-slate-200 rounded-xl text-center text-rose-700 text-xs">{error}</div>
      ) : !attachments ? (
        <div className="p-8 text-center text-slate-500 text-xs flex items-center justify-center gap-2">
          <Loader2 className="w-4 h-4 animate-spin" /> Loading…
        </div>
      ) : groups.length === 0 ? (
        <div className="p-8 bg-white border border-slate-200 rounded-xl text-center text-slate-500 text-xs">
          {totalFiles === 0 ? "No files have been attached to any bill yet." : "Nothing matches your search."}
        </div>
      ) : (
        <div className="space-y-4">
          {groups.map((g) => (
            <div key={g.billId} className="bg-white border border-slate-200 rounded-xl p-4 shadow-xs space-y-3 text-xs">
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <div>
                  <Link href={`/bills/${g.billId}`} className="font-mono font-semibold text-indigo-700 hover:underline text-sm">
                    {g.label}
                  </Link>
                  {g.bill && <span className="text-slate-500"> · {g.bill.customerName} · {g.bill.billDate}</span>}
                  {g.bill?.status === "CANCELLED" && <span className="ml-2 text-2xs px-2 py-0.5 rounded-full font-semibold border bg-rose-50 text-rose-700 border-rose-200">Cancelled</span>}
                </div>
                <Link href={`/bills/${g.billId}`} className="inline-flex items-center gap-1 text-indigo-700 font-semibold hover:underline">
                  Open bill <ExternalLink className="w-3.5 h-3.5" />
                </Link>
              </div>
              <div className="grid grid-cols-3 sm:grid-cols-4 md:grid-cols-6 lg:grid-cols-8 gap-2">
                {g.files.map((a) => {
                  const image = isPreviewable(a.mimeType);
                  return (
                    <button
                      key={a.id}
                      type="button"
                      onClick={() => (image ? setPreview(a) : window.open(`/api/attachments/${a.id}`, "_blank", "noopener"))}
                      className="border border-slate-200 rounded-lg overflow-hidden bg-slate-50 text-left hover:border-indigo-300"
                      title={a.caption || a.fileName}
                    >
                      <div className="h-20 flex items-center justify-center bg-white">
                        {image ? (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img src={`/api/attachments/${a.id}`} alt={a.caption || a.fileName} className="h-full w-full object-cover" loading="lazy" />
                        ) : (
                          <FileText className="w-8 h-8 text-slate-500" />
                        )}
                      </div>
                      <div className="px-1.5 py-1 text-2xs text-slate-700 truncate">{a.caption || a.fileName}</div>
                    </button>
                  );
                })}
              </div>
            </div>
          ))}
        </div>
      )}

      {preview && (
        <div role="dialog" aria-modal="true" aria-label={preview.fileName} className="fixed inset-0 z-[60] bg-slate-900/80 flex items-center justify-center p-4" onClick={() => setPreview(null)}>
          <div className="relative max-w-5xl max-h-full" onClick={(e) => e.stopPropagation()}>
            <button onClick={() => setPreview(null)} aria-label="Close preview" className="absolute -top-3 -right-3 bg-white rounded-full p-1.5 shadow">
              <X className="w-4 h-4" />
            </button>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={`/api/attachments/${preview.id}`} alt={preview.caption || preview.fileName} className="max-h-[85vh] max-w-full rounded-lg bg-white" />
            <div className="mt-2 text-center text-white text-xs flex items-center justify-center gap-3">
              <span>{preview.caption || preview.fileName}</span>
              <a href={`/api/attachments/${preview.id}?download=1`} className="underline font-semibold">
                Download
              </a>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
