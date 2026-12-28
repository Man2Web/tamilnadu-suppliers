"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import { ArrowDown, ArrowUp, Loader2, Plus, Trash2, Undo2, X } from "lucide-react";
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
import { generateUuid } from "@/lib/utils/uuid";
import {
  billDatesAfterEdit,
  billDatesNow,
  billYearOf,
  extraDaysRentAfterEdit,
  isRealDate,
  plainDate,
  sentCountsByProduct,
  sentPiecesToTakeOff,
} from "@/lib/billEdit";
import type { Bill, Company, GatePass, Product } from "@/lib/types";

/** One line of the bill as it is saved now: an item, or a line with only a note (entryType "note"). */
export type EditBillLine = {
  id: string;
  entryType?: string;
  text?: string | null;
  productId?: string | null;
  itemName: string;
  sizeSpec?: string | null;
  deliveryLocation?: string | null;
  notes?: string | null;
  quantity: number;
  unitPrice: number;
  days?: number;
  amount?: number;
};

type Row = {
  /** The line's id. A new line gets its own here, so pressing Save twice never adds it twice. */
  id: string;
  /** Already on the saved bill */
  saved: boolean;
  isNote: boolean;
  text: string;
  productId: string;
  itemName: string;
  sizeSpec: string;
  place: string;
  note: string;
  quantity: string;
  unitPrice: string;
  days: string;
  /** The line has the bill's days, so it follows when the dates change */
  followsBillDays: boolean;
  removed: boolean;
};

type ChargeRow = { key: string; label: string; amount: string };

const num = (v: string) => (v.trim() === "" ? 0 : Number(v));
const round2 = (n: number) => Math.round(n * 100) / 100;

/**
 * "Edit bill" on a saved bill (open or finished): dates, every part of every item line (item, size, how many, days, rate,
 * place, note, order), note lines, charges and discount, in one box. The server works out the new total.
 * Taking pieces off that were already sent is allowed: the box says so under the item and asks once before saving.
 * A finished bill stays finished when it is still fully paid; if the customer must pay more, the server opens it again.
 */
