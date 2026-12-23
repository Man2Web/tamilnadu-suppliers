"use client";

import React, { useEffect, useMemo, useState } from "react";
import { Loader2, Plus, Trash2, X } from "lucide-react";
import NumberInput from "@/components/ui/NumberInput";
import SearchableSelect from "@/components/ui/SearchableSelect";
import AddItemDialog from "@/components/ui/AddItemDialog";
import {
  billTaxRatePercent,
  calculateDocumentFinancials,
  calculateFinalSettlement,
  formatINR,
  isInterStateSupply,
} from "@/lib/calculations/financial";
import { otherChargeLines } from "@/lib/extraCharges";
import { useAuth } from "@/lib/auth/AuthContext";
import GstPlaceChoice, { OTHER_STATE_PENDING } from "@/components/documents/GstPlaceChoice";
import type { Bill, Company, Product } from "@/lib/types";

type Line = {
  key: string;
  id?: string;
  productId: string;
  itemName: string;
  sizeSpec?: string;
  quantity: string;
  unitPrice: string;
  days: string;
};

type ChargeRow = { key: string; label: string; amount: string };

const num = (v: string) => (v.trim() === "" ? 0 : Number(v));
const round2 = (n: number) => Math.round(n * 100) / 100;

/**
 * "Edit bill" on a saved bill (open or finished): items (how many, rate, remove, add), transport, loading, labour,
 * other charges and discount, in one box. The server works out the new total and refuses anything unsafe:
 * pieces already sent stay on the bill, and the total cannot go below money already paid.
 * A finished bill stays finished when it is still fully paid; if the customer must pay more, the server opens it again.
 */
