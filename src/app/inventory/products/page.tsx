"use client";

import { useLatest } from "@/lib/utils/useLatest";
import { say } from "@/components/ui/Notice";
import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { iconBtn, ListSearch, rowOpens } from "@/components/documents/ListParts";
import { Plus, Edit2, X, Tags, Lock } from "lucide-react";
import { Product } from "@/lib/types";
import { formatINR } from "@/lib/calculations/financial";
import { useAuth } from "@/lib/auth/AuthContext";
import { DEFAULT_CATEGORY, MAX_STOCK_QUANTITY, MAX_STOCK_QUANTITY_MESSAGE } from "@/lib/inventory/productKey";

interface CategoryRow {
  id: string | null;
  name: string;
  productCount: number;
}

const EMPTY_FORM = {
  name: "",
  alias: "",
  categoryName: DEFAULT_CATEGORY,
  sizeSpec: "",
  unit: "Nos",
  defaultRentalRate: 0,
  rentalRateUnit: "PER_DAY",
  securityDepositAmount: 0,
  totalOwnedQuantity: 0,
  minRentalDuration: 1,
  notes: "",
};

const inputCls =
  "w-full bg-white border border-slate-200 rounded-lg px-3 py-2 text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500";

export default function ProductsPage() {
  const { isSuperAdmin, hasPermission, fetchWithAuth, loading: authLoading } = useAuth();
  const canEdit = isSuperAdmin || hasPermission("products:edit");
  const canCreate = isSuperAdmin || hasPermission("products:create");

  const [products, setProducts] = useState<Product[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [categories, setCategories] = useState<CategoryRow[]>([]);
  const [search, setSearch] = useState("");
  const [selectedCategory, setSelectedCategory] = useState("");
  const [onlyOut, setOnlyOut] = useState(false);
  const router = useRouter();

  // Pre-fill the search from ?q= (links from the top-menu search).
  useEffect(() => {
    const q = new URLSearchParams(window.location.search).get("q");
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (q) setSearch(q);
  }, []);
  const [showAddModal, setShowAddModal] = useState(false);
  const [editingProduct, setEditingProduct] = useState<Product | null>(null);
  const [saving, setSaving] = useState(false);
  const [formData, setFormData] = useState(EMPTY_FORM);

  // Categories box
  const [showCategories, setShowCategories] = useState(false);
  const [newCategory, setNewCategory] = useState("");
  const [renameFrom, setRenameFrom] = useState("");
  const [renameTo, setRenameTo] = useState("");
  const [categoryMessage, setCategoryMessage] = useState<{ ok: boolean; text: string } | null>(null);

  const ask = useLatest();
  const loadData = useCallback(() => {
    const isLatest = ask();
    fetch(`/api/products?all=1&q=${encodeURIComponent(search)}&category=${encodeURIComponent(selectedCategory)}`)
      .then((res) => res.json())
      .then((data) => {
        if (!isLatest() || !Array.isArray(data)) return;
        setProducts(data);
        // Opened from an item's page with ?edit=: its edit box opens once
        const edit = new URLSearchParams(window.location.search).get("edit");
        const item = edit && data.find((p: Product) => p.id === edit);
        if (item) {
          window.history.replaceState(null, "", window.location.pathname);
          setEditingProduct({ ...item });
        }
      })
      .catch(() => {})
      .finally(() => setLoaded(true));
  }, [ask, search, selectedCategory]);

  const loadCategories = useCallback(() => {
    fetch("/api/categories")
      .then((res) => res.json())
      .then((data) => {
        if (Array.isArray(data)) setCategories(data);
      })
      .catch(() => undefined);
  }, []);

  useEffect(() => {
    loadData();
  }, [loadData]);

  useEffect(() => {
    loadCategories();
  }, [loadCategories]);

  const categoryNames = categories.length > 0 ? categories.map((c) => c.name) : [DEFAULT_CATEGORY];
  /** The list for a dropdown, plus the item's own category if it is not in the list yet. */
  const categoryOptions = (current?: string | null) => {
    const own = (current || "").trim();
    return own && !categoryNames.includes(own) ? [...categoryNames, own] : categoryNames;
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (formData.totalOwnedQuantity > MAX_STOCK_QUANTITY) {
      say(MAX_STOCK_QUANTITY_MESSAGE, "problem");
      return;
    }
    setSaving(true);
    try {
      const res = await fetchWithAuth("/api/products", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(formData),
      });
      if (res.ok) {
        say("Item added.");
        setShowAddModal(false);
        setFormData(EMPTY_FORM);
        loadData();
        loadCategories();
      } else {
        const err = await res.json().catch(() => ({}));
        say(err.error || "Could not add the item.", "problem");
      }
    } catch (e: any) {
      say(e.message, "problem");
    } finally {
      setSaving(false);
    }
  };

  const handleUpdate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingProduct) return;
    setSaving(true);
    try {
      // Only the item's details. Stock changes go through Stock count / Stock entry so they show in the stock history.
      const res = await fetchWithAuth("/api/products", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          id: editingProduct.id,
          name: editingProduct.name,
          sizeSpec: editingProduct.sizeSpec || "",
          unit: editingProduct.unit || "Nos",
          categoryName: editingProduct.categoryName || DEFAULT_CATEGORY,
          alias: editingProduct.alias || "",
          defaultRentalRate: editingProduct.defaultRentalRate,
          isActive: editingProduct.isActive !== false,
        }),
      });
      if (res.ok) {
        say("Item saved.");
        setEditingProduct(null);
        loadData();
        loadCategories();
      } else {
        const err = await res.json().catch(() => ({}));
        say(err.error || "Could not save the item.", "problem");
      }
    } catch (e: any) {
      say(e.message, "problem");
    } finally {
      setSaving(false);
    }
  };

  const sendCategory = async (method: "POST" | "PATCH", body: Record<string, string>, done: string) => {
    setCategoryMessage(null);
    try {
      const res = await fetchWithAuth("/api/categories", {
        method,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "Could not save the category.");
      setCategoryMessage({ ok: true, text: done });
      setNewCategory("");
      setRenameFrom("");
      setRenameTo("");
      loadCategories();
      loadData();
    } catch (err) {
      setCategoryMessage({ ok: false, text: err instanceof Error ? err.message : "Could not save the category." });
    }
  };

  // Permission Guard: products:view required to view the item list
  if (authLoading) return <div className="py-16 text-center text-base text-slate-500">Loading items…</div>;
  if (!isSuperAdmin && !hasPermission("products:view") && !hasPermission("inventory:availability")) {
    return (
      <div className="max-w-4xl mx-auto py-12 px-4">
        <div className="bg-amber-50 border-2 border-amber-300 rounded-2xl p-8 text-center space-y-4 shadow-sm">
          <div className="w-16 h-16 bg-amber-100 text-amber-700 rounded-full flex items-center justify-center mx-auto shadow-inner">
            <Lock className="w-8 h-8" />
          </div>
          <h2 className="text-xl font-semibold text-amber-900">You cannot see the items</h2>
          <p className="text-sm text-amber-800 max-w-lg mx-auto">Ask the owner to give you access.</p>
        </div>
      </div>
    );
  }

  const COLUMNS = 9;
  const rows = onlyOut ? products.filter((p) => p.rentedQuantity > 0) : products;

  return (
    <div className="space-y-4 max-w-[1600px] mx-auto pb-12">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1>Items</h1>
        <div className="flex items-center gap-2">
          {canEdit && (
            <button
              type="button"
              onClick={() => {
                setShowCategories((v) => !v);
                setCategoryMessage(null);
              }}
              className="inline-flex items-center gap-2 h-11 px-4 rounded-lg bg-white border border-slate-300 hover:bg-slate-50 text-base font-medium text-slate-800"
            >
              <Tags className="w-5 h-5" strokeWidth={1.75} aria-hidden="true" />
              Categories
            </button>
          )}
          {canCreate && (
            <button type="button" onClick={() => setShowAddModal(true)} className="inline-flex items-center gap-2 h-11 px-5 rounded-lg bg-blue-700 hover:bg-blue-800 text-white text-base font-medium">
              <Plus className="w-5 h-5" strokeWidth={1.75} aria-hidden="true" />
              Add item
            </button>
          )}
        </div>
      </div>

      {/* Categories: add or rename */}
      {showCategories && canEdit && (
        <div className="bg-white border border-blue-200 rounded-xl p-4 shadow-xs space-y-3 text-xs">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold text-slate-900">Categories</h2>
            <button onClick={() => setShowCategories(false)} aria-label="Close" className="text-slate-500 hover:text-slate-800">
              <X className="w-4 h-4" />
            </button>
          </div>
          <div className="flex flex-wrap gap-1.5">
            {categories.map((c) => (
              <span key={c.name} className="bg-slate-100 border border-slate-200 text-slate-700 px-2 py-0.5 rounded font-medium">
                {c.name} <span className="text-slate-500">({c.productCount})</span>
              </span>
            ))}
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <form
              onSubmit={(e) => {
                e.preventDefault();
                sendCategory("POST", { name: newCategory }, `Category "${newCategory.trim()}" added.`);
              }}
              className="space-y-1.5"
            >
              <label className="block text-slate-700 font-medium">Add category</label>
              <div className="flex gap-2">
                <input value={newCategory} onChange={(e) => setNewCategory(e.target.value)} placeholder="e.g. Chairs" className={inputCls} />
                <button type="submit" disabled={!newCategory.trim()} className="px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-white font-semibold disabled:opacity-50">
                  Add
                </button>
              </div>
            </form>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                sendCategory("PATCH", { from: renameFrom, to: renameTo }, `"${renameFrom}" is now called "${renameTo.trim()}". Its items moved too.`);
              }}
              className="space-y-1.5"
            >
              <label className="block text-slate-700 font-medium">Rename category (its items move with it)</label>
              <div className="flex gap-2">
                <select value={renameFrom} onChange={(e) => setRenameFrom(e.target.value)} className={inputCls}>
                  <option value="">Choose…</option>
                  {categoryNames.map((n) => (
                    <option key={n} value={n}>{n}</option>
                  ))}
                </select>
                <input value={renameTo} onChange={(e) => setRenameTo(e.target.value)} placeholder="New name" className={inputCls} />
                <button type="submit" disabled={!renameFrom || !renameTo.trim()} className="px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-white font-semibold disabled:opacity-50">
                  Rename
                </button>
              </div>
            </form>
          </div>
          {categoryMessage && (
            <p className={categoryMessage.ok ? "text-emerald-700 font-medium" : "text-rose-700 font-medium"}>{categoryMessage.text}</p>
          )}
        </div>
      )}

      {/* Search and category */}
      <div className="flex flex-wrap items-center gap-3">
        <ListSearch value={search} onChange={setSearch} placeholder="Item name, short name or size" />
        <select aria-label="Category" value={selectedCategory} onChange={(e) => setSelectedCategory(e.target.value)} className="h-11 px-3 rounded-lg border border-slate-300 bg-white text-base text-slate-900 max-sm:w-full">
          <option value="">All categories</option>
          {categoryNames.map((n) => (
            <option key={n} value={n}>{n}</option>
          ))}
        </select>
        <label className="flex items-center gap-2 h-11 text-base text-slate-800">
          <input type="checkbox" checked={onlyOut} onChange={(e) => setOnlyOut(e.target.checked)} className="w-5 h-5" />
          Only items out on rent
        </label>
      </div>

      {/* Every item. Press one to see where its pieces are and its stock history */}
      <div className="bg-white rounded-xl overflow-hidden border border-slate-200">
        {/* Long list: from tablets up it scrolls in its own box, so the column names stay in view */}
        <div className="overflow-auto md:max-h-[75dvh]">
          <table className="cards cards-grid w-full text-left text-base">
            <thead className="md:[&_th]:sticky md:[&_th]:top-0 md:[&_th]:z-[2]">
              <tr className="border-b border-slate-200 text-sm">
                <th className="py-2.5 px-4 font-medium">Item</th>
                <th className="py-2.5 px-3 font-medium hidden lg:table-cell">Category</th>
                <th className="py-2.5 px-3 font-medium text-right hidden sm:table-cell">Rent a day</th>
                <th className="py-2.5 px-3 font-medium text-right">We own</th>
                <th className="py-2.5 px-3 font-medium text-right">In godown</th>
                <th className="py-2.5 px-3 font-medium text-right">On rent</th>
                <th className="py-2.5 px-3 font-medium text-right hidden sm:table-cell">Damaged</th>
                <th className="py-2.5 px-3 font-medium text-right hidden sm:table-cell">Missing</th>
                <th className="py-2.5 px-4"><span className="sr-only">Edit</span></th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {rows.length === 0 ? (
                <tr>
                  <td colSpan={COLUMNS} className="py-8 text-center text-slate-600">
                    {!loaded ? "Loading…" : onlyOut ? "No items are out on rent." : `No items found.${canCreate ? " Press Add item." : ""}`}
                  </td>
                </tr>
              ) : (
                rows.map((p) => (
                  <tr key={p.id} onClick={rowOpens(() => router.push(`/inventory/products/${p.id}`))} className={`cursor-pointer hover:bg-slate-50 ${p.isActive === false ? "text-slate-500" : ""}`}>
                    <td className="card-title py-2.5 px-4">
                      <Link href={`/inventory/products/${p.id}`} className="font-medium text-blue-700 hover:underline">{p.name}</Link>
                      {p.isActive === false && <span className="ml-2 text-sm">Not in use</span>}
                      <div className="text-sm font-normal text-slate-600">
                        {[p.sizeSpec, p.unit && p.unit !== "Nos" ? p.unit : "", p.alias ? `short name ${p.alias}` : ""].filter(Boolean).join(" · ")}
                        <span className="sm:hidden">{p.sizeSpec ? " · " : ""}{p.defaultRentalRate > 0 ? `${formatINR(p.defaultRentalRate)} a day` : "No rate"}</span>
                      </div>
                    </td>
                    <td data-label="Category" className="card-hide py-2.5 px-3 hidden lg:table-cell text-slate-700">{p.categoryName || DEFAULT_CATEGORY}</td>
                    <td data-label="Rent a day" className="card-hide py-2.5 px-3 text-right tabular-nums hidden sm:table-cell">{p.defaultRentalRate > 0 ? formatINR(p.defaultRentalRate) : <span className="text-slate-500">No rate</span>}</td>
                    <td data-label="We own" className="py-2.5 px-3 text-right tabular-nums font-medium text-slate-900">{p.totalOwnedQuantity}</td>
                    <td data-label="In godown" className="py-2.5 px-3 text-right tabular-nums font-semibold text-emerald-700">{p.availableQuantity}</td>
                    <td data-label="On rent" className={`py-2.5 px-3 text-right tabular-nums ${p.rentedQuantity > 0 ? "font-semibold text-amber-800" : "text-slate-500"}`}>{p.rentedQuantity}</td>
                    <td data-label="Damaged" className={`py-2.5 px-3 text-right tabular-nums hidden sm:table-cell ${p.damagedQuantity > 0 ? "text-rose-700" : "text-slate-500"}`}>{p.damagedQuantity}</td>
                    <td data-label="Missing" className={`py-2.5 px-3 text-right tabular-nums hidden sm:table-cell ${(p.missingQuantity || 0) > 0 ? "text-rose-700" : "text-slate-500"}`}>{p.missingQuantity || 0}</td>
                    <td className="card-actions py-1 px-4 text-right">
                      {canEdit && (
                        <button type="button" onClick={() => setEditingProduct({ ...p })} title="Edit item" aria-label={`Edit ${p.name}`} className={iconBtn}>
                          <Edit2 className="w-5 h-5" strokeWidth={1.75} aria-hidden="true" />
                        </button>
                      )}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Add Modal */}
      {showAddModal && (
        <div className="fixed inset-0 z-50 flex items-start justify-center bg-black/50 backdrop-blur-sm p-4 overflow-y-auto overscroll-contain [&>*]:my-auto">
          <div className="bg-white border border-slate-200 rounded-xl p-6 max-w-lg w-full my-8 space-y-4 shadow-xl">
            <div className="flex items-center justify-between pb-3 border-b border-slate-200">
              <h3 className="text-base font-semibold text-slate-900 flex items-center gap-2">
                <Plus className="w-5 h-5 text-blue-600" />
                Add item
              </h3>
              <button onClick={() => setShowAddModal(false)} className="text-slate-500 hover:text-slate-600">
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleCreate} className="space-y-3.5 text-xs">
              <div>
                <label className="block text-slate-700 font-medium mb-1">Item name *</label>
                <input
                  type="text"
                  value={formData.name}
                  onChange={(e) => setFormData({ ...formData, name: e.target.value })}
                  placeholder="e.g., LED Stage, 10kg Dabara, Chair With Cover"
                  className={inputCls}
                  required
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-slate-700 font-medium mb-1">Size</label>
                  <input
                    type="text"
                    value={formData.sizeSpec}
                    onChange={(e) => setFormData({ ...formData, sizeSpec: e.target.value })}
                    placeholder="e.g. 4*18, 8*8, Standard"
                    className={inputCls}
                  />
                </div>
                <div>
                  <label className="block text-slate-700 font-medium mb-1">Category</label>
                  <select
                    value={formData.categoryName}
                    onChange={(e) => setFormData({ ...formData, categoryName: e.target.value })}
                    className={inputCls}
                  >
                    {categoryOptions(formData.categoryName).map((n) => (
                      <option key={n} value={n}>{n}</option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-slate-700 font-medium mb-1">Unit</label>
                  <input
                    type="text"
                    value={formData.unit}
                    onChange={(e) => setFormData({ ...formData, unit: e.target.value })}
                    placeholder="Nos, SqFt, Set"
                    className={inputCls}
                  />
                </div>
                <div>
                  <label className="block text-slate-700 font-medium mb-1">Short name</label>
                  <input
                    type="text"
                    value={formData.alias}
                    onChange={(e) => setFormData({ ...formData, alias: e.target.value })}
                    className={inputCls}
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-slate-700 font-medium mb-1">Rent per day (₹)</label>
                  <input
                    type="number"
                    step="0.01"
                    min={0}
                    value={formData.defaultRentalRate}
                    onChange={(e) => setFormData({ ...formData, defaultRentalRate: Math.max(0, parseFloat(e.target.value) || 0) })}
                    className={`${inputCls} font-mono`}
                  />
                </div>
                <div>
                  <label className="block text-slate-700 font-medium mb-1">How many you have now</label>
                  <input
                    type="number"
                    min={0}
                    max={MAX_STOCK_QUANTITY}
                    value={formData.totalOwnedQuantity}
                    onChange={(e) => setFormData({ ...formData, totalOwnedQuantity: Math.max(0, parseInt(e.target.value) || 0) })}
                    className={`${inputCls} font-mono`}
                  />
                </div>
              </div>

              <div className="flex justify-end gap-3 pt-3 border-t border-slate-200">
                <button
                  type="button"
                  onClick={() => setShowAddModal(false)}
                  className="px-4 py-2 rounded-lg bg-white border border-slate-200 hover:bg-slate-50 text-slate-700 font-medium"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="px-5 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-white font-semibold shadow-sm"
                >
                  {saving ? "Saving..." : "Add item"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Edit Modal */}
      {editingProduct && (
        <div className="fixed inset-0 z-50 flex items-start justify-center bg-black/50 backdrop-blur-sm p-4 overflow-y-auto overscroll-contain [&>*]:my-auto">
          <div className="bg-white border border-slate-200 rounded-xl p-6 max-w-lg w-full my-8 space-y-4 shadow-xl">
            <div className="flex items-center justify-between pb-3 border-b border-slate-200">
              <h3 className="text-base font-semibold text-slate-900 flex items-center gap-2">
                <Edit2 className="w-5 h-5 text-blue-600" />
                Edit item
              </h3>
              <button onClick={() => setEditingProduct(null)} className="text-slate-500 hover:text-slate-600">
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleUpdate} className="space-y-3.5 text-xs">
              <div>
                <label className="block text-slate-700 font-medium mb-1">Item name</label>
                <input
                  type="text"
                  value={editingProduct.name}
                  onChange={(e) => setEditingProduct({ ...editingProduct, name: e.target.value })}
                  className={inputCls}
                  required
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-slate-700 font-medium mb-1">Size</label>
                  <input
                    type="text"
                    value={editingProduct.sizeSpec || ""}
                    onChange={(e) => setEditingProduct({ ...editingProduct, sizeSpec: e.target.value })}
                    className={inputCls}
                  />
                </div>
                <div>
                  <label className="block text-slate-700 font-medium mb-1">Category</label>
                  <select
                    value={editingProduct.categoryName || DEFAULT_CATEGORY}
                    onChange={(e) => setEditingProduct({ ...editingProduct, categoryName: e.target.value })}
                    className={inputCls}
                  >
                    {categoryOptions(editingProduct.categoryName).map((n) => (
                      <option key={n} value={n}>{n}</option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-slate-700 font-medium mb-1">Unit</label>
                  <input
                    type="text"
                    value={editingProduct.unit || ""}
                    onChange={(e) => setEditingProduct({ ...editingProduct, unit: e.target.value })}
                    placeholder="Nos"
                    className={inputCls}
                  />
                </div>
                <div>
                  <label className="block text-slate-700 font-medium mb-1">Short name</label>
                  <input
                    type="text"
                    value={editingProduct.alias || ""}
                    onChange={(e) => setEditingProduct({ ...editingProduct, alias: e.target.value })}
                    className={inputCls}
                  />
                </div>
                <div>
                  <label className="block text-slate-700 font-medium mb-1">Rent per day (₹)</label>
                  <input
                    type="number"
                    step="0.01"
                    min={0}
                    value={editingProduct.defaultRentalRate}
                    onChange={(e) =>
                      setEditingProduct({ ...editingProduct, defaultRentalRate: Math.max(0, parseFloat(e.target.value) || 0) })
                    }
                    className={`${inputCls} font-mono`}
                  />
                </div>
              </div>

              <label className="flex items-start gap-2 p-3 bg-slate-50 border border-slate-200 rounded-lg text-slate-800 cursor-pointer">
                <input
                  type="checkbox"
                  className="mt-0.5"
                  checked={editingProduct.isActive === false}
                  onChange={(e) => setEditingProduct({ ...editingProduct, isActive: !e.target.checked })}
                />
                <span>
                  <span className="font-semibold">Not in use</span> (hide from bills and quotations). Old bills keep the item.
                </span>
              </label>

              <div className="p-3 bg-slate-50 border border-slate-200 rounded-lg text-slate-700 space-y-2">
                <div className="grid grid-cols-3 sm:grid-cols-5 gap-x-2 gap-y-3 text-center">
                  {(
                    [
                      ["Owned", editingProduct.totalOwnedQuantity, "text-slate-900"],
                      ["In godown", editingProduct.availableQuantity, "text-emerald-600"],
                      ["On rent", editingProduct.rentedQuantity, "text-amber-600"],
                      ["Damaged", editingProduct.damagedQuantity, "text-rose-600"],
                      ["Missing", editingProduct.missingQuantity || 0, "text-slate-600"],
                    ] as [string, number, string][]
                  ).map(([label, value, cls]) => (
                    <div key={label}>
                      <div className="text-slate-500 text-2xs font-semibold">{label}</div>
                      <div className={`font-mono text-sm font-semibold ${cls}`}>{value}</div>
                    </div>
                  ))}
                </div>
                <p className="text-slate-600">
                  To change stock, use{" "}
                  <Link href="/inventory/stock-count" className="font-semibold text-blue-700 underline">Stock count</Link> or{" "}
                  <Link href="/inventory/stock-entry" className="font-semibold text-blue-700 underline">Stock entry</Link>, so every change shows in the stock history.
                </p>
              </div>

              <div className="flex justify-end gap-3 pt-3 border-t border-slate-200">
                <button
                  type="button"
                  onClick={() => setEditingProduct(null)}
                  className="px-4 py-2 rounded-lg bg-white border border-slate-200 hover:bg-slate-50 text-slate-700 font-medium"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="px-5 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-white font-semibold shadow-sm disabled:opacity-60"
                >
                  {saving ? "Saving..." : "Save"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
