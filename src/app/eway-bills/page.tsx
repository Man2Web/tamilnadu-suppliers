"use client";

import React, { Suspense, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { FileCheck2, Loader2, Paperclip, Pencil, Plus, Search, Trash2, X } from "lucide-react";
import { useAuth } from "@/lib/auth/AuthContext";
import { ROUTE_PERMISSIONS } from "@/lib/auth/routePermissions";
import { formatINR } from "@/lib/calculations/financial";
import SearchableSelect from "@/components/ui/SearchableSelect";
import AttachmentsPanel from "@/components/ui/AttachmentsPanel";
import type { Bill } from "@/lib/types";
import type { EwayBill } from "@/lib/types/modules";

const MODES = [
  { value: "ROAD", label: "Road" },
  { value: "RAIL", label: "Rail" },
  { value: "AIR", label: "Air" },
  { value: "SHIP", label: "Ship" },
] as const;

const EMPTY_FORM = {
  id: "",
  ewayBillNumber: "",
  ewayDate: "",
  validUntil: "",
  billId: "",
  billNumber: "",
  customerName: "",
  documentValue: "",
  fromPlace: "",
  toPlace: "",
  distanceKm: "",
  vehicleNumber: "",
  transporterName: "",
  transporterId: "",
  transportMode: "ROAD",
  notes: "",
};

const todayLocal = () => new Date().toLocaleDateString("en-CA"); // YYYY-MM-DD in the user's time zone
const formatDate = (d?: string | null) =>
  d ? new Date(`${d.slice(0, 10)}T00:00:00`).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" }) : "—";
const formatEwb = (n: string) => (/^\d{12}$/.test(n) ? `${n.slice(0, 4)} ${n.slice(4, 8)} ${n.slice(8)}` : n);
const addDays = (date: string, days: number) => {
  const d = new Date(`${date}T00:00:00`);
  d.setDate(d.getDate() + days);
  return d.toLocaleDateString("en-CA");
};

export default function EwayBillsPage() {
  return (
    <Suspense fallback={<div className="py-10 text-center text-xs text-slate-500">Loading e-way bills…</div>}>
      <EwayFromUrl />
    </Suspense>
  );
}

/** Reads ?q= (top-menu search) and ?billId= (link from a bill). */
function EwayFromUrl() {
  const params = useSearchParams();
  const q = params.get("q") || "";
  const billId = params.get("billId") || "";
  return <EwayScreen key={`${q}|${billId}`} initialQuery={q} initialBillId={billId} />;
}

function EwayScreen({ initialQuery, initialBillId }: { initialQuery: string; initialBillId: string }) {
  const { hasPermission, loading: authLoading } = useAuth();
  const canView = ROUTE_PERMISSIONS.ewayRead.some((p) => hasPermission(p));
  const canManage = ROUTE_PERMISSIONS.ewayManage.some((p) => hasPermission(p));

  const [items, setItems] = useState<EwayBill[]>([]);
  const [bills, setBills] = useState<Bill[]>([]);
  const [loading, setLoading] = useState(true);
  const [reloadKey, setReloadKey] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [search, setSearch] = useState(initialQuery);
  const [billFilter, setBillFilter] = useState(initialBillId);
  const [validity, setValidity] = useState("");
  const [today] = useState(todayLocal);

  const [showForm, setShowForm] = useState(false);
  const [form, setForm] = useState(EMPTY_FORM);
  const [saving, setSaving] = useState(false);
  const [filesFor, setFilesFor] = useState<EwayBill | null>(null);

  useEffect(() => {
    let cancelled = false;
    fetch("/api/bills", { credentials: "include" })
      .then((r) => r.json().catch(() => []))
      .then((data) => {
        if (!cancelled && Array.isArray(data)) setBills(data);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    fetch("/api/eway-bills", { credentials: "include" })
      .then(async (res) => {
        const data = await res.json().catch(() => ({}));
        if (cancelled) return;
        if (!res.ok) throw new Error(data.error || "Could not load e-way bills.");
        setItems(Array.isArray(data) ? data : []);
      })
      .catch((e: Error) => !cancelled && setError(e.message))
      .finally(() => !cancelled && setLoading(false));
    return () => {
      cancelled = true;
    };
  }, [reloadKey]);

  const billById = useMemo(() => new Map(bills.map((b) => [b.id, b])), [bills]);
  const billOptions = useMemo(
    () =>
      bills
        .filter((b) => b.status !== "CANCELLED" && b.status !== "DRAFT")
        .map((b) => ({
          value: b.id,
          label: b.billNumber,
          hint: `${b.customerName} · ${formatINR(b.grandTotal)}`,
          searchText: `${b.customerName} ${b.customerPhone || ""} ${b.deliveryLocation || ""}`,
        })),
    [bills]
  );

  const isExpired = (e: EwayBill) => Boolean(e.validUntil) && String(e.validUntil).slice(0, 10) < today;

  const visible = useMemo(() => {
    const needle = search.trim().toLowerCase().replace(/\s+/g, " ");
    const compact = needle.replace(/\s+/g, "");
    return items.filter((e) => {
      if (billFilter && e.billId !== billFilter) return false;
      if (validity === "valid" && isExpired(e)) return false;
      if (validity === "expired" && !isExpired(e)) return false;
      if (!needle) return true;
      return (
        e.ewayBillNumber.includes(compact) ||
        [e.billNumber, e.customerName, e.vehicleNumber, e.transporterName, e.fromPlace, e.toPlace, e.notes].some((f) =>
          String(f || "").toLowerCase().includes(needle)
        ) ||
        String(e.vehicleNumber || "").toLowerCase().includes(compact)
      );
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [items, search, billFilter, validity, today]);

  const openNew = () => {
    const lastFrom = items.find((e) => e.fromPlace)?.fromPlace || "";
    const base = { ...EMPTY_FORM, ewayDate: todayLocal(), fromPlace: lastFrom };
    const bill = billFilter ? billById.get(billFilter) : undefined;
    setForm(bill ? withBill(base, bill) : base);
    setError(null);
    setShowForm(true);
  };

  const openEdit = (e: EwayBill) => {
    setForm({
      id: e.id,
      ewayBillNumber: e.ewayBillNumber,
      ewayDate: String(e.ewayDate || "").slice(0, 10),
      validUntil: e.validUntil ? String(e.validUntil).slice(0, 10) : "",
      billId: e.billId || "",
      billNumber: e.billNumber || "",
      customerName: e.customerName || "",
      documentValue: e.documentValue ? String(e.documentValue) : "",
      fromPlace: e.fromPlace || "",
      toPlace: e.toPlace || "",
      distanceKm: e.distanceKm === null || e.distanceKm === undefined ? "" : String(e.distanceKm),
      vehicleNumber: e.vehicleNumber || "",
      transporterName: e.transporterName || "",
      transporterId: e.transporterId || "",
      transportMode: e.transportMode || "ROAD",
      notes: e.notes || "",
    });
    setError(null);
    setShowForm(true);
    window.scrollTo({ top: 0, behavior: "smooth" });
  };

  const chooseBill = (billId: string) => {
    const bill = billById.get(billId);
    setForm((f) => (bill ? withBill(f, bill) : { ...f, billId: "", billNumber: "", customerName: "" }));
  };

  const suggestValidity = () => {
    const km = Number(form.distanceKm);
    if (!form.ewayDate || !(km > 0)) {
      setError("Enter the e-way bill date and the distance first.");
      return;
    }
    setForm((f) => ({ ...f, validUntil: addDays(f.ewayDate, Math.max(1, Math.ceil(km / 200))) }));
  };

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    const number = form.ewayBillNumber.replace(/\s+/g, "");
    if (!/^\d{12}$/.test(number)) {
      setError("E-way bill number must be 12 digits.");
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const { id, ...rest } = form;
      const body = {
        ...rest,
        ewayBillNumber: number,
        validUntil: rest.validUntil || null,
        billId: rest.billId || null,
        documentValue: Number(rest.documentValue) || 0,
        distanceKm: rest.distanceKm === "" ? null : Number(rest.distanceKm),
      };
      const res = await fetch(id ? `/api/eway-bills/${id}` : "/api/eway-bills", {
        method: id ? "PUT" : "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "Could not save the e-way bill.");
      setNotice(`E-way bill ${formatEwb(data.ewayBillNumber || number)} ${id ? "updated" : "saved"}.`);
      setShowForm(false);
      setReloadKey((k) => k + 1);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Something went wrong. Please try again.");
    } finally {
      setSaving(false);
    }
  };

  const remove = async (e: EwayBill) => {
    if (!window.confirm(`Delete e-way bill ${formatEwb(e.ewayBillNumber)} from this list? This only removes our record; it does not cancel it on the e-way bill portal.`))
      return;
    setError(null);
    const res = await fetch(`/api/eway-bills/${e.id}`, { method: "DELETE", credentials: "include" });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) setError(data.error || "Could not delete the e-way bill.");
    else setNotice(`E-way bill ${formatEwb(e.ewayBillNumber)} deleted.`);
    setReloadKey((k) => k + 1);
  };

  const input = (key: keyof typeof EMPTY_FORM, label: string, props: React.InputHTMLAttributes<HTMLInputElement> = {}) => (
    <label className="space-y-1">
      <span className="font-semibold text-slate-700">{label}</span>
      <input
        type="text"
        value={form[key]}
        onChange={(e) => setForm((f) => ({ ...f, [key]: e.target.value }))}
        className="w-full bg-white border border-slate-300 rounded-lg px-3 py-2 text-slate-900"
        {...props}
      />
    </label>
  );

  // Wait for the sign-in check before deciding access, so nobody sees a false "no permission" message.

  if (authLoading) return <div className="py-12 text-center text-xs text-slate-500">Loading…</div>;

  if (!canView) {
    return (
      <div className="max-w-3xl mx-auto p-6 bg-amber-50 border border-amber-200 rounded-xl text-sm text-amber-800">
        You do not have permission to view e-way bills.
      </div>
    );
  }

  const filteredBill = billFilter ? billById.get(billFilter) : undefined;

  return (
    <div className="space-y-6 max-w-[1600px] mx-auto pb-12">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold text-slate-900 flex items-center gap-2.5">
            <FileCheck2 className="w-6 h-6 text-blue-600" />
            E-way bills
          </h1>
          <p className="text-xs text-slate-500 mt-1">
            Record e-way bills made on the GST e-way bill portal against our bills, with vehicle details and a copy of the e-way bill.
          </p>
        </div>
        {canManage && (
          <button onClick={openNew} className="text-xs font-semibold px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-white flex items-center gap-1.5 self-start sm:self-auto">
            <Plus className="w-3.5 h-3.5" /> Add e-way bill
          </button>
        )}
      </div>

      {error && (
        <div className="p-3 bg-rose-50 border border-rose-200 rounded-lg text-xs text-rose-800 flex items-start justify-between gap-2">
          <span>{error}</span>
          <button onClick={() => setError(null)} aria-label="Dismiss" className="text-rose-600">
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}
      {notice && (
        <div className="p-3 bg-emerald-50 border border-emerald-200 rounded-lg text-xs text-emerald-800 flex items-start justify-between gap-2">
          <span>{notice}</span>
          <button onClick={() => setNotice(null)} aria-label="Dismiss" className="text-emerald-600">
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {showForm && canManage && (
        <form onSubmit={save} className="bg-white border border-blue-200 rounded-xl p-4 shadow-xs space-y-3 text-xs">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold text-slate-900">{form.id ? `Edit e-way bill ${formatEwb(form.ewayBillNumber)}` : "Add e-way bill"}</h2>
            <button type="button" onClick={() => setShowForm(false)} aria-label="Close" className="text-slate-500 hover:text-slate-800">
              <X className="w-4 h-4" />
            </button>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
            {input("ewayBillNumber", "E-way bill no. (12 digits) *", { required: true, inputMode: "numeric", maxLength: 14, placeholder: "1234 5678 9012", className: "w-full bg-white border border-slate-300 rounded-lg px-3 py-2 text-slate-900 font-mono" })}
            {input("ewayDate", "E-way bill date *", { type: "date", required: true })}
            <div className="space-y-1">
              <span className="font-semibold text-slate-700">Valid until</span>
              <div className="flex gap-1.5">
                <input
                  type="date"
                  value={form.validUntil}
                  onChange={(e) => setForm((f) => ({ ...f, validUntil: e.target.value }))}
                  className="flex-1 min-w-0 bg-white border border-slate-300 rounded-lg px-3 py-2 text-slate-900"
                />
                <button
                  type="button"
                  onClick={suggestValidity}
                  title="1 day for every 200 km (road, normal goods). Check against the e-way bill."
                  className="px-2 rounded-lg border border-slate-300 bg-slate-50 hover:bg-slate-100 text-slate-700 font-semibold"
                >
                  Suggest
                </button>
              </div>
            </div>
            <div className="space-y-1">
              <span className="font-semibold text-slate-700">Our bill</span>
              <SearchableSelect
                options={billOptions}
                value={form.billId}
                onChange={chooseBill}
                placeholder="Choose bill"
                searchPlaceholder="Type bill no. or customer…"
                clearLabel="No bill"
                ariaLabel="Our bill"
              />
            </div>
            {input("customerName", "Customer")}
            {input("documentValue", "Document value (₹)", { type: "number", min: 0, step: "0.01" })}
            {input("fromPlace", "From place", { placeholder: "e.g. Vellore" })}
            {input("toPlace", "To place")}
            {input("distanceKm", "Distance (km)", { type: "number", min: 0, step: "1" })}
            <label className="space-y-1">
              <span className="font-semibold text-slate-700">Transport mode</span>
              <select
                value={form.transportMode}
                onChange={(e) => setForm((f) => ({ ...f, transportMode: e.target.value }))}
                className="w-full bg-white border border-slate-300 rounded-lg px-3 py-2 text-slate-900"
              >
                {MODES.map((m) => (
                  <option key={m.value} value={m.value}>
                    {m.label}
                  </option>
                ))}
              </select>
            </label>
            {input("vehicleNumber", "Vehicle no.", { placeholder: "TN23AB1234", className: "w-full bg-white border border-slate-300 rounded-lg px-3 py-2 text-slate-900 font-mono uppercase" })}
            {input("transporterName", "Transporter name")}
            {input("transporterId", "Transporter ID / GSTIN", { maxLength: 15, className: "w-full bg-white border border-slate-300 rounded-lg px-3 py-2 text-slate-900 font-mono uppercase" })}
            <label className="space-y-1 md:col-span-3">
              <span className="font-semibold text-slate-700">Notes</span>
              <input
                type="text"
                value={form.notes}
                onChange={(e) => setForm((f) => ({ ...f, notes: e.target.value }))}
                className="w-full bg-white border border-slate-300 rounded-lg px-3 py-2 text-slate-900"
              />
            </label>
          </div>
          <p className="text-xs text-slate-500">After saving, use Files on the e-way bill to attach a photo or PDF of it.</p>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setShowForm(false)} className="text-xs font-semibold px-4 py-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-700">
              Cancel
            </button>
            <button type="submit" disabled={saving} className="text-xs font-semibold px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-white flex items-center gap-1.5 disabled:opacity-60">
              {saving && <Loader2 className="w-3.5 h-3.5 animate-spin" />} Save e-way bill
            </button>
          </div>
        </form>
      )}

      <div className="bg-white border border-slate-200 p-3 rounded-xl flex flex-col md:flex-row md:items-center gap-3 shadow-xs">
        <div className="relative flex-1">
          <Search className="w-3.5 h-3.5 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search e-way bill no., bill no., customer, vehicle or place…"
            className="w-full bg-slate-50 border border-slate-200 rounded-lg pl-9 pr-3 py-1.5 text-xs"
          />
        </div>
        <select
          value={validity}
          onChange={(e) => setValidity(e.target.value)}
          aria-label="Filter by validity"
          className="bg-slate-50 border border-slate-200 rounded-lg px-3 py-1.5 text-xs md:w-40"
        >
          <option value="">All</option>
          <option value="valid">Still valid</option>
          <option value="expired">Expired</option>
        </select>
        {billFilter && (
          <span className="pill pill-blue">
            Bill {filteredBill?.billNumber || ""}
            <button onClick={() => setBillFilter("")} aria-label="Show all bills" className="text-blue-600">
              <X className="w-3 h-3" />
            </button>
          </span>
        )}
      </div>

      <div className="bg-white rounded-xl overflow-x-auto border border-slate-200 shadow-sm">
        <table className="cards cards-tab w-full text-left text-xs">
          <thead>
            <tr className="bg-slate-50 text-slate-600 font-semibold border-b border-slate-200 text-xs">
              <th className="py-3 px-3">E-way bill no.</th>
              <th className="py-3 px-3">Date</th>
              <th className="py-3 px-3">Valid until</th>
              <th className="py-3 px-3">Bill / customer</th>
              <th className="py-3 px-3 text-right">Value</th>
              <th className="py-3 px-3">Route</th>
              <th className="py-3 px-3">Vehicle / transporter</th>
              <th className="py-3 px-3 text-right">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {loading ? (
              <tr>
                <td colSpan={8} className="py-8 text-center text-slate-500">
                  <Loader2 className="w-4 h-4 animate-spin inline mr-2" /> Loading…
                </td>
              </tr>
            ) : visible.length === 0 ? (
              <tr>
                <td colSpan={8} className="py-8 text-center text-slate-500">
                  {items.length === 0 ? "No e-way bills entered yet." : "No e-way bills match the filter."}
                </td>
              </tr>
            ) : (
              visible.map((e) => {
                const expired = isExpired(e);
                return (
                  <tr key={e.id} className="hover:bg-slate-50">
                    <td className="card-title py-3 px-3 font-mono font-semibold text-slate-900 whitespace-nowrap">{formatEwb(e.ewayBillNumber)}</td>
                    <td data-label="Date" className="py-3 px-3 text-slate-700 whitespace-nowrap">{formatDate(e.ewayDate)}</td>
                    <td data-label="Valid until" className="py-3 px-3 whitespace-nowrap">
                      {e.validUntil ? (
                        <>
                          <span className="text-slate-700">{formatDate(e.validUntil)}</span>{" "}
                          <span
                            className={`text-2xs px-2 py-0.5 rounded-full font-semibold border ${
                              expired ? "bg-rose-50 text-rose-700 border-rose-200" : "bg-emerald-50 text-emerald-700 border-emerald-200"
                            }`}
                          >
                            {expired ? "Expired" : "Valid"}
                          </span>
                        </>
                      ) : (
                        <span className="text-slate-500">—</span>
                      )}
                    </td>
                    <td data-label="Bill / customer" className="py-3 px-3">
                      {e.billId && e.billNumber ? (
                        <Link href={`/bills/${e.billId}`} className="font-semibold text-blue-700 hover:underline">
                          {e.billNumber}
                        </Link>
                      ) : (
                        <span className="font-semibold text-slate-700">{e.billNumber || "—"}</span>
                      )}
                      {e.customerName && <div className="text-slate-500">{e.customerName}</div>}
                    </td>
                    <td data-label="Value" className="card-side py-3 px-3 text-right font-semibold text-slate-900">{e.documentValue ? formatINR(e.documentValue) : "—"}</td>
                    <td data-label="Route" className="py-3 px-3 text-slate-700">
                      {e.fromPlace || e.toPlace ? `${e.fromPlace || "?"} → ${e.toPlace || "?"}` : "—"}
                      {e.distanceKm ? <div className="text-slate-500">{e.distanceKm} km · {MODES.find((m) => m.value === e.transportMode)?.label || e.transportMode}</div> : null}
                    </td>
                    <td data-label="Vehicle / transporter" className="py-3 px-3 text-slate-700">
                      {e.vehicleNumber ? <span className="font-mono">{e.vehicleNumber}</span> : "—"}
                      {e.transporterName && <div className="text-slate-500">{e.transporterName}</div>}
                    </td>
                    <td className="card-actions py-3 px-3 text-right whitespace-nowrap">
                      <button onClick={() => setFilesFor(e)} className="text-indigo-600 hover:text-indigo-800 font-semibold mr-3 inline-flex items-center gap-1 align-middle">
                        <Paperclip className="w-3.5 h-3.5" /> Files
                      </button>
                      {canManage && (
                        <>
                          <button onClick={() => openEdit(e)} className="text-blue-600 hover:text-blue-800 mr-3 align-middle" aria-label={`Edit ${e.ewayBillNumber}`}>
                            <Pencil className="w-4 h-4" />
                          </button>
                          <button onClick={() => remove(e)} className="text-rose-600 hover:text-rose-800 align-middle" aria-label={`Delete ${e.ewayBillNumber}`}>
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </>
                      )}
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>

      {filesFor && (
        <div role="dialog" aria-modal="true" aria-label={`Files of e-way bill ${filesFor.ewayBillNumber}`} className="fixed inset-0 z-50 bg-slate-900/50 flex items-start justify-center p-4 overflow-y-auto overscroll-contain [&>*]:my-auto" onClick={() => setFilesFor(null)}>
          <div className="bg-white rounded-xl shadow-xl w-full max-w-3xl my-8 p-5 space-y-3" onClick={(ev) => ev.stopPropagation()}>
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-semibold text-slate-900">
                E-way bill <span className="font-mono">{formatEwb(filesFor.ewayBillNumber)}</span>
                {filesFor.billNumber ? <span className="font-normal text-slate-500"> · {filesFor.billNumber}</span> : null}
              </h2>
              <button onClick={() => setFilesFor(null)} aria-label="Close" className="text-slate-500 hover:text-slate-800">
                <X className="w-5 h-5" />
              </button>
            </div>
            <AttachmentsPanel
              key={filesFor.id}
              entityType="EWAY_BILL"
              entityId={filesFor.id}
              entityLabel={`EWB ${filesFor.ewayBillNumber}`}
              canEdit={canManage}
              title="E-way bill copy & photos"
            />
          </div>
        </div>
      )}
    </div>
  );
}

/** Fills the bill-related fields from one of our bills (only the empty ones for place and value). */
function withBill(form: typeof EMPTY_FORM, bill: Bill): typeof EMPTY_FORM {
  return {
    ...form,
    billId: bill.id,
    billNumber: bill.billNumber,
    customerName: bill.customerName,
    documentValue: form.documentValue || String(bill.grandTotal ?? ""),
    toPlace: form.toPlace || bill.deliveryLocation || bill.placeOfSupply || "",
  };
}