export default function EditBillDialog({
  bill,
  lines,
  sentByProduct,
  onClose,
  onSaved,
}: {
  bill: Bill;
  lines: { id: string; productId?: string | null; itemName: string; sizeSpec?: string | null; quantity: number; unitPrice: number; days?: number }[];
  sentByProduct: Map<string, number>;
  onClose: () => void;
  onSaved: (saved: Bill | null) => void | Promise<void>;
}) {
  const { fetchWithAuth } = useAuth();
  const billDays = Math.max(1, Number(bill.rentalDuration || bill.rentalDays || 1));
  const finished = ["CLOSED", "SETTLED", "PAID"].includes(String(bill.status));
  const [rows, setRows] = useState<Line[]>(() =>
    lines.map((l) => ({
      key: l.id,
      id: l.id,
      productId: l.productId || "",
      itemName: l.itemName,
      sizeSpec: l.sizeSpec || "",
      quantity: String(l.quantity ?? ""),
      unitPrice: String(l.unitPrice ?? ""),
      days: String(Math.max(1, Number(l.days || billDays) || 1)),
    }))
  );
  const [transport, setTransport] = useState(String(bill.transportCharges || ""));
  const [loading, setLoading] = useState(String(bill.loadingCharges || ""));
  const [labour, setLabour] = useState(String(bill.laborCharges || ""));
  const [discount, setDiscount] = useState(String(bill.discountAmount || ""));
  const [others, setOthers] = useState<ChargeRow[]>(() =>
    otherChargeLines(bill).map((c, i) => ({ key: `c-${i}`, label: c.label, amount: String(c.amount) }))
  );
  const [products, setProducts] = useState<Product[]>([]);
  const [rates, setRates] = useState<Record<string, number>>({});
  const [picking, setPicking] = useState("");
  // "Add new item" from the Add item list: the name typed so far (null when the box is closed)
  const [addNewName, setAddNewName] = useState<string | null>(null);
  const [itemNotice, setItemNotice] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Billed by: another company can be chosen (its GST and its bill number then apply)
  const [companies, setCompanies] = useState<Company[]>([]);
  const [companyId, setCompanyId] = useState(String(bill.companyId || ""));
  // State for GST (same state = CGST + SGST, other state = IGST). Sent only when changed here.
  const billHomeState = String((bill.companySnapshot as { state?: string } | null)?.state || "Tamil Nadu");
  const billWasIgst = Number(bill.igstRate || 0) > 0 || Number(bill.igstAmount || 0) > 0;
  const [place, setPlace] = useState(bill.supplyState || (billWasIgst ? OTHER_STATE_PENDING : billHomeState));
  const [placeTouched, setPlaceTouched] = useState(false);
  // Enter in a box of an item line opens the "Add item" list
  const [openAddList, setOpenAddList] = useState(0);

  useEffect(() => {
    fetchWithAuth("/api/companies")
      .then((r) => (r.ok ? r.json() : []))
      .then((d) => setCompanies(Array.isArray(d) ? d : []))
      .catch(() => setCompanies([]));
    fetchWithAuth("/api/products")
      .then((r) => (r.ok ? r.json() : []))
      .then((d) => setProducts(Array.isArray(d) ? d : []))
      .catch(() => setProducts([]));
    if (bill.customerId) {
      fetchWithAuth(`/api/customer-rates?customerId=${encodeURIComponent(bill.customerId)}`)
        .then((r) => (r.ok ? r.json() : []))
        .then((d) => {
          const m: Record<string, number> = {};
          if (Array.isArray(d)) for (const r of d) m[r.productId] = Number(r.rate) || 0;
          setRates(m);
        })
        .catch(() => setRates({}));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bill.customerId]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || saving) return;
      // Escape in the "Add new item" box closes only that box
      if (addNewName !== null) setAddNewName(null);
      else onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose, saving, addNewName]);

  const options = useMemo(
    () =>
      products.map((p) => ({
        value: p.id,
        label: `${p.name}${p.sizeSpec ? ` (${p.sizeSpec})` : ""} - ₹${rates[p.id] ?? p.defaultRentalRate}/${p.unit}`,
        searchText: p.sizeSpec || "",
        hint: `${Number(p.availableQuantity || 0)} in godown`,
      })),
    [products, rates]
  );

  // Pieces of each item on the bill after this change (an item may be on two lines)
  const onBill = (productId: string, without?: string) =>
    rows.filter((r) => r.productId === productId && r.key !== without).reduce((s, r) => s + (Number(r.quantity) || 0), 0);

  const addItem = (productId: string, given?: Product) => {
    const p = given || products.find((x) => x.id === productId);
    if (!p) return;
    const key = `new-${productId}-${Date.now()}`;
    setRows((prev) => [
      ...prev,
      {
        key,
        productId: p.id,
        itemName: p.name,
        sizeSpec: p.sizeSpec || "",
        quantity: "1",
        unitPrice: String(rates[p.id] ?? p.defaultRentalRate ?? 0),
        days: String(billDays),
      },
    ]);
    setPicking("");
    // Straight to "How many" of the new item
    window.setTimeout(() => {
      const q = document.getElementById(`edit-qty-${key}`) as HTMLInputElement | null;
      q?.focus();
      q?.select();
    }, 50);
  };

  const update = (key: string, field: "quantity" | "unitPrice" | "days", value: string) =>
    setRows((prev) => prev.map((r) => (r.key === key ? { ...r, [field]: value } : r)));

  // Companies that can be chosen: the ones switched on, and the bill's own company
  const companyChoices = companies.filter((c) => c.isActive !== false || c.id === bill.companyId);
  const chosenCompany = companyId !== bill.companyId ? companies.find((c) => c.id === companyId) || null : null;
  const gstWord = (t?: string | null) => (t === "GST" || t === "GST_REGISTERED" ? "with GST" : "without GST");

  // The new total, worked out the same way as the server (items and charges with GST, then extra days rent and damage charges)
  const itemsTotal = round2(rows.reduce((s, r) => s + (Number(r.quantity) || 0) * (Number(r.unitPrice) || 0) * (Number(r.days) || 0), 0));
  const othersTotal = round2(others.reduce((s, c) => s + (num(c.amount) || 0), 0));
  const chargesTotal = round2((num(transport) || 0) + (num(loading) || 0) + (num(labour) || 0) + othersTotal);
  const fin = calculateDocumentFinancials({
    taxType: (chosenCompany ? chosenCompany.gstType : bill.taxType) as any,
    itemsSubtotal: itemsTotal,
    transportCharges: num(transport) || 0,
    loadingCharges: num(loading) || 0,
    laborCharges: num(labour) || 0,
    otherCharges: othersTotal,
    discountAmount: num(discount) || 0,
    isInterState:
      chosenCompany || placeTouched
        ? isInterStateSupply(chosenCompany?.state || billHomeState, placeTouched ? place : bill.supplyState)
        : billWasIgst,
  });
  const homeState = chosenCompany?.state || billHomeState;
  const isGstNow = ["GST", "GST_REGISTERED"].includes(String(chosenCompany ? chosenCompany.gstType : bill.taxType));
  const oldRentPerDay = lines.reduce((s, l) => s + (Number(l.quantity) || 0) * (Number(l.unitPrice) || 0), 0);
  const newRentPerDay = rows.reduce((s, r) => s + (Number(r.quantity) || 0) * (Number(r.unitPrice) || 0), 0);
  const extraDays = Math.max(0, Number(bill.additionalRentalDays || 0));
  const extraRent =
    extraDays > 0
      ? Math.max(0, round2(Number(bill.additionalRentalCharges || 0) + (newRentPerDay - oldRentPerDay) * extraDays))
      : Number(bill.additionalRentalCharges || 0);
  const settlement = calculateFinalSettlement({
    originalGrandTotal: fin.grandTotal,
    additionalRentalCharges: extraRent,
    approvedDamageCharges: Number(bill.approvedDamageCharges || 0),
    approvedMissingCharges: Number(bill.approvedMissingCharges || 0),
    lateFeeCharges: Number(bill.lateFeeCharges || 0),
    taxRatePercent: billTaxRatePercent(chosenCompany ? fin : bill),
    discountAmount: Number((bill as any).settlementDiscountAmount || 0),
  });
  const newTotal = settlement.revisedGrandTotal;
  const extrasOnTop = round2(newTotal - fin.grandTotal);
  const paid = round2(Number(bill.amountPaid || 0) + Number(bill.advancePaid || 0) + Number(bill.depositAdjustment || 0));
  const moreToPay = round2(newTotal - paid);

  const save = async () => {
    setError(null);
    if (rows.length === 0) {
      setError("A bill needs at least one item. To drop every item, cancel the bill instead.");
      return;
    }
    for (const r of rows) {
      const q = Number(r.quantity);
      if (!Number.isInteger(q) || q < 1) {
        setError(`Type a whole number of 1 or more for ${r.itemName}.`);
        return;
      }
      if (!(Number(r.unitPrice) >= 0) || r.unitPrice.trim() === "") {
        setError(`Type the rate for ${r.itemName}.`);
        return;
      }
      const d = Number(r.days);
      if (!Number.isInteger(d) || d < 1 || d > 365) {
        setError(`Type the days for ${r.itemName} as a whole number from 1 to 365.`);
        return;
      }
    }
    for (const [name, v] of [["Transport", transport], ["Loading", loading], ["Labour", labour], ["Discount", discount]] as const) {
      if (!(num(v) >= 0)) {
        setError(`Type ${name} as ₹0 or more.`);
        return;
      }
    }
    for (const c of others) {
      if (!(num(c.amount) >= 0)) {
        setError(`Type the amount for ${c.label.trim() || "the other charge"}.`);
        return;
      }
      if (num(c.amount) > 0 && !c.label.trim()) {
        setError("Type a name for every other charge (for example Generator rent).");
        return;
      }
    }
    if (placeTouched && isGstNow && place === OTHER_STATE_PENDING) {
      setError("You chose Other state (IGST). Choose the customer's state under GST.");
      return;
    }
    setSaving(true);
    try {
      const res = await fetchWithAuth(`/api/bills/${bill.id}/items`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          lines: rows.map((r) =>
            r.id
              ? { id: r.id, quantity: Number(r.quantity), unitPrice: Number(r.unitPrice), days: Number(r.days) }
              : { productId: r.productId, quantity: Number(r.quantity), unitPrice: Number(r.unitPrice), days: Number(r.days) }
          ),
          ...(chosenCompany ? { companyId: chosenCompany.id } : {}),
          ...(placeTouched && place !== OTHER_STATE_PENDING ? { supplyState: place } : {}),
          charges: {
            transportCharges: num(transport) || 0,
            loadingCharges: num(loading) || 0,
            laborCharges: num(labour) || 0,
            discountAmount: num(discount) || 0,
            extraCharges: others
              .filter((c) => num(c.amount) > 0)
              .map((c, i) => ({ id: `charge-${i + 1}`, label: c.label.trim(), amount: num(c.amount) })),
          },
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "Could not save the changes. Try again.");
      await onSaved((data.bill as Bill) || null);
    } catch (e: any) {
      setError(e?.message || "Could not save the changes. Try again.");
      setSaving(false);
    }
  };

  const fieldCls =
    "w-full h-11 bg-white border border-slate-300 rounded-lg px-3 text-base text-right tabular-nums text-slate-900 focus:outline-none focus:border-blue-600 focus:ring-4 focus:ring-blue-100";
  const textCls =
    "w-full h-11 bg-white border border-slate-300 rounded-lg px-3 text-base text-slate-900 focus:outline-none focus:border-blue-600 focus:ring-4 focus:ring-blue-100";
  const labelCls = "block text-sm font-medium text-slate-700 mb-1";

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center bg-slate-900/40 p-4 overflow-y-auto overscroll-contain [&>*]:my-auto" role="dialog" aria-modal="true" aria-labelledby="edit-bill-title">
      <div className="w-full max-w-4xl bg-white rounded-xl shadow-xl border border-slate-200 my-4">
        <div className="flex items-start justify-between gap-4 px-4 sm:px-6 pt-5 pb-3 border-b border-slate-100">
          <div>
            <h2 id="edit-bill-title" className="text-xl font-semibold text-slate-900">
              Edit bill {bill.billNumber}
            </h2>
            <p className="text-base text-slate-600 mt-1">
              {finished
                ? "This bill is finished. Change items, rates, charges or discount, then press Save changes. If the customer has to pay more, or get money back, the bill opens again for that."
                : "Change items, rates, charges or discount, then press Save changes. The total is worked out again for you."}
            </p>
          </div>
          <button type="button" onClick={onClose} disabled={saving} aria-label="Close" className="p-2 text-slate-500 hover:text-slate-800 rounded-lg">
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="px-4 sm:px-6 py-4 overflow-x-auto">
          {companyChoices.length > 1 && (
            <div className="mb-5">
              <label htmlFor="edit-bill-company" className={labelCls}>Billed by (company)</label>
              <select
                id="edit-bill-company"
                value={companyId}
                onChange={(e) => setCompanyId(e.target.value)}
                className={`${textCls} max-w-xl`}
              >
                {companyChoices.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name} ({gstWord(c.gstType)})
                  </option>
                ))}
              </select>
              {chosenCompany && (
                <p className="mt-2 text-sm text-amber-900 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2 max-w-xl">
                  The bill moves to {chosenCompany.name} and is worked out {gstWord(chosenCompany.gstType)}. It gets the next bill
                  number of {chosenCompany.name}; the number {bill.billNumber} is not used again. Send the new bill to the customer.
                </p>
              )}
            </div>
          )}
          {isGstNow && (
            <div className="mb-5 max-w-xl">
              <GstPlaceChoice
                idPrefix="edit-bill"
                companyState={homeState}
                value={place}
                onChange={(v) => {
                  setPlace(v);
                  setPlaceTouched(true);
                }}
              />
            </div>
          )}
          <h3 className="text-base font-semibold text-slate-900 mb-1">Items</h3>
          <table className="w-full text-left text-base max-sm:block">
            <thead className="max-sm:hidden">
              <tr className="text-sm text-slate-600 border-b border-slate-200">
                <th className="py-2 pr-3 font-medium">Item</th>
                <th className="py-2 px-2 font-medium text-right w-28">How many</th>
                <th className="py-2 px-2 font-medium text-right w-24">Days</th>
                <th className="py-2 px-2 font-medium text-right w-36">Rate / day (₹)</th>
                <th className="py-2 px-2 font-medium text-right w-32">Amount</th>
                <th className="py-2 pl-2 w-12">
                  <span className="sr-only">Remove</span>
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 sm:divide-slate-100 max-sm:block">
              {rows.map((r) => {
                const sent = sentByProduct.get(r.productId) || 0;
                // An item already sent stays on the bill: it can only be removed if another line still covers what was sent
                const canRemove = sent === 0 || onBill(r.productId, r.key) >= sent;
                const amount = (Number(r.quantity) || 0) * (Number(r.unitPrice) || 0) * (Number(r.days) || 0);
                return (
                  <tr
                    key={r.key}
                    className="max-sm:grid max-sm:grid-cols-3 max-sm:gap-2 max-sm:py-3"
                    onKeyDown={(e) => {
                      if (e.key !== "Enter" || e.defaultPrevented || !(e.target instanceof HTMLInputElement)) return;
                      e.preventDefault();
                      setOpenAddList(Date.now());
                    }}
                  >
                    <td className="sm:py-2 sm:pr-3 max-sm:order-1 max-sm:col-span-2 max-sm:self-center">
                      <div className="font-medium text-slate-900">{r.itemName}</div>
                      {(r.sizeSpec || sent > 0 || !r.id) && (
                        <div className="text-sm text-slate-500">
                          {[r.sizeSpec, sent > 0 ? `${sent} sent` : "", !r.id ? "new" : ""].filter(Boolean).join(" · ")}
                        </div>
                      )}
                    </td>
                    <td className="sm:p-2 max-sm:order-3">
                      <span aria-hidden="true" className="sm:hidden block text-sm text-slate-600 mb-1">How many</span>
                      <NumberInput id={`edit-qty-${r.key}`} value={r.quantity} min={sent > 0 ? sent : 1} onChange={(e) => update(r.key, "quantity", e.target.value)} className={fieldCls} aria-label={`How many ${r.itemName}`} />
                    </td>
                    <td className="sm:p-2 max-sm:order-3">
                      <span aria-hidden="true" className="sm:hidden block text-sm text-slate-600 mb-1">Days</span>
                      <NumberInput value={r.days} min={1} max={365} onChange={(e) => update(r.key, "days", e.target.value)} className={fieldCls} aria-label={`Days for ${r.itemName}`} />
                    </td>
                    <td className="sm:p-2 max-sm:order-3">
                      <span aria-hidden="true" className="sm:hidden block text-sm text-slate-600 mb-1">Rate (₹)</span>
                      <NumberInput value={r.unitPrice} step="0.01" min={0} onChange={(e) => update(r.key, "unitPrice", e.target.value)} className={fieldCls} aria-label={`Rate for ${r.itemName}`} />
                    </td>
                    <td className="sm:p-2 text-right tabular-nums text-slate-900 max-sm:order-4 max-sm:col-span-3 max-sm:font-medium">
                      <span className="sm:hidden font-normal text-sm text-slate-600">Amount </span>
                      {formatINR(amount)}
                    </td>
                    <td className="sm:py-2 sm:pl-2 text-center max-sm:order-2 max-sm:text-right">
                      <button
                        type="button"
                        onClick={() => setRows((prev) => prev.filter((x) => x.key !== r.key))}
                        disabled={!canRemove}
                        title={canRemove ? "Remove this item" : "Already sent, so it stays on the bill"}
                        aria-label={`Remove ${r.itemName}`}
                        className="h-10 w-10 inline-flex items-center justify-center text-slate-500 hover:text-rose-600 hover:bg-rose-50 rounded-lg disabled:opacity-30 disabled:hover:bg-transparent disabled:hover:text-slate-500"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>

          <div className="mt-3 flex flex-col sm:flex-row sm:items-center gap-2">
            <span className="text-base font-medium text-slate-800 inline-flex items-center gap-1.5 shrink-0">
              <Plus className="w-4 h-4" /> Add item
            </span>
            <div className="flex-1 max-w-xl">
              <SearchableSelect
                ariaLabel="Add item"
                openSignal={openAddList}
                value={picking}
                onChange={(v) => (v ? addItem(v) : setPicking(""))}
                onCreate={(typed) => {
                  setItemNotice(null);
                  setAddNewName(typed);
                }}
                placeholder="Choose item to add"
                searchPlaceholder="Type item name or size"
                emptyText="No item with that name"
                options={options}
              />
            </div>
          </div>

          <p className="mt-1 text-sm text-slate-600">Item not in the list? Type its name and choose &ldquo;Add new item&rdquo;.</p>
          {itemNotice && (
            <p className="mt-2 p-3 rounded-lg bg-amber-50 border border-amber-300 text-amber-900 text-base" role="status">
              {itemNotice}
            </p>
          )}

          <h3 className="text-base font-semibold text-slate-900 mt-6 mb-2">Charges</h3>
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
            <label>
              <span className={labelCls}>Transport (₹)</span>
              <NumberInput value={transport} step="0.01" min={0} onChange={(e) => setTransport(e.target.value)} className={fieldCls} placeholder="0" />
            </label>
            <label>
              <span className={labelCls}>Loading (₹)</span>
              <NumberInput value={loading} step="0.01" min={0} onChange={(e) => setLoading(e.target.value)} className={fieldCls} placeholder="0" />
            </label>
            <label>
              <span className={labelCls}>Labour (₹)</span>
              <NumberInput value={labour} step="0.01" min={0} onChange={(e) => setLabour(e.target.value)} className={fieldCls} placeholder="0" />
            </label>
            <label>
              <span className={labelCls}>Discount (₹)</span>
              <NumberInput value={discount} step="0.01" min={0} onChange={(e) => setDiscount(e.target.value)} className={fieldCls} placeholder="0" />
            </label>
          </div>

          <div className="mt-3 space-y-2">
            {others.map((c) => (
              <div key={c.key} className="flex items-end gap-2">
                <label className="flex-1">
                  <span className={labelCls}>Other charge name</span>
                  <input
                    value={c.label}
                    onChange={(e) => setOthers((prev) => prev.map((x) => (x.key === c.key ? { ...x, label: e.target.value } : x)))}
                    placeholder="For example Generator rent"
                    maxLength={80}
                    className={textCls}
                  />
                </label>
                <label className="w-40">
                  <span className={labelCls}>Amount (₹)</span>
                  <NumberInput
                    value={c.amount}
                    step="0.01"
                    min={0}
                    onChange={(e) => setOthers((prev) => prev.map((x) => (x.key === c.key ? { ...x, amount: e.target.value } : x)))}
                    className={fieldCls}
                    placeholder="0"
                  />
                </label>
                <button
                  type="button"
                  onClick={() => setOthers((prev) => prev.filter((x) => x.key !== c.key))}
                  aria-label={`Remove ${c.label || "this charge"}`}
                  title="Remove this charge"
                  className="h-11 w-11 inline-flex items-center justify-center text-slate-500 hover:text-rose-600 hover:bg-rose-50 rounded-lg"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              </div>
            ))}
            <button
              type="button"
              onClick={() => setOthers((prev) => [...prev, { key: `c-new-${Date.now()}`, label: "", amount: "" }])}
              className="h-10 px-4 inline-flex items-center gap-2 text-sm font-medium text-blue-700 border border-blue-200 rounded-lg hover:bg-blue-50"
            >
              <Plus className="w-4 h-4" /> Add other charge
            </button>
          </div>
        </div>

        {error && (
          <div role="alert" className="mx-6 mb-3 rounded-lg border border-rose-200 bg-rose-50 px-4 py-3 text-base text-rose-800">
            {error}
          </div>
        )}

        <div className="px-6 py-4 border-t border-slate-100 bg-slate-50 rounded-b-xl space-y-3">
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-x-6 gap-y-1 text-sm text-slate-600">
            <div>
              Items <span className="block text-base text-slate-900 tabular-nums">{formatINR(itemsTotal)}</span>
            </div>
            <div>
              Charges <span className="block text-base text-slate-900 tabular-nums">+{formatINR(chargesTotal)}</span>
            </div>
            <div>
              Discount <span className="block text-base text-slate-900 tabular-nums">−{formatINR(num(discount) || 0)}</span>
            </div>
            <div>
              GST <span className="block text-base text-slate-900 tabular-nums">+{formatINR(fin.totalTax)}</span>
            </div>
          </div>
          {extrasOnTop > 0.004 && (
            <p className="text-sm text-slate-600">Extra days rent and damage charges ({formatINR(extrasOnTop)}) stay on the bill.</p>
          )}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <div className="text-base text-slate-700">
                New total <span className="text-xl font-semibold text-slate-900 tabular-nums">{formatINR(newTotal)}</span>
                <span className="text-sm text-slate-500"> (now {formatINR(Number(bill.grandTotal || 0))})</span>
              </div>
              {paid > 0 && (
                <div
                  className={`text-sm mt-0.5 ${
                    moreToPay < -0.005 ? "text-rose-700" : moreToPay > 0.005 ? "text-amber-700" : "text-emerald-700"
                  }`}
                >
                  Paid so far {formatINR(paid)}.{" "}
                  {moreToPay < -0.005
                    ? `${formatINR(-moreToPay)} paid more than the new total. After saving, give it back (Payments → Give money back).`
                    : moreToPay > 0.005
                    ? `${formatINR(moreToPay)} more to pay.${finished ? " The bill will open again for the payment." : ""}`
                    : finished
                    ? "Still fully paid, so the bill stays finished."
                    : "Fully paid."}
                </div>
              )}
            </div>
            <div className="flex gap-2">
              <button type="button" onClick={onClose} disabled={saving} className="h-11 px-5 text-base font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50">
                Cancel
              </button>
              <button
                type="button"
                onClick={save}
                disabled={saving}
                className="h-11 px-6 inline-flex items-center gap-2 text-base font-semibold text-white bg-blue-700 rounded-lg hover:bg-blue-800 disabled:opacity-60"
              >
                {saving && <Loader2 className="w-4 h-4 animate-spin" />}
                Save changes
              </button>
            </div>
          </div>
        </div>
      </div>
      {addNewName !== null && (
        <AddItemDialog
          initialName={addNewName}
          onClose={() => setAddNewName(null)}
          onAdded={(product, alreadyExisted) => {
            setProducts((prev) => (prev.some((x) => x.id === product.id) ? prev : [...prev, product]));
            setAddNewName(null);
            addItem(product.id, product);
            // An item with this name was already saved: it is picked, and the number typed is not added to its stock
            setItemNotice(
              alreadyExisted
                ? `This item already exists, so it was added from the list. Its rate is ${formatINR(rates[product.id] ?? product.defaultRentalRate ?? 0)}. The number you typed was not added to stock. Use Stock count or Stock entry.`
                : null
            );
          }}
        />
      )}
    </div>
  );
}