export default function EditBillDialog({
  bill,
  lines,
  gatePasses,
  onClose,
  onSaved,
}: {
  bill: Bill;
  lines: EditBillLine[];
  gatePasses: GatePass[];
  onClose: () => void;
  onSaved: (saved: Bill | null) => void | Promise<void>;
}) {
  const { fetchWithAuth } = useAuth();
  const datesBefore = billDatesNow(bill);
  const billDateBefore = String(bill.billDate || "").slice(0, 10);
  const finished = ["CLOSED", "SETTLED", "PAID"].includes(String(bill.status));
  const before = useMemo(() => new Map(lines.map((l) => [l.id, l])), [lines]);
  const [rows, setRows] = useState<Row[]>(() =>
    lines.map((l) => {
      const days = Math.max(1, Number(l.days || datesBefore.days) || 1);
      return {
        id: l.id,
        saved: true,
        isNote: l.entryType === "note",
        text: l.text || (l.entryType === "note" ? l.itemName : "") || "",
        productId: l.productId || "",
        itemName: l.itemName,
        sizeSpec: l.sizeSpec || "",
        place: l.deliveryLocation || "",
        note: l.notes || "",
        quantity: String(l.quantity ?? ""),
        unitPrice: String(l.unitPrice ?? ""),
        days: String(days),
        followsBillDays: days === datesBefore.days,
        removed: false,
      };
    })
  );
  const [billDate, setBillDate] = useState(billDateBefore);
  const [fromDate, setFromDate] = useState(datesBefore.from);
  const [toDate, setToDate] = useState(datesBefore.to);
  // Pieces to put back in stock, shown once before saving ("Yes, put them back in stock")
  const [askPutBack, setAskPutBack] = useState<{ name: string; toStock: number }[] | null>(null);
  const [lastItemId, setLastItemId] = useState<string | null>(null);
  const savingNow = useRef(false);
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
  // The line whose item is being changed to a brand new item (null: the new item goes on a new line)
  const [addNewFor, setAddNewFor] = useState<string | null>(null);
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
      else if (askPutBack) setAskPutBack(null);
      else onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose, saving, addNewName, askPutBack]);

  const inUse = useMemo(() => products.filter((p) => p.isActive !== false), [products]);
  const options = useMemo(
    () =>
      inUse.map((p) => ({
        value: p.id,
        label: `${p.name}${p.sizeSpec ? ` (${p.sizeSpec})` : ""} - ₹${rates[p.id] ?? p.defaultRentalRate}/${p.unit}`,
        searchText: p.sizeSpec || "",
        hint: `${Number(p.availableQuantity || 0)} in godown`,
      })),
    [inUse, rates]
  );
  // The item of a line: only its name shows (its size and rate have their own boxes)
  const swapOptions = useMemo(
    () =>
      inUse.map((p) => ({
        value: p.id,
        label: p.name,
        searchText: p.sizeSpec || "",
        hint: [p.sizeSpec, `₹${rates[p.id] ?? p.defaultRentalRate}`, `${Number(p.availableQuantity || 0)} in godown`].filter(Boolean).join(" · "),
      })),
    [inUse, rates]
  );
  const swapOptionsFor = (r: Row) =>
    r.productId && !inUse.some((p) => p.id === r.productId) ? [{ value: r.productId, label: r.itemName }, ...swapOptions] : swapOptions;

  const dates = billDatesAfterEdit(bill, { from: fromDate, to: toDate });
  const active = rows.filter((r) => !r.removed);
  const itemRows = active.filter((r) => !r.isNote);

  /** Any change closes the "put them back in stock" question: it is asked again for what is on screen then */
  const changeRows = (fn: (prev: Row[]) => Row[]) => {
    setAskPutBack(null);
    setLastItemId(null);
    setRows(fn);
  };
  const update = (id: string, patch: Partial<Row>) => changeRows((prev) => prev.map((r) => (r.id === id ? { ...r, ...patch } : r)));

  const changeDate = (which: "from" | "to", value: string) => {
    const from = which === "from" ? value : fromDate;
    const to = which === "to" ? value : toDate;
    if (which === "from") setFromDate(value);
    else setToDate(value);
    if (!isRealDate(from) || !isRealDate(to) || to < from) return; // still typing
    const days = String(billDatesAfterEdit(bill, { from, to }).days);
    changeRows((prev) => prev.map((r) => (!r.isNote && r.followsBillDays ? { ...r, days } : r)));
  };

  const addItem = (productId: string, given?: Product) => {
    const p = given || products.find((x) => x.id === productId);
    if (!p) return;
    const id = generateUuid();
    changeRows((prev) => [
      ...prev,
      {
        id,
        saved: false,
        isNote: false,
        text: "",
        productId: p.id,
        itemName: p.name,
        sizeSpec: p.sizeSpec || "",
        place: "",
        note: "",
        quantity: "1",
        unitPrice: String(rates[p.id] ?? p.defaultRentalRate ?? 0),
        days: String(dates.days),
        followsBillDays: true,
        removed: false,
      },
    ]);
    setPicking("");
    // Straight to "How many" of the new item
    window.setTimeout(() => {
      const q = document.getElementById(`edit-qty-${id}`) as HTMLInputElement | null;
      q?.focus();
      q?.select();
    }, 50);
  };

  const addNoteLine = () => {
    const id = generateUuid();
    changeRows((prev) => [
      ...prev,
      { id, saved: false, isNote: true, text: "", productId: "", itemName: "", sizeSpec: "", place: "", note: "", quantity: "0", unitPrice: "0", days: "1", followsBillDays: false, removed: false },
    ]);
    window.setTimeout(() => document.getElementById(`edit-note-${id}`)?.focus(), 50);
  };

  /** Another item on the same line: its own size and rate; how many, days, place and note stay */
  const swapItem = (id: string, productId: string, given?: Product) => {
    const p = given || products.find((x) => x.id === productId);
    if (!p || rows.find((r) => r.id === id)?.productId === p.id) return;
    update(id, { productId: p.id, itemName: p.name, sizeSpec: p.sizeSpec || "", unitPrice: String(rates[p.id] ?? p.defaultRentalRate ?? 0) });
  };

  const removeRow = (r: Row) => {
    if (!r.isNote && itemRows.length === 1) {
      setLastItemId(r.id);
      return;
    }
    // A saved line stays on screen crossed out, so it can be put back; a line added just now simply goes
    changeRows((prev) => (r.saved ? prev.map((x) => (x.id === r.id ? { ...x, removed: true } : x)) : prev.filter((x) => x.id !== r.id)));
  };

  const move = (id: string, step: -1 | 1) =>
    changeRows((prev) => {
      const i = prev.findIndex((r) => r.id === id);
      let j = i + step;
      while (prev[j]?.removed) j += step;
      if (i < 0 || !prev[j]) return prev;
      const next = [...prev];
      [next[i], next[j]] = [next[j], next[i]];
      return next;
    });

  // Pieces already sent that this change takes off the bill, and the line each one is explained under
  const sentCounts = useMemo(() => sentCountsByProduct(gatePasses), [gatePasses]);
  const takenOff = [...sentCounts].flatMap(([productId, counts]) => {
    const now = itemRows.filter((r) => r.productId === productId);
    // An empty box is still being typed in: count it as it was
    const onBill = now.reduce((s, r) => s + (r.quantity.trim() === "" ? Number(before.get(r.id)?.quantity) || 0 : Number(r.quantity) || 0), 0);
    const t = sentPiecesToTakeOff(counts, onBill);
    if (t.toStock + t.alreadyBack === 0) return [];
    const was = (r: Row) => before.get(r.id)?.productId === productId;
    const under =
      rows.find((r) => r.removed && was(r)) ||
      itemRows.find((r) => was(r) && r.productId !== productId) ||
      now.find((r) => Number(r.quantity) < Number(before.get(r.id)?.quantity || 0)) ||
      now[now.length - 1];
    const text =
      `${counts.sent} ${counts.name} were sent.` +
      (t.toStock > 0 ? ` Saving puts ${t.toStock} back in stock.` : "") +
      (t.alreadyBack > 0 ? ` ${t.alreadyBack} came back already, stock has them.` : "") +
      (t.lostStay > 0 ? ` ${t.lostStay} damaged or missing stay on the damage list.` : "");
    return [{ productId, name: counts.name, toStock: t.toStock, under: under?.id || "", text }];
  });
  const putBack = takenOff.filter((t) => t.toStock > 0);

  // Companies that can be chosen: the ones switched on, and the bill's own company
  const companyChoices = companies.filter((c) => c.isActive !== false || c.id === bill.companyId);
  const chosenCompany = companyId !== bill.companyId ? companies.find((c) => c.id === companyId) || null : null;
  const gstWord = (t?: string | null) => (t === "GST" || t === "GST_REGISTERED" ? "with GST" : "without GST");

  // The new total, worked out the same way as the server (items and charges with GST, then extra days rent and damage charges)
  const amountOf = (r: Row) => {
    const was = before.get(r.id);
    // A line whose numbers did not change keeps its saved amount, the same as on the server
    if (was?.amount !== undefined && Number(r.quantity) === was.quantity && Number(r.unitPrice) === was.unitPrice && Number(r.days) === Number(was.days || datesBefore.days) && r.productId === (was.productId || "")) {
      return Number(was.amount) || 0;
    }
    return round2((Number(r.quantity) || 0) * (Number(r.unitPrice) || 0) * (Number(r.days) || 0));
  };
  const itemsTotal = round2(itemRows.reduce((s, r) => s + amountOf(r), 0));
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
  const year = billYearOf(billDateBefore);
  const places = Array.from(new Set(rows.map((r) => r.place.trim()).filter(Boolean)));
  const isGstNow = ["GST", "GST_REGISTERED"].includes(String(chosenCompany ? chosenCompany.gstType : bill.taxType));
  const extraRent = extraDaysRentAfterEdit({
    charge: Number(bill.additionalRentalCharges || 0),
    extraDaysBefore: datesBefore.extraDays,
    extraDaysAfter: dates.extraDays,
    rentPerDayBefore: lines.filter((l) => l.entryType !== "note").reduce((s, l) => s + (Number(l.quantity) || 0) * (Number(l.unitPrice) || 0), 0),
    rentPerDayAfter: itemRows.reduce((s, r) => s + (Number(r.quantity) || 0) * (Number(r.unitPrice) || 0), 0),
  });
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

  /** New line, another item, or this box has other words than when the box was opened */
  const isChanged = (r: Row, field: "sizeSpec" | "deliveryLocation" | "notes", value: string) => {
    const was = before.get(r.id);
    return !was || r.productId !== (was.productId || "") || value.trim() !== String(was[field] || "").trim();
  };

  const save = async (saidYes = false) => {
    if (savingNow.current) return;
    setError(null);
    if (itemRows.length === 0) {
      setError("A bill needs at least one item. To drop every item, cancel the bill instead.");
      return;
    }
    if (!isRealDate(billDate)) {
      setError("Choose the bill date.");
      return;
    }
    if (billDate !== billDateBefore && isRealDate(billDateBefore) && (billDate < year.start || billDate > year.end)) {
      setError(`Bill number ${bill.billNumber} is for the year ${year.label}, so the bill date must be from ${plainDate(year.start)} to ${plainDate(year.end)}.`);
      return;
    }
    const datesTouched = fromDate !== datesBefore.from || toDate !== datesBefore.to;
    if (datesTouched && (!isRealDate(fromDate) || !isRealDate(toDate))) {
      setError("Choose the from date and the to date.");
      return;
    }
    if (datesTouched && toDate < fromDate) {
      setError("The to date cannot be before the from date.");
      return;
    }
    for (const r of itemRows) {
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
    // Pieces that are still out go back to stock: asked once, here
    if (putBack.length > 0 && !saidYes) {
      setAskPutBack(putBack);
      return;
    }
    savingNow.current = true;
    setSaving(true);
    try {
      const res = await fetchWithAuth(`/api/bills/${bill.id}/items`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          fullList: true,
          lines: active.map((r) =>
            r.isNote
              ? { id: r.id, entryType: "note", text: r.text.trim() }
              : {
                  id: r.id,
                  productId: r.productId || undefined,
                  // Only what was typed here: a box that was not touched stays as saved
                  ...(isChanged(r, "sizeSpec", r.sizeSpec) ? { sizeSpec: r.sizeSpec.trim() } : {}),
                  ...(isChanged(r, "deliveryLocation", r.place) ? { deliveryLocation: r.place.trim() } : {}),
                  ...(isChanged(r, "notes", r.note) ? { notes: r.note.trim() } : {}),
                  quantity: Number(r.quantity),
                  unitPrice: Number(r.unitPrice),
                  days: Number(r.days),
                }
          ),
          dates: {
            ...(billDate !== billDateBefore ? { billDate } : {}),
            ...(datesTouched ? { fromDate, toDate } : {}),
          },
          ...(saidYes ? { putSentBack: true } : {}),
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
      // Goods were sent after this box was opened: the server asks the same question
      if (res.status === 409 && data.code === "SENT_ITEMS" && Array.isArray(data.sentItems)) {
        setAskPutBack(data.sentItems);
        setSaving(false);
        savingNow.current = false;
        return;
      }
      if (!res.ok) throw new Error(data.error || "Could not save the changes. Try again.");
      await onSaved((data.bill as Bill) || null);
    } catch (e: any) {
      setError(e?.message || "Could not save the changes. Try again.");
      setSaving(false);
      savingNow.current = false;
    }
  };

  const fieldCls =
    "w-full h-11 bg-white border border-slate-300 rounded-lg px-3 text-base text-right tabular-nums text-slate-900 focus:outline-none focus:border-blue-600 focus:ring-4 focus:ring-blue-100";
  const textCls =
    "w-full h-11 bg-white border border-slate-300 rounded-lg px-3 text-base text-slate-900 focus:outline-none focus:border-blue-600 focus:ring-4 focus:ring-blue-100";
  const labelCls = "block text-sm font-medium text-slate-700 mb-1";
  // One item: a card on phones and tablets, one row of boxes (plus Placed at and Note) on a wide screen
  const smallLabelCls = "lg:hidden block text-sm text-slate-600 mb-1";
  const lineGrid = "grid gap-2 max-lg:grid-cols-6 lg:grid-cols-[minmax(0,1fr)_9rem_6rem_4.5rem_7.5rem_7.5rem_8rem] lg:items-center";
  const cardCls = "max-lg:rounded-lg max-lg:border max-lg:border-slate-200 max-lg:p-3 lg:py-3";
  const iconCls =
    "h-10 w-10 shrink-0 inline-flex items-center justify-center text-slate-500 hover:text-slate-800 hover:bg-slate-100 rounded-lg disabled:opacity-30 disabled:hover:bg-transparent disabled:hover:text-slate-500";

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center bg-slate-900/40 p-2 sm:p-4 overflow-y-auto overscroll-contain [&>*]:my-auto" role="dialog" aria-modal="true" aria-labelledby="edit-bill-title">
      <div className="w-full min-w-0 max-w-6xl bg-white rounded-xl shadow-xl border border-slate-200">
        <div className="flex items-start justify-between gap-4 px-4 sm:px-6 pt-5 pb-3 border-b border-slate-100">
          <div>
            <h2 id="edit-bill-title" className="text-xl font-semibold text-slate-900">
              Edit bill {bill.billNumber}
            </h2>
            <p className="text-base text-slate-600 mt-1">
              {finished
                ? "This bill is finished. Change anything, then press Save changes. If the customer has to pay more, or get money back, the bill opens again for that."
                : "Change anything on this bill, then press Save changes. The total is worked out again for you."}
            </p>
          </div>
          <button type="button" onClick={onClose} disabled={saving} aria-label="Close" className="p-2 text-slate-500 hover:text-slate-800 rounded-lg">
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="px-4 sm:px-6 py-4">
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
          <div className="mb-5">
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 max-w-3xl">
              <label>
                <span className={labelCls}>Bill date</span>
                <input type="date" value={billDate} min={isRealDate(billDateBefore) ? year.start : undefined} max={isRealDate(billDateBefore) ? year.end : undefined} onChange={(e) => setBillDate(e.target.value)} className={textCls} />
              </label>
              <label>
                <span className={labelCls}>From date</span>
                <input type="date" value={fromDate} onChange={(e) => changeDate("from", e.target.value)} className={textCls} />
              </label>
              <label>
                <span className={labelCls}>To date</span>
                <input type="date" value={toDate} min={fromDate || undefined} onChange={(e) => changeDate("to", e.target.value)} className={textCls} />
              </label>
            </div>
            <p className="mt-1 text-sm text-slate-600">
              {dates.days} day{dates.days === 1 ? "" : "s"}
              {dates.extraDays > 0 ? ` and ${dates.extraDays} extra day${dates.extraDays === 1 ? "" : "s"}` : ""}
              {dates.days !== datesBefore.days ? `. The days of the items changed from ${datesBefore.days} to ${dates.days}.` : ""}
            </p>
          </div>

          <h3 className="text-base font-semibold text-slate-900 mb-1">Items</h3>
          <div aria-hidden="true" className={`max-lg:hidden ${lineGrid} py-2 text-sm font-medium text-slate-600 border-b border-slate-200`}>
            <span>Item</span>
            <span>Size</span>
            <span className="text-right">How many</span>
            <span className="text-right">Days</span>
            <span className="text-right">Rate / day (₹)</span>
            <span className="text-right">Amount</span>
            <span />
          </div>
          <ul className="max-lg:space-y-3 lg:divide-y lg:divide-slate-200">
            {rows.map((r) => {
              const counts = r.isNote ? undefined : sentCounts.get(r.productId);
              const sentText = takenOff.filter((t) => t.under === r.id).map((t) => t.text).join(" ");
              const warning = sentText && (
                <p role="status" className="mt-2 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-base text-amber-900">
                  {sentText}
                </p>
              );
              if (r.removed) {
                return (
                  <li key={r.id} className="max-lg:rounded-lg max-lg:border max-lg:border-slate-200 bg-slate-50 p-3">
                    <div className="flex items-center justify-between gap-3">
                      <span className="min-w-0 break-words text-base text-slate-600 line-through">
                        {r.isNote ? r.text || "Note" : `${before.get(r.id)?.itemName || r.itemName} × ${before.get(r.id)?.quantity ?? r.quantity}`}
                      </span>
                      <button
                        type="button"
                        onClick={() => update(r.id, { removed: false })}
                        className="h-11 px-4 shrink-0 inline-flex items-center gap-2 text-base font-medium text-blue-700 bg-white border border-blue-300 rounded-lg hover:bg-blue-50"
                      >
                        <Undo2 className="w-4 h-4" aria-hidden="true" /> Put back
                      </button>
                    </div>
                    {warning}
                  </li>
                );
              }
              const at = active.indexOf(r);
              const name = r.isNote ? "this note" : r.itemName;
              const buttons = (
                <div className="flex items-center justify-end gap-1">
                  <button type="button" onClick={() => move(r.id, -1)} disabled={at === 0} aria-label={`Move ${name} up`} title="Move up" className={iconCls}>
                    <ArrowUp className="w-5 h-5" />
                  </button>
                  <button type="button" onClick={() => move(r.id, 1)} disabled={at === active.length - 1} aria-label={`Move ${name} down`} title="Move down" className={iconCls}>
                    <ArrowDown className="w-5 h-5" />
                  </button>
                  <button type="button" onClick={() => removeRow(r)} aria-label={`Delete ${name}`} title="Delete" className={`${iconCls} hover:text-rose-600 hover:bg-rose-50`}>
                    <Trash2 className="w-5 h-5" />
                  </button>
                </div>
              );
              if (r.isNote) {
                return (
                  <li key={r.id} className={cardCls}>
                    <div className="flex items-end gap-2">
                      <label className="flex-1 min-w-0">
                        <span className={labelCls}>Note line</span>
                        <input id={`edit-note-${r.id}`} value={r.text} onChange={(e) => update(r.id, { text: e.target.value })} maxLength={1000} placeholder="For example Come by 6 am" className={textCls} />
                      </label>
                      {buttons}
                    </div>
                  </li>
                );
              }
              return (
                <li
                  key={r.id}
                  className={cardCls}
                  onKeyDown={(e) => {
                    if (e.key !== "Enter" || e.defaultPrevented || !(e.target instanceof HTMLInputElement)) return;
                    e.preventDefault();
                    setOpenAddList(Date.now());
                  }}
                >
                  <div className={lineGrid}>
                    <div className="max-lg:order-2 max-lg:col-span-6 min-w-0">
                      <SearchableSelect
                        ariaLabel={`Item: ${r.itemName}. Press to change it`}
                        value={r.productId}
                        onChange={(v) => v && swapItem(r.id, v)}
                        onCreate={(typed) => {
                          setItemNotice(null);
                          setAddNewFor(r.id);
                          setAddNewName(typed);
                        }}
                        placeholder={r.itemName || "Choose item"}
                        searchPlaceholder="Type item name or size"
                        emptyText="No item with that name"
                        options={swapOptionsFor(r)}
                      />
                    </div>
                    <label className="max-lg:order-3 max-lg:col-span-3 min-w-0">
                      <span className={smallLabelCls}>Size</span>
                      <input value={r.sizeSpec} onChange={(e) => update(r.id, { sizeSpec: e.target.value })} maxLength={100} placeholder="Size" aria-label={`Size of ${r.itemName}`} className={textCls} />
                    </label>
                    <label className="max-lg:order-3 max-lg:col-span-3 min-w-0">
                      <span className={smallLabelCls}>How many</span>
                      <NumberInput id={`edit-qty-${r.id}`} value={r.quantity} min={1} onChange={(e) => update(r.id, { quantity: e.target.value })} className={fieldCls} aria-label={`How many ${r.itemName}`} />
                    </label>
                    <label className="max-lg:order-3 max-lg:col-span-2 min-w-0">
                      <span className={smallLabelCls}>Days</span>
                      <NumberInput value={r.days} min={1} max={365} onChange={(e) => update(r.id, { days: e.target.value, followsBillDays: Number(e.target.value) === dates.days })} className={fieldCls} aria-label={`Days for ${r.itemName}`} />
                    </label>
                    <label className="max-lg:order-3 max-lg:col-span-4 min-w-0">
                      <span className={smallLabelCls}>Rate / day (₹)</span>
                      <NumberInput value={r.unitPrice} step="0.01" min={0} onChange={(e) => update(r.id, { unitPrice: e.target.value })} className={fieldCls} aria-label={`Rate for ${r.itemName}`} />
                    </label>
                    <div className="max-lg:order-1 max-lg:col-span-3 lg:text-right text-base font-medium tabular-nums text-slate-900 break-words min-w-0">{formatINR(amountOf(r))}</div>
                    <div className="max-lg:order-1 max-lg:col-span-3">{buttons}</div>
                  </div>
                  <div className="mt-2 grid grid-cols-1 sm:grid-cols-2 gap-2">
                    <label className="flex items-center gap-2 min-w-0">
                      <span className="w-16 shrink-0 text-sm text-slate-600">Placed at</span>
                      <input list="edit-bill-places" value={r.place} onChange={(e) => update(r.id, { place: e.target.value })} maxLength={200} placeholder="e.g. Stage, Entrance" aria-label={`Placed at, for ${r.itemName}`} className={textCls} />
                    </label>
                    <label className="flex items-center gap-2 min-w-0">
                      <span className="w-16 sm:w-auto sm:pl-2 shrink-0 text-sm text-slate-600">Note</span>
                      <input value={r.note} onChange={(e) => update(r.id, { note: e.target.value })} maxLength={500} placeholder="e.g. White colour, with bow" aria-label={`Note for ${r.itemName}`} className={textCls} />
                    </label>
                  </div>
                  {(!r.saved || (counts?.sent || 0) > 0) && !sentText && (
                    <p className="mt-1 text-sm text-slate-600">{[!r.saved ? "New" : "", counts?.sent ? `${counts.sent} sent` : ""].filter(Boolean).join(" · ")}</p>
                  )}
                  {warning}
                  {lastItemId === r.id && (
                    <p role="alert" className="mt-2 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-base text-rose-800">
                      This is the only item. A bill needs at least one item. To drop the whole bill, cancel the bill instead.
                    </p>
                  )}
                </li>
              );
            })}
          </ul>
          <datalist id="edit-bill-places">
            {places.map((p) => (
              <option key={p} value={p} />
            ))}
          </datalist>

          <div className="mt-3 flex flex-col sm:flex-row sm:items-start gap-2">
            <span className="text-base font-medium text-slate-800 inline-flex items-center gap-1.5 shrink-0 sm:h-11">
              <Plus className="w-4 h-4" /> Add item
            </span>
            <div className="flex-1 min-w-0 max-w-xl">
              <SearchableSelect
                ariaLabel="Add item"
                openSignal={openAddList}
                value={picking}
                onChange={(v) => (v ? addItem(v) : setPicking(""))}
                onCreate={(typed) => {
                  setItemNotice(null);
                  setAddNewFor(null);
                  setAddNewName(typed);
                }}
                placeholder="Choose item to add"
                searchPlaceholder="Type item name or size"
                emptyText="No item with that name"
                options={options}
              />
              <p className="mt-1 text-sm text-slate-600">Item not in the list? Type its name and choose &ldquo;Add new item&rdquo;.</p>
            </div>
            <button
              type="button"
              onClick={addNoteLine}
              className="h-11 px-4 inline-flex items-center justify-center gap-2 text-base font-medium text-blue-700 border border-blue-200 rounded-lg hover:bg-blue-50"
            >
              <Plus className="w-4 h-4" aria-hidden="true" /> Add note line
            </button>
          </div>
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
                <label className="flex-1 min-w-0">
                  <span className={labelCls}>Other charge name</span>
                  <input
                    value={c.label}
                    onChange={(e) => setOthers((prev) => prev.map((x) => (x.key === c.key ? { ...x, label: e.target.value } : x)))}
                    placeholder="For example Generator rent"
                    maxLength={80}
                    className={textCls}
                  />
                </label>
                <label className="w-24 sm:w-40 shrink-0">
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
          <div role="alert" className="mx-4 sm:mx-6 mb-3 rounded-lg border border-rose-200 bg-rose-50 px-4 py-3 text-base text-rose-800">
            {error}
          </div>
        )}

        <div className="px-4 sm:px-6 py-4 border-t border-slate-100 bg-slate-50 rounded-b-xl space-y-3">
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
            {!askPutBack && (
              <div className="flex gap-2">
                <button type="button" onClick={onClose} disabled={saving} className="h-11 px-5 text-base font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50">
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={() => save()}
                  disabled={saving}
                  className="h-11 px-6 max-sm:flex-1 inline-flex items-center justify-center gap-2 text-base font-semibold text-white bg-blue-700 rounded-lg hover:bg-blue-800 disabled:opacity-60"
                >
                  {saving && <Loader2 className="w-4 h-4 animate-spin" />}
                  Save changes
                </button>
              </div>
            )}
          </div>
          {askPutBack && (
            <div role="alert" className="rounded-lg border border-amber-300 bg-amber-50 p-4">
              <p className="text-base font-semibold text-amber-900">
                These go back to stock: {askPutBack.map((t) => `${t.toStock} ${t.name}`).join(", ")}.
              </p>
              <p className="mt-1 text-base text-amber-900">Say yes only if they are in the godown, not with the customer.</p>
              <div className="mt-3 flex flex-col sm:flex-row gap-2">
                <button
                  type="button"
                  onClick={() => save(true)}
                  disabled={saving}
                  className="min-h-11 px-6 py-2 inline-flex items-center justify-center gap-2 text-base font-semibold text-white bg-blue-700 rounded-lg hover:bg-blue-800 disabled:opacity-60"
                >
                  {saving && <Loader2 className="w-4 h-4 animate-spin" />}
                  Yes, put them back in stock
                </button>
                <button type="button" onClick={() => setAskPutBack(null)} disabled={saving} className="min-h-11 px-5 py-2 text-base font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50">
                  No, go back
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
      {addNewName !== null && (
        <AddItemDialog
          initialName={addNewName}
          onClose={() => setAddNewName(null)}
          onAdded={(product, alreadyExisted) => {
            setProducts((prev) => (prev.some((x) => x.id === product.id) ? prev : [...prev, product]));
            setAddNewName(null);
            if (addNewFor) swapItem(addNewFor, product.id, product);
            else addItem(product.id, product);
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
