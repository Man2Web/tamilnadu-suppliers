"use client";

import { formatDate } from "@/components/makebill/shared";
import React, { useEffect, useMemo, useState } from "react";
import { BadgeIndianRupee, Loader2, Pencil, Plus, Search, Trash2, X } from "lucide-react";
import { useAuth } from "@/lib/auth/AuthContext";
import { ROUTE_PERMISSIONS } from "@/lib/auth/routePermissions";
import { formatINR } from "@/lib/calculations/financial";
import SearchableSelect from "@/components/ui/SearchableSelect";
import type { Customer, Product } from "@/lib/types";
import type { CustomerRate } from "@/lib/types/modules";
import { productLabel } from "@/lib/inventory/productKey";

const UNIT_LABEL: Record<string, string> = { PER_DAY: "per day", PER_EVENT: "per event", PER_SQFT: "per sq.ft" };
const standardRate = (p?: Product) => (p ? Number(p.rentalRate ?? p.defaultRentalRate ?? 0) : 0);
const emptyForm = { id: "", customerId: "", productId: "", rate: "", notes: "" };

export default function CustomerRatesPage() {
  const { hasPermission, loading: authLoading } = useAuth();
  const canView = ROUTE_PERMISSIONS.customerRateRead.some((p) => hasPermission(p));
  const canManage = ROUTE_PERMISSIONS.customerRateManage.some((p) => hasPermission(p));

  const [rates, setRates] = useState<CustomerRate[]>([]);
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [products, setProducts] = useState<Product[]>([]);
  const [loading, setLoading] = useState(true);
  const [reloadKey, setReloadKey] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [customerFilter, setCustomerFilter] = useState("");
  const [search, setSearch] = useState("");

  const [showForm, setShowForm] = useState(false);
  const [form, setForm] = useState(emptyForm);
  const [saving, setSaving] = useState(false);

  // Customers and products only need loading once.
  useEffect(() => {
    let cancelled = false;
    Promise.all([
      fetch("/api/customers", { credentials: "include" }).then((r) => r.json().catch(() => [])),
      // all=1: rates of items marked "Not in use" still show the item's name (the picker leaves them out)
      fetch("/api/products?all=1", { credentials: "include" }).then((r) => r.json().catch(() => [])),
    ]).then(([c, p]) => {
      if (cancelled) return;
      if (Array.isArray(c)) setCustomers(c);
      if (Array.isArray(p)) setProducts(p);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    fetch("/api/customer-rates", { credentials: "include" })
      .then(async (res) => {
        const data = await res.json().catch(() => ({}));
        if (cancelled) return;
        if (!res.ok) throw new Error(data.error || "Could not load customer rates.");
        setRates(Array.isArray(data) ? data : []);
      })
      .catch((e: Error) => !cancelled && setError(e.message))
      .finally(() => !cancelled && setLoading(false));
    return () => {
      cancelled = true;
    };
  }, [reloadKey]);

  const productById = useMemo(() => new Map(products.map((p) => [p.id, p])), [products]);

  const customerOptions = useMemo(
    () =>
      customers
        .filter((c) => c.isActive !== false)
        .map((c) => ({ value: c.id, label: c.name, hint: c.mobile || undefined, searchText: `${c.mobile || ""} ${c.gstin || ""}` })),
    [customers]
  );
  const productOptions = useMemo(
    () =>
      products
        .filter((p) => p.isActive !== false)
        .map((p) => ({
          value: p.id,
          label: productLabel(p),
          hint: `Standard ${formatINR(standardRate(p))} ${UNIT_LABEL[p.rentalRateUnit] || ""}`.trim(),
          searchText: `${p.sizeSpec || ""} ${p.alias || ""} ${p.sku || ""} ${p.categoryName || ""}`,
        })),
    [products]
  );

  const visible = useMemo(() => {
    const needle = search.trim().toLowerCase();
    return rates.filter(
      (r) =>
        (!customerFilter || r.customerId === customerFilter) &&
        (!needle ||
          `${r.customerName} ${r.productName} ${productLabel(productById.get(r.productId) || {})} ${r.notes || ""}`
            .toLowerCase()
            .includes(needle))
    );
  }, [rates, customerFilter, search, productById]);

  const customerCount = useMemo(() => new Set(rates.map((r) => r.customerId)).size, [rates]);

  const openNew = () => {
    setForm({ ...emptyForm, customerId: customerFilter });
    setError(null);
    setShowForm(true);
  };

  const openEdit = (r: CustomerRate) => {
    setForm({ id: r.id, customerId: r.customerId, productId: r.productId, rate: String(r.rate), notes: r.notes || "" });
    setError(null);
    setShowForm(true);
  };

  const existingForPair = useMemo(
    () => (!form.id && form.customerId && form.productId ? rates.find((r) => r.customerId === form.customerId && r.productId === form.productId) : undefined),
    [form, rates]
  );

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    const customer = customers.find((c) => c.id === form.customerId);
    const product = productById.get(form.productId);
    if (!customer || !product) {
      setError("Choose a customer and a product.");
      return;
    }
    if (form.rate === "" || !(Number(form.rate) >= 0)) {
      setError("Enter a valid rate.");
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const res = await fetch("/api/customer-rates", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          customerId: customer.id,
          customerName: customer.name,
          productId: product.id,
          productName: product.name,
          rate: Number(form.rate),
          notes: form.notes,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "Could not save the rate.");
      setNotice(`Saved: ${customer.name} pays ${formatINR(Number(form.rate))} for ${product.name}.`);
      setShowForm(false);
      setForm(emptyForm);
      setReloadKey((k) => k + 1);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Something went wrong. Please try again.");
    } finally {
      setSaving(false);
    }
  };

  const remove = async (r: CustomerRate) => {
    if (!window.confirm(`Remove the special rate of ${r.productName} for ${r.customerName}? They will be charged the standard rate.`)) return;
    setError(null);
    const res = await fetch(`/api/customer-rates/${r.id}`, { method: "DELETE", credentials: "include" });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) setError(data.error || "Could not remove the rate.");
    else setNotice(`Removed the special rate of ${r.productName} for ${r.customerName}.`);
    setReloadKey((k) => k + 1);
  };

  // Wait for the sign-in check before deciding access, so nobody sees a false "no permission" message.

  if (authLoading) return <div className="py-12 text-center text-xs text-slate-500">Loading…</div>;

  if (!canView) {
    return (
      <div className="max-w-3xl mx-auto p-6 bg-amber-50 border border-amber-200 rounded-xl text-sm text-amber-800">
        You do not have permission to view customer rates.
      </div>
    );
  }

  return (
    <div className="space-y-6 max-w-[1600px] mx-auto pb-12">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold text-slate-900 flex items-center gap-2.5">
            <BadgeIndianRupee className="w-6 h-6 text-blue-600" />
            Regular customer rates
          </h1>
          <p className="text-xs text-slate-500 mt-1">
            Special prices agreed with regular customers. {rates.length} rate{rates.length === 1 ? "" : "s"} for {customerCount} customer
            {customerCount === 1 ? "" : "s"}.
          </p>
        </div>
        {canManage && (
          <button onClick={openNew} className="text-xs font-semibold px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-white flex items-center gap-1.5 self-start sm:self-auto">
            <Plus className="w-3.5 h-3.5" /> Add rate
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
            <h2 className="text-sm font-semibold text-slate-900">{form.id ? "Change rate" : "Add rate"}</h2>
            <button type="button" onClick={() => setShowForm(false)} aria-label="Close" className="text-slate-500 hover:text-slate-800">
              <X className="w-4 h-4" />
            </button>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
            <div className="space-y-1">
              <span className="font-semibold text-slate-700">Customer</span>
              <SearchableSelect
                options={customerOptions}
                value={form.customerId}
                onChange={(v) => setForm((f) => ({ ...f, customerId: v }))}
                placeholder="Choose customer"
                searchPlaceholder="Type name or mobile…"
                disabled={Boolean(form.id)}
                ariaLabel="Customer"
                required
              />
            </div>
            <div className="space-y-1">
              <span className="font-semibold text-slate-700">Product</span>
              <SearchableSelect
                options={productOptions}
                value={form.productId}
                onChange={(v) => {
                  const p = productById.get(v);
                  setForm((f) => ({ ...f, productId: v, rate: f.rate === "" && p ? String(standardRate(p)) : f.rate }));
                }}
                placeholder="Choose product"
                searchPlaceholder="Type product name…"
                disabled={Boolean(form.id)}
                ariaLabel="Product"
                required
              />
              {form.productId && (
                <p className="text-xs text-slate-500">
                  Standard rate {formatINR(standardRate(productById.get(form.productId)))} {UNIT_LABEL[productById.get(form.productId)?.rentalRateUnit || ""] || ""}
                </p>
              )}
            </div>
            <label className="space-y-1">
              <span className="font-semibold text-slate-700">Special rate (₹)</span>
              <input
                type="number"
                min={0}
                step="0.01"
                required
                value={form.rate}
                onChange={(e) => setForm((f) => ({ ...f, rate: e.target.value }))}
                className="w-full bg-white border border-slate-300 rounded-lg px-3 py-2 text-slate-900"
              />
            </label>
            <label className="space-y-1">
              <span className="font-semibold text-slate-700">Note (optional)</span>
              <input
                type="text"
                value={form.notes}
                onChange={(e) => setForm((f) => ({ ...f, notes: e.target.value }))}
                placeholder="e.g. Agreed for 2026 season"
                className="w-full bg-white border border-slate-300 rounded-lg px-3 py-2 text-slate-900"
              />
            </label>
          </div>
          {existingForPair && (
            <p className="text-xs text-amber-700">
              This customer already has {formatINR(existingForPair.rate)} for this product. Saving will replace it.
            </p>
          )}
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setShowForm(false)} className="text-xs font-semibold px-4 py-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-700">
              Cancel
            </button>
            <button type="submit" disabled={saving} className="text-xs font-semibold px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-white flex items-center gap-1.5 disabled:opacity-60">
              {saving && <Loader2 className="w-3.5 h-3.5 animate-spin" />} Save rate
            </button>
          </div>
        </form>
      )}

      <div className="bg-white border border-slate-200 p-3 rounded-xl flex flex-col md:flex-row gap-3 shadow-xs">
        <div className="md:w-72">
          <SearchableSelect
            options={customerOptions}
            value={customerFilter}
            onChange={setCustomerFilter}
            placeholder="All customers"
            searchPlaceholder="Type name or mobile…"
            clearLabel="All customers"
            ariaLabel="Filter by customer"
          />
        </div>
        <div className="relative flex-1">
          <Search className="w-3.5 h-3.5 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search customer, product or note…"
            className="w-full bg-slate-50 border border-slate-200 rounded-lg pl-9 pr-3 py-1.5 text-xs"
          />
        </div>
      </div>

      <div className="bg-white rounded-xl overflow-x-auto border border-slate-200 shadow-sm">
        <table className="cards w-full text-left text-xs">
          <thead>
            <tr className="bg-slate-50 text-slate-600 font-semibold border-b border-slate-200 text-xs">
              <th className="py-3 px-3">Customer</th>
              <th className="py-3 px-3">Product</th>
              <th className="py-3 px-3 text-right">Standard rate</th>
              <th className="py-3 px-3 text-right">Special rate</th>
              <th className="py-3 px-3 text-right">Difference</th>
              <th className="py-3 px-3">Note</th>
              <th className="py-3 px-3">Updated</th>
              {canManage && <th className="py-3 px-3 text-right">Actions</th>}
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
                  {rates.length === 0 ? "No special rates yet." : "No rates match the filter."}
                </td>
              </tr>
            ) : (
              visible.map((r) => {
                const product = productById.get(r.productId);
                const std = standardRate(product);
                const diff = Number(r.rate) - std;
                return (
                  <tr key={r.id} className="hover:bg-slate-50">
                    <td data-label="Customer" className="py-3 px-3 font-semibold text-slate-900">{r.customerName}</td>
                    {/* The item's name and size as they are now (the saved name may be from before a rename) */}
                    <td className="card-title py-3 px-3 text-slate-700">{product ? productLabel(product) : r.productName}</td>
                    <td data-label="Standard rate" className="py-3 px-3 text-right text-slate-500">
                      {product ? `${formatINR(std)} ${UNIT_LABEL[product.rentalRateUnit] || ""}` : "—"}
                    </td>
                    <td data-label="Special rate" className="card-side py-3 px-3 text-right font-semibold text-slate-900">{formatINR(r.rate)}</td>
                    <td data-label="Difference" className={`py-3 px-3 text-right font-semibold ${!product ? "text-slate-500" : diff < 0 ? "text-emerald-700" : diff > 0 ? "text-amber-700" : "text-slate-500"}`}>
                      {!product ? "—" : diff === 0 ? "Same" : `${diff < 0 ? "−" : "+"}${formatINR(Math.abs(diff))}`}
                    </td>
                    <td data-label="Note" className="py-3 px-3 text-slate-600">{r.notes || "—"}</td>
                    <td data-label="Updated" className="py-3 px-3 text-slate-500">
                      <span className="whitespace-nowrap">{formatDate(r.updatedAt)}</span>
                      {r.createdBy ? ` · ${r.createdBy}` : ""}
                    </td>
                    {canManage && (
                      <td className="card-actions py-3 px-3 text-right whitespace-nowrap">
                        <button onClick={() => openEdit(r)} className="text-blue-600 hover:text-blue-800 mr-3" aria-label={`Change rate of ${r.productName} for ${r.customerName}`}>
                          <Pencil className="w-4 h-4" />
                        </button>
                        <button onClick={() => remove(r)} className="text-rose-600 hover:text-rose-800" aria-label={`Remove rate of ${r.productName} for ${r.customerName}`}>
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </td>
                    )}
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
