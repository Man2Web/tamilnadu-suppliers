"use client";

import React, { Suspense, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { PAID_THROUGH } from "@/lib/books/expenseCategories";
import { Camera, Loader2, PackagePlus, Plus, Search, ShoppingCart, Trash2, Truck, X } from "lucide-react";
import { useAuth } from "@/lib/auth/AuthContext";
import { ROUTE_PERMISSIONS } from "@/lib/auth/routePermissions";
import { formatINR } from "@/lib/calculations/financial";
import SearchableSelect from "@/components/ui/SearchableSelect";
import AttachmentsPanel from "@/components/ui/AttachmentsPanel";
import type { Product } from "@/lib/types";
import type { Purchase, Vendor } from "@/lib/types/modules";

type Row = { key: string; productId: string; itemName: string; quantity: string; rate: string; gstRate: string };

const round2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;
const todayLocal = () => new Date().toLocaleDateString("en-CA"); // YYYY-MM-DD in the user's time zone
const formatDate = (d: string) =>
  d ? new Date(`${d.slice(0, 10)}T00:00:00`).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" }) : "—";
const blankRow = (key: string): Row => ({ key, productId: "", itemName: "", quantity: "", rate: "", gstRate: "18" });
let rowSeq = 0;
/** Only call from event handlers (not while rendering). */
const newRow = (): Row => blankRow(`r${++rowSeq}`);
const EMPTY_FORM = {
  vendorId: "",
  vendorName: "",
  vendorGstin: "",
  vendorInvoiceNumber: "",
  purchaseDate: "",
  otherCharges: "",
  addToStock: true,
  notes: "",
  paidNow: "",
  paidThrough: "CASH",
};

export default function PurchasesPage() {
  return (
    <Suspense fallback={<div className="py-10 text-center text-xs text-slate-500">Loading purchases…</div>}>
      <PurchasesFromUrl />
    </Suspense>
  );
}

/** Reads ?q= and ?open=<purchase id> (links from search, vendors and stock entries). */
function PurchasesFromUrl() {
  const params = useSearchParams();
  const q = params.get("q") || "";
  const open = params.get("open") || "";
  return <PurchasesScreen key={`${q}|${open}`} initialQuery={q} initialOpenId={open} />;
}

function PurchasesScreen({ initialQuery, initialOpenId }: { initialQuery: string; initialOpenId: string }) {
  const { hasPermission, loading: authLoading, isAdmin } = useAuth();
  const canView = [...ROUTE_PERMISSIONS.purchaseRead, ...ROUTE_PERMISSIONS.purchaseManage].some((p) => hasPermission(p));
  const canManage = ROUTE_PERMISSIONS.purchaseManage.some((p) => hasPermission(p));

  const [purchases, setPurchases] = useState<Purchase[]>([]);
  const [vendors, setVendors] = useState<Vendor[]>([]);
  const [products, setProducts] = useState<Product[]>([]);
  const [loading, setLoading] = useState(true);
  const [reloadKey, setReloadKey] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [search, setSearch] = useState(initialQuery);
  const [openId, setOpenId] = useState(initialOpenId);

  const [showForm, setShowForm] = useState(false);
  const [form, setForm] = useState(EMPTY_FORM);
  const [rows, setRows] = useState<Row[]>([blankRow("r0")]);
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState(false);

  useEffect(() => {
    let cancelled = false;
    Promise.all([
      fetch("/api/vendors", { credentials: "include" }).then((r) => r.json().catch(() => [])),
      fetch("/api/products", { credentials: "include" }).then((r) => r.json().catch(() => [])),
    ]).then(([v, p]) => {
      if (cancelled) return;
      if (Array.isArray(v)) setVendors(v);
      if (Array.isArray(p)) setProducts(p);
    });
    return () => {
      cancelled = true;
    };
  }, [reloadKey]);

  useEffect(() => {
    let cancelled = false;
    fetch("/api/purchases", { credentials: "include" })
      .then(async (res) => {
        const data = await res.json().catch(() => ({}));
        if (cancelled) return;
        if (!res.ok) throw new Error(data.error || "Could not load purchases.");
        setPurchases(Array.isArray(data) ? data : []);
      })
      .catch((e: Error) => !cancelled && setError(e.message))
      .finally(() => !cancelled && setLoading(false));
    return () => {
      cancelled = true;
    };
  }, [reloadKey]);

  const productById = useMemo(() => new Map(products.map((p) => [p.id, p])), [products]);
  const vendorOptions = useMemo(
    () =>
      vendors
        .filter((v) => v.isActive)
        .sort((a, b) => a.name.localeCompare(b.name))
        .map((v) => ({ value: v.id, label: v.name, hint: [v.mobile, v.supplies].filter(Boolean).join(" · ") || undefined, searchText: `${v.mobile || ""} ${v.gstin || ""}` })),
    [vendors]
  );
  const productOptions = useMemo(
    () =>
      products
        .filter((p) => p.isActive !== false)
        .map((p) => ({ value: p.id, label: p.name, hint: `Owned ${p.totalOwnedQuantity} · In godown ${p.availableQuantity}`, searchText: `${p.alias || ""} ${p.sku || ""}` })),
    [products]
  );

  const visible = useMemo(() => {
    const needle = search.trim().toLowerCase();
    if (!needle) return purchases;
    return purchases.filter((p) =>
      [p.purchaseNumber, p.vendorName, p.vendorInvoiceNumber, p.vendorGstin, p.notes, ...p.items.map((i) => i.itemName)].some((f) =>
        String(f || "").toLowerCase().includes(needle)
      )
    );
  }, [purchases, search]);
  const visibleTotal = useMemo(() => round2(visible.reduce((s, p) => s + Number(p.totalAmount || 0), 0)), [visible]);
  const selected = useMemo(() => purchases.find((p) => p.id === openId) || null, [purchases, openId]);

  // Live totals (same arithmetic as the server).
  const totals = useMemo(() => {
    const lines = rows
      .map((r) => {
        const quantity = Math.max(0, Number(r.quantity) || 0);
        const rate = Math.max(0, Number(r.rate) || 0);
        const amount = round2(quantity * rate);
        return { amount, gst: (amount * Math.max(0, Number(r.gstRate) || 0)) / 100, counted: Boolean(r.itemName.trim()) && quantity > 0 };
      })
      .filter((l) => l.counted);
    const subtotal = round2(lines.reduce((s, l) => s + l.amount, 0));
    const gstAmount = round2(lines.reduce((s, l) => s + l.gst, 0));
    const other = round2(Math.max(0, Number(form.otherCharges) || 0));
    return { subtotal, gstAmount, other, total: round2(subtotal + gstAmount + other), count: lines.length };
  }, [rows, form.otherCharges]);
  const hasCatalogItems = rows.some((r) => r.productId && Number(r.quantity) > 0);

  const openNew = () => {
    setForm({ ...EMPTY_FORM, purchaseDate: todayLocal() });
    setRows([newRow()]);
    setError(null);
    setShowForm(true);
  };

  const updateRow = (key: string, patch: Partial<Row>) => setRows((prev) => prev.map((r) => (r.key === key ? { ...r, ...patch } : r)));

  const chooseProduct = (row: Row, productId: string) => {
    const previous = productById.get(row.productId);
    const product = productById.get(productId);
    const nameWasAuto = !row.itemName || (previous && row.itemName === previous.name);
    updateRow(row.key, { productId, itemName: product && nameWasAuto ? product.name : row.itemName });
  };

  const chooseVendor = (vendorId: string) => {
    const v = vendors.find((x) => x.id === vendorId);
    setForm((f) => ({ ...f, vendorId, vendorName: v ? v.name : "", vendorGstin: v ? v.gstin || "" : f.vendorGstin }));
  };

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!form.vendorName.trim()) {
      setError("Choose or enter the vendor.");
      return;
    }
    if (totals.count === 0) {
      setError("Add at least one item with a name and quantity.");
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const res = await fetch("/api/purchases", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          vendorId: form.vendorId || null,
          vendorName: form.vendorName.trim(),
          vendorGstin: form.vendorGstin.trim() || null,
          vendorInvoiceNumber: form.vendorInvoiceNumber.trim() || null,
          purchaseDate: form.purchaseDate,
          otherCharges: Number(form.otherCharges) || 0,
          addToStock: form.addToStock && hasCatalogItems,
          notes: form.notes.trim() || null,
          paidNow: isAdmin && Number(form.paidNow) > 0 ? { amount: Number(form.paidNow), paidThrough: form.paidThrough } : null,
          items: rows
            .filter((r) => r.itemName.trim() && Number(r.quantity) > 0)
            .map((r) => ({
              productId: r.productId || null,
              itemName: r.itemName.trim(),
              quantity: Number(r.quantity),
              rate: Number(r.rate) || 0,
              gstRate: Number(r.gstRate) || 0,
            })),
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "Could not save the purchase.");
      setNotice(
        `Purchase ${data.purchaseNumber} saved${data.addedToStock ? " and added to stock" : ""}. Add photos of the vendor bill in the window that opened.`
      );
      setShowForm(false);
      setOpenId(data.id);
      setReloadKey((k) => k + 1);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Something went wrong. Please try again.");
    } finally {
      setSaving(false);
    }
  };

  const removePurchase = async (p: Purchase) => {
    if (!window.confirm(`Delete purchase ${p.purchaseNumber} from ${p.vendorName}? Its photos are deleted too. This cannot be undone.`)) return;
    setDeleting(true);
    try {
      const res = await fetch(`/api/purchases/${p.id}`, { method: "DELETE", credentials: "include" });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "Could not delete the purchase.");
      setNotice(`Purchase ${p.purchaseNumber} deleted.`);
      setOpenId("");
      setReloadKey((k) => k + 1);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Something went wrong. Please try again.");
    } finally {
      setDeleting(false);
    }
  };

  // Wait for the sign-in check before deciding access, so nobody sees a false "no permission" message.

  if (authLoading) return <div className="py-12 text-center text-xs text-slate-500">Loading…</div>;

  if (!canView) {
    return (
      <div className="max-w-3xl mx-auto p-6 bg-amber-50 border border-amber-200 rounded-xl text-sm text-amber-800">
        You do not have permission to view purchases.
      </div>
    );
  }

  return (
    <div className="space-y-6 max-w-[1600px] mx-auto pb-12">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold text-slate-900 flex items-center gap-2.5">
            <ShoppingCart className="w-6 h-6 text-blue-600" />
            Purchase Entry
          </h1>
          <p className="text-xs text-slate-500 mt-1">Items bought from vendors, with photos of the vendor bill. Catalog items can be added to stock when saving.</p>
        </div>
        <div className="flex gap-2 self-start sm:self-auto">
          <Link href="/vendors" className="text-xs font-semibold px-3 py-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 flex items-center gap-1.5">
            <Truck className="w-3.5 h-3.5" /> Vendors
          </Link>
          {canManage && (
            <button onClick={openNew} className="text-xs font-semibold px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-white flex items-center gap-1.5">
              <Plus className="w-3.5 h-3.5" /> New purchase
            </button>
          )}
        </div>
      </div>

      {error && !selected && (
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
        <form onSubmit={save} className="bg-white border border-blue-200 rounded-xl p-4 shadow-xs space-y-4 text-xs">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold text-slate-900">New purchase</h2>
            <button type="button" onClick={() => setShowForm(false)} aria-label="Close" className="text-slate-500 hover:text-slate-800">
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
            <div className="space-y-1 md:col-span-2">
              <span className="font-semibold text-slate-700">Vendor *</span>
              <SearchableSelect
                options={vendorOptions}
                value={form.vendorId}
                onChange={chooseVendor}
                placeholder="Choose vendor"
                searchPlaceholder="Type vendor name or mobile…"
                clearLabel="Other vendor (type the name)"
                emptyText="No vendor found. Clear the choice and type the name, or add it under Vendors."
                ariaLabel="Vendor"
              />
              {!form.vendorId && (
                <input
                  type="text"
                  value={form.vendorName}
                  onChange={(e) => setForm((f) => ({ ...f, vendorName: e.target.value }))}
                  placeholder="Or type the vendor name"
                  className="w-full bg-white border border-slate-300 rounded-lg px-3 py-2 text-slate-900"
                />
              )}
            </div>
            <label className="space-y-1">
              <span className="font-semibold text-slate-700">Vendor GSTIN</span>
              <input
                type="text"
                maxLength={15}
                value={form.vendorGstin}
                onChange={(e) => setForm((f) => ({ ...f, vendorGstin: e.target.value.toUpperCase().replace(/\s+/g, "") }))}
                className="w-full bg-white border border-slate-300 rounded-lg px-3 py-2 text-slate-900 font-mono uppercase"
              />
            </label>
            <label className="space-y-1">
              <span className="font-semibold text-slate-700">Vendor bill / invoice no.</span>
              <input
                type="text"
                value={form.vendorInvoiceNumber}
                onChange={(e) => setForm((f) => ({ ...f, vendorInvoiceNumber: e.target.value }))}
                className="w-full bg-white border border-slate-300 rounded-lg px-3 py-2 text-slate-900"
              />
            </label>
            <label className="space-y-1">
              <span className="font-semibold text-slate-700">Purchase date</span>
              <input
                type="date"
                required
                value={form.purchaseDate}
                onChange={(e) => setForm((f) => ({ ...f, purchaseDate: e.target.value }))}
                className="w-full bg-white border border-slate-300 rounded-lg px-3 py-2 text-slate-900"
              />
            </label>
          </div>

          <div className="border border-slate-200 rounded-lg overflow-x-auto">
            <table className="w-full text-left text-xs min-w-[760px]">
              <thead>
                <tr className="bg-slate-50 text-slate-600 font-semibold border-b border-slate-200 text-xs">
                  <th className="py-2 px-2 w-64">Catalog product</th>
                  <th className="py-2 px-2">Item description *</th>
                  <th className="py-2 px-2 w-20 text-right">Qty *</th>
                  <th className="py-2 px-2 w-28 text-right">Rate (₹)</th>
                  <th className="py-2 px-2 w-20 text-right">GST %</th>
                  <th className="py-2 px-2 w-28 text-right">Amount</th>
                  <th className="py-2 px-2 w-8" />
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {rows.map((r) => (
                  <tr key={r.key}>
                    <td className="py-2 px-2">
                      <SearchableSelect
                        options={productOptions}
                        value={r.productId}
                        onChange={(v) => chooseProduct(r, v)}
                        placeholder="Not a catalog item"
                        searchPlaceholder="Type product name…"
                        clearLabel="Not a catalog item"
                        ariaLabel="Catalog product"
                      />
                    </td>
                    <td className="py-2 px-2">
                      <input
                        type="text"
                        value={r.itemName}
                        onChange={(e) => updateRow(r.key, { itemName: e.target.value })}
                        placeholder="e.g. Plastic chair (white)"
                        className="w-full bg-white border border-slate-300 rounded-lg px-2 py-1.5 text-slate-900"
                      />
                    </td>
                    <td className="py-2 px-2">
                      <input
                        type="number"
                        min={0}
                        step="1"
                        value={r.quantity}
                        onChange={(e) => updateRow(r.key, { quantity: e.target.value })}
                        className="w-full bg-white border border-slate-300 rounded-lg px-2 py-1.5 text-right text-slate-900"
                      />
                    </td>
                    <td className="py-2 px-2">
                      <input
                        type="number"
                        min={0}
                        step="0.01"
                        value={r.rate}
                        onChange={(e) => updateRow(r.key, { rate: e.target.value })}
                        className="w-full bg-white border border-slate-300 rounded-lg px-2 py-1.5 text-right text-slate-900"
                      />
                    </td>
                    <td className="py-2 px-2">
                      <select
                        value={r.gstRate}
                        onChange={(e) => updateRow(r.key, { gstRate: e.target.value })}
                        className="w-full bg-white border border-slate-300 rounded-lg px-1 py-1.5 text-right text-slate-900"
                      >
                        {["0", "5", "12", "18", "28"].map((g) => (
                          <option key={g} value={g}>
                            {g}%
                          </option>
                        ))}
                      </select>
                    </td>
                    <td className="py-2 px-2 text-right font-semibold text-slate-900">{formatINR(round2((Number(r.quantity) || 0) * (Number(r.rate) || 0)))}</td>
                    <td className="py-2 px-2 text-right">
                      {rows.length > 1 && (
                        <button type="button" onClick={() => setRows((prev) => prev.filter((x) => x.key !== r.key))} className="text-rose-600 hover:text-rose-800" aria-label="Remove item">
                          <X className="w-4 h-4" />
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            <div className="p-2 border-t border-slate-100">
              <button type="button" onClick={() => setRows((prev) => [...prev, newRow()])} className="text-blue-600 hover:text-blue-800 font-semibold flex items-center gap-1">
                <Plus className="w-3.5 h-3.5" /> Add item
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div className="md:col-span-2 space-y-3">
              <label className="space-y-1 block">
                <span className="font-semibold text-slate-700">Notes</span>
                <textarea
                  rows={2}
                  value={form.notes}
                  onChange={(e) => setForm((f) => ({ ...f, notes: e.target.value }))}
                  className="w-full bg-white border border-slate-300 rounded-lg px-3 py-2 text-slate-900"
                />
              </label>
              <label className={`flex items-start gap-2 ${hasCatalogItems ? "text-slate-800" : "text-slate-500"}`}>
                <input
                  type="checkbox"
                  className="mt-0.5"
                  checked={form.addToStock && hasCatalogItems}
                  disabled={!hasCatalogItems}
                  onChange={(e) => setForm((f) => ({ ...f, addToStock: e.target.checked }))}
                />
                <span>
                  <span className="font-semibold">Add catalog items to stock now</span>
                  <span className="block text-xs text-slate-500">
                    Increases owned and in-godown quantity of each catalog product. A purchase added to stock cannot be deleted later.
                  </span>
                </span>
              </label>
              <p className="text-xs text-slate-500 flex items-center gap-1.5">
                <Camera className="w-3.5 h-3.5" /> After saving, you can attach photos of the vendor bill (camera or files).
              </p>
            </div>
            <div className="bg-slate-50 border border-slate-200 rounded-lg p-3 space-y-1.5">
              <div className="flex justify-between">
                <span className="text-slate-600">Subtotal</span>
                <span className="font-semibold">{formatINR(totals.subtotal)}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-600">GST</span>
                <span className="font-semibold">{formatINR(totals.gstAmount)}</span>
              </div>
              <label className="flex justify-between items-center gap-2">
                <span className="text-slate-600">Other charges (transport…)</span>
                <input
                  type="number"
                  min={0}
                  step="0.01"
                  value={form.otherCharges}
                  onChange={(e) => setForm((f) => ({ ...f, otherCharges: e.target.value }))}
                  className="w-28 bg-white border border-slate-300 rounded-lg px-2 py-1 text-right"
                />
              </label>
              <div className="flex justify-between border-t border-slate-200 pt-1.5 text-sm">
                <span className="font-semibold text-slate-800">Total</span>
                <span className="font-semibold text-slate-900">{formatINR(totals.total)}</span>
              </div>
              {isAdmin && (
                <div className="border-t border-slate-200 pt-2 mt-1 space-y-1.5">
                  <label className="flex justify-between items-center gap-2">
                    <span className="text-slate-600">Paid now (₹)</span>
                    <input
                      type="number"
                      min={0}
                      step="0.01"
                      value={form.paidNow}
                      placeholder="0"
                      onChange={(e) => setForm((f) => ({ ...f, paidNow: e.target.value }))}
                      className="w-28 bg-white border border-slate-300 rounded-lg px-2 py-1 text-right"
                    />
                  </label>
                  <div className="flex justify-between items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setForm((f) => ({ ...f, paidNow: String(totals.total) }))}
                      className="text-blue-700 hover:underline"
                    >
                      Paid in full
                    </button>
                    <select
                      aria-label="Paid through"
                      value={form.paidThrough}
                      onChange={(e) => setForm((f) => ({ ...f, paidThrough: e.target.value }))}
                      className="bg-white border border-slate-300 rounded-lg px-2 py-1"
                    >
                      {PAID_THROUGH.map((pt) => (
                        <option key={pt.key} value={pt.key}>
                          {pt.label}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-slate-600">Still to pay</span>
                    <span className="font-semibold text-slate-900">{formatINR(Math.max(0, totals.total - (Number(form.paidNow) || 0)))}</span>
                  </div>
                </div>
              )}
            </div>
          </div>

          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setShowForm(false)} className="text-xs font-semibold px-4 py-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-700">
              Cancel
            </button>
            <button type="submit" disabled={saving} className="text-xs font-semibold px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-white flex items-center gap-1.5 disabled:opacity-60">
              {saving && <Loader2 className="w-3.5 h-3.5 animate-spin" />} Save purchase
            </button>
          </div>
        </form>
      )}

      <div className="bg-white border border-slate-200 p-3 rounded-xl flex flex-col sm:flex-row sm:items-center gap-3 shadow-xs">
        <div className="relative flex-1">
          <Search className="w-3.5 h-3.5 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search purchase no., vendor, invoice no. or item…"
            className="w-full bg-slate-50 border border-slate-200 rounded-lg pl-9 pr-3 py-1.5 text-xs"
          />
        </div>
        <div className="text-xs text-slate-600 whitespace-nowrap">
          {visible.length} purchase{visible.length === 1 ? "" : "s"} · <span className="font-semibold text-slate-900">{formatINR(visibleTotal)}</span>
        </div>
      </div>

      <div className="bg-white rounded-xl overflow-x-auto border border-slate-200 shadow-sm">
        <table className="w-full text-left text-xs">
          <thead>
            <tr className="bg-slate-50 text-slate-600 font-semibold border-b border-slate-200 text-xs">
              <th className="py-3 px-3">Purchase</th>
              <th className="py-3 px-3">Date</th>
              <th className="py-3 px-3">Vendor</th>
              <th className="py-3 px-3">Vendor bill no.</th>
              <th className="py-3 px-3">Items</th>
              <th className="py-3 px-3 text-right">Total</th>
              <th className="py-3 px-3">Payment</th>
              <th className="py-3 px-3">Stock</th>
              <th className="py-3 px-3 text-center">Photos</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {loading ? (
              <tr>
                <td colSpan={9} className="py-8 text-center text-slate-500">
                  <Loader2 className="w-4 h-4 animate-spin inline mr-2" /> Loading…
                </td>
              </tr>
            ) : visible.length === 0 ? (
              <tr>
                <td colSpan={9} className="py-8 text-center text-slate-500">
                  {purchases.length === 0 ? "No purchases yet." : "No purchases match the search."}
                </td>
              </tr>
            ) : (
              visible.map((p) => (
                <tr key={p.id} className="hover:bg-blue-50/40 cursor-pointer" onClick={() => setOpenId(p.id)}>
                  <td className="py-3 px-3 font-semibold text-blue-700 font-mono">{p.purchaseNumber}</td>
                  <td className="py-3 px-3 text-slate-700 whitespace-nowrap">{formatDate(p.purchaseDate)}</td>
                  <td className="py-3 px-3 font-semibold text-slate-900">{p.vendorName}</td>
                  <td className="py-3 px-3 text-slate-600">{p.vendorInvoiceNumber || "—"}</td>
                  <td className="py-3 px-3 text-slate-600 max-w-xs truncate" title={p.items.map((i) => `${i.itemName} × ${i.quantity}`).join(", ")}>
                    {p.items.map((i) => `${i.itemName} × ${i.quantity}`).join(", ")}
                  </td>
                  <td className="py-3 px-3 text-right font-semibold text-slate-900">{formatINR(p.totalAmount)}</td>
                  <td className="py-3 px-3 whitespace-nowrap">
                    {p.paymentStatus === "PAID" ? (
                      <span className="text-2xs px-2 py-0.5 rounded-full font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200">Paid</span>
                    ) : (
                      <span className="inline-flex items-center gap-2">
                        <span className="text-rose-700 font-semibold">{formatINR(p.balanceDue ?? p.totalAmount)} to pay</span>
                        {isAdmin && (
                          <Link
                            href={`/purchases/payments?purchase=${p.id}`}
                            onClick={(e) => e.stopPropagation()}
                            className="text-2xs font-semibold px-2 py-0.5 rounded-md border border-slate-300 bg-white hover:bg-slate-50 text-slate-700"
                          >
                            Pay
                          </Link>
                        )}
                      </span>
                    )}
                  </td>
                  <td className="py-3 px-3">
                    {p.addedToStock ? (
                      <span className="text-2xs px-2 py-0.5 rounded-full font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200">Added</span>
                    ) : (
                      <span className="text-2xs px-2 py-0.5 rounded-full font-semibold bg-slate-50 text-slate-600 border border-slate-200">Not added</span>
                    )}
                  </td>
                  <td className="py-3 px-3 text-center">{p.photoCount ? <span className="font-semibold text-indigo-700">{p.photoCount}</span> : <span className="text-slate-500">—</span>}</td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      {selected && (
        <div role="dialog" aria-modal="true" aria-label={`Purchase ${selected.purchaseNumber}`} className="fixed inset-0 z-50 bg-slate-900/50 flex items-start justify-center p-4 overflow-y-auto" onClick={() => setOpenId("")}>
          <div className="bg-white rounded-xl shadow-xl w-full max-w-4xl my-8 p-5 space-y-4 text-xs" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 className="text-lg font-semibold text-slate-900 flex items-center gap-2">
                  <PackagePlus className="w-5 h-5 text-blue-600" />
                  {selected.purchaseNumber}
                  {selected.addedToStock ? (
                    <span className="text-2xs px-2 py-0.5 rounded-full font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200">Added to stock</span>
                  ) : (
                    <span className="text-2xs px-2 py-0.5 rounded-full font-semibold bg-slate-50 text-slate-600 border border-slate-200">Not added to stock</span>
                  )}
                </h2>
                <p className="text-slate-500 mt-0.5">
                  {formatDate(selected.purchaseDate)}
                  {selected.createdBy ? ` · entered by ${selected.createdBy}` : ""}
                </p>
              </div>
              <button onClick={() => setOpenId("")} aria-label="Close" className="text-slate-500 hover:text-slate-800">
                <X className="w-5 h-5" />
              </button>
            </div>

            {error && (
              <div className="p-2 bg-rose-50 border border-rose-200 rounded-lg text-rose-800 flex items-start justify-between gap-2">
                <span>{error}</span>
                <button onClick={() => setError(null)} aria-label="Dismiss" className="text-rose-600">
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <div className="text-xs text-slate-500 font-semibold">Vendor</div>
                <div className="font-semibold text-slate-900">{selected.vendorName}</div>
                {selected.vendorGstin && <div className="font-mono text-slate-600">{selected.vendorGstin}</div>}
              </div>
              <div>
                <div className="text-xs text-slate-500 font-semibold">Vendor bill no.</div>
                <div className="text-slate-900">{selected.vendorInvoiceNumber || "—"}</div>
              </div>
              <div>
                <div className="text-xs text-slate-500 font-semibold">Notes</div>
                <div className="text-slate-700">{selected.notes || "—"}</div>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2.5 text-sm">
              <span className="text-slate-700">
                Paid <span className="font-semibold text-slate-900">{formatINR(selected.amountPaid ?? 0)}</span>
                {" · "}
                {selected.paymentStatus === "PAID" ? (
                  <span className="font-semibold text-emerald-700">Fully paid</span>
                ) : (
                  <>
                    Still to pay <span className="font-semibold text-rose-700">{formatINR(selected.balanceDue ?? selected.totalAmount)}</span>
                  </>
                )}
              </span>
              {isAdmin && (
                <span className="flex gap-3">
                  {selected.paymentStatus !== "PAID" && (
                    <Link href={`/purchases/payments?purchase=${selected.id}`} className="font-semibold text-blue-700 hover:underline">
                      Record payment
                    </Link>
                  )}
                  <Link href="/purchases/payments" className="text-blue-700 hover:underline">
                    Payments made
                  </Link>
                </span>
              )}
            </div>

            <div className="border border-slate-200 rounded-lg overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="bg-slate-50 text-slate-600 font-semibold border-b border-slate-200 text-xs">
                    <th className="py-2 px-3">Item</th>
                    <th className="py-2 px-3 text-right">Qty</th>
                    <th className="py-2 px-3 text-right">Rate</th>
                    <th className="py-2 px-3 text-right">GST</th>
                    <th className="py-2 px-3 text-right">Amount</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {selected.items.map((it, i) => (
                    <tr key={i}>
                      <td className="py-2 px-3">
                        <span className="font-semibold text-slate-900">{it.itemName}</span>
                        {it.productId ? (
                          <span className="ml-2 text-2xs px-1.5 py-0.5 rounded-full bg-blue-50 text-blue-700 border border-blue-200 font-semibold">Catalog</span>
                        ) : null}
                      </td>
                      <td className="py-2 px-3 text-right font-mono">{it.quantity}</td>
                      <td className="py-2 px-3 text-right">{formatINR(it.rate)}</td>
                      <td className="py-2 px-3 text-right">{it.gstRate}%</td>
                      <td className="py-2 px-3 text-right font-semibold">{formatINR(it.amount)}</td>
                    </tr>
                  ))}
                </tbody>
                <tfoot className="border-t border-slate-200 bg-slate-50/60">
                  <tr>
                    <td colSpan={4} className="py-1.5 px-3 text-right text-slate-600">Subtotal</td>
                    <td className="py-1.5 px-3 text-right font-semibold">{formatINR(selected.subtotal)}</td>
                  </tr>
                  <tr>
                    <td colSpan={4} className="py-1.5 px-3 text-right text-slate-600">GST</td>
                    <td className="py-1.5 px-3 text-right font-semibold">{formatINR(selected.gstAmount)}</td>
                  </tr>
                  {Number(selected.otherCharges) > 0 && (
                    <tr>
                      <td colSpan={4} className="py-1.5 px-3 text-right text-slate-600">Other charges</td>
                      <td className="py-1.5 px-3 text-right font-semibold">{formatINR(selected.otherCharges)}</td>
                    </tr>
                  )}
                  <tr>
                    <td colSpan={4} className="py-2 px-3 text-right font-semibold text-slate-800">Total</td>
                    <td className="py-2 px-3 text-right font-semibold text-slate-900 text-sm">{formatINR(selected.totalAmount)}</td>
                  </tr>
                </tfoot>
              </table>
            </div>

            <AttachmentsPanel
              key={selected.id}
              entityType="PURCHASE"
              entityId={selected.id}
              entityLabel={selected.purchaseNumber}
              canEdit={canManage}
              title="Vendor bill photos"
              onChange={(items) => setPurchases((prev) => prev.map((p) => (p.id === selected.id ? { ...p, photoCount: items.length } : p)))}
            />

            <div className="flex flex-wrap items-center justify-between gap-2">
              {selected.addedToStock ? (
                <Link href="/inventory/stock-entry" className="text-blue-600 hover:underline font-semibold">
                  See stock entries
                </Link>
              ) : (
                <span />
              )}
              <div className="flex gap-2">
                {canManage && !selected.addedToStock && (
                  <button
                    onClick={() => removePurchase(selected)}
                    disabled={deleting}
                    className="text-xs font-semibold px-3 py-2 rounded-lg border border-rose-300 text-rose-700 bg-white hover:bg-rose-50 flex items-center gap-1.5 disabled:opacity-60"
                  >
                    <Trash2 className="w-3.5 h-3.5" /> Delete purchase
                  </button>
                )}
                <button onClick={() => setOpenId("")} className="text-xs font-semibold px-4 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-white">
                  Close
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
