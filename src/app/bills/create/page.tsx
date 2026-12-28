"use client";

import { useLatest } from "@/lib/utils/useLatest";
import { phoneDigits } from "@/lib/utils/phone";
import React, { useEffect, useMemo, useState, useRef } from "react";
import NumberInput from "@/components/ui/NumberInput";
import AddItemDialog from "@/components/ui/AddItemDialog";
import ChargesEditor, { chargeMissingAmount } from "@/components/ui/ChargesEditor";
import { cleanExtraCharges, extraChargesTotal, type ExtraCharge } from "@/lib/extraCharges";
import { enterMovesToNextField } from "@/lib/utils/formKeys";
import SearchableSelect from "@/components/ui/SearchableSelect";
import GstPlaceChoice, { OTHER_STATE_PENDING } from "@/components/documents/GstPlaceChoice";
import CustomerNameInput from "@/components/ui/CustomerNameInput";
import { useRouter } from "next/navigation";
import { Plus, Trash2, ArrowUp, ArrowDown, ChevronRight, Loader2, StickyNote, X, MapPin, CopyPlus } from "lucide-react";
import { Company, Product, Customer } from "@/lib/types";
import {
  calculateRentalDays,
  getRentalDateError,
  calculateDocumentFinancials,
  isGstRegistered,
  formatINR,
  isInterStateSupply,
} from "@/lib/calculations/financial";
import { generateUuid } from "@/lib/utils/uuid";
import { UnfinishedCopy, useTypedCopy } from "@/components/ui/UnfinishedCopy";
import { loadList } from "@/lib/utils/loadList";

// Today's date in India (the server and browser clocks may be in UTC).
const todayInIndia = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date());

const fieldCls =
  "w-full h-11 bg-white border border-slate-300 rounded-lg px-3 text-base text-slate-900 focus:outline-none focus:border-blue-600 focus:ring-4 focus:ring-blue-100";
const labelCls = "block text-base text-slate-800 mb-1.5";
const optional = <span className="text-sm text-slate-500">(if any)</span>;

export interface FormLine {
  id: string;
  entryType: "product" | "note";
  position: number;
  text?: string;
  productId?: string;
  itemName?: string;
  sizeSpec?: string;
  quantity?: number;
  days?: number;
  unitPrice?: number;
  amount?: number;
  deliveryLocation?: string;
  notes?: string;
}

export default function CreateBillPage() {
  const router = useRouter();

  const [companies, setCompanies] = useState<Company[]>([]);
  const [products, setProducts] = useState<Product[]>([]);
  // "Add new item" from the item list: which line it is for and the name typed so far
  const [addItemFor, setAddItemFor] = useState<{ lineId: string; name: string } | null>(null);
  // Shown when "Add new item" found the item already saved (it is picked, and nothing is added to stock)
  const [itemNotice, setItemNotice] = useState<string | null>(null);
  const [customers, setCustomers] = useState<Customer[]>([]);

  const [selectedCompanyId, setSelectedCompanyId] = useState("");
  const [selectedCustomerId, setSelectedCustomerId] = useState("");
  const [customerName, setCustomerName] = useState("");
  const [customerPhone, setCustomerPhone] = useState("");
  const [customerAddress, setCustomerAddress] = useState("");
  const [customerGstin, setCustomerGstin] = useState("");
  // Shipped to, only when the goods go to another name or address than the customer
  const [shipElsewhere, setShipElsewhere] = useState(false);
  const [shipToName, setShipToName] = useState("");
  const [shipToAddress, setShipToAddress] = useState("");

  // Place of supply = where the goods are delivered (hall / venue / address); printed on the bill.
  const [placeOfSupply, setPlaceOfSupply] = useState("");
  // State of the place of supply decides CGST+SGST (same state) or IGST (other state). Empty = company's state.
  const [supplyState, setSupplyState] = useState("");
  const [eventName, setEventName] = useState("");
  const [deliveryDate, setDeliveryDate] = useState(todayInIndia);
  // Delivery date follows the From date until staff pick a delivery date themselves
  const [deliveryDateTouched, setDeliveryDateTouched] = useState(false);
  const [deliveryTime, setDeliveryTime] = useState("");
  // Special rates agreed with the picked customer (productId -> rate)
  const [customerRates, setCustomerRates] = useState<Record<string, number>>({});
  const [billDate, setBillDate] = useState(todayInIndia);
  const [rentalStartDate, setRentalStartDate] = useState(todayInIndia);
  const [rentalEndDate, setRentalEndDate] = useState(todayInIndia);
  const [rentalDays, setRentalDays] = useState(1);

  // Single unified ordered sequence of products and document notes
  const [lines, setLines] = useState<FormLine[]>([
    {
      id: generateUuid(),
      entryType: "product",
      position: 1,
      productId: "",
      itemName: "",
      sizeSpec: "",
      quantity: 1,
      days: 1,
      unitPrice: 0,
      amount: 0,
    },
  ]);

  const [transportCharges, setTransportCharges] = useState(0);
  const [loadingCharges, setLoadingCharges] = useState(0);
  const [laborCharges, setLaborCharges] = useState(0);
  const [discountAmount, setDiscountAmount] = useState(0);
  // Charges staff name themselves, e.g. "Generator rent"
  const [extraCharges, setExtraCharges] = useState<ExtraCharge[]>([]);
  const otherCharges = extraChargesTotal(cleanExtraCharges(extraCharges));

  // Single advance payment amount
  const [advancePaid, setAdvancePaid] = useState(0);

  const keepLineDays = useRef(false);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  useEffect(() => {
    // These keep trying while the internet is weak
    const stop = [
      loadList<Company>("/api/companies", (data) => {
        // A switched-off company cannot make new bills, so it is not offered
        const active = data.filter((c) => c.isActive !== false);
        setCompanies(active);
        if (active.length > 0) setSelectedCompanyId((prev) => prev || active[0].id);
      }),
      loadList<Product>("/api/products", setProducts),
      loadList<Customer>("/api/customers", setCustomers),
    ];
    return () => stop.forEach((s) => s());
  }, []);

  useEffect(() => {
    const days = Math.max(1, calculateRentalDays(rentalStartDate, rentalEndDate)); // a same-day rental is billed as 1 day
    setRentalDays(days);
    if (keepLineDays.current) {
      keepLineDays.current = false;
      return;
    }
    setLines((prev) =>
      prev.map((l) =>
        l.entryType === "product"
          ? {
              ...l,
              days,
              amount: Math.round((l.quantity || 1) * days * (l.unitPrice || 0) * 100) / 100,
            }
          : l
      )
    );
  }, [rentalStartDate, rentalEndDate]);

  const productOptions = useMemo(
    () =>
      products.map((p) => ({
        value: p.id,
        label: `${p.name}${p.sizeSpec ? ` (${p.sizeSpec})` : ""} - ₹${p.defaultRentalRate}/${p.unit}`,
        searchText: p.sizeSpec || "",
        hint: `${Number(p.availableQuantity || 0)} in stock`,
      })),
    [products]
  );

  const selectedCompany = companies.find((c) => c.id === selectedCompanyId) || companies[0];

  const effectiveSupplyState = supplyState || selectedCompany?.state || "";
  const interState = isInterStateSupply(selectedCompany?.state, effectiveSupplyState);

  // Re-price product lines with the customer's special rates (or the product's normal rate when none).
  const applyRates = (rates: Record<string, number>) => {
    setLines((prev) =>
      prev.map((l) => {
        if (l.entryType !== "product" || !l.productId) return l;
        const prod = products.find((p) => p.id === l.productId);
        // A rate typed by hand stays: only a rate the app filled in by itself follows the customer
        const filledIn = customerRates[l.productId] ?? prod?.defaultRentalRate ?? 0;
        if (prod && Number(l.unitPrice || 0) !== Number(filledIn)) return l;
        const unitPrice = rates[l.productId] ?? prod?.defaultRentalRate ?? l.unitPrice ?? 0;
        return {
          ...l,
          unitPrice,
          amount: Math.round((l.quantity || 1) * (l.days || rentalDays || 1) * unitPrice * 100) / 100,
        };
      })
    );
  };

  // Typing a customer name: keep the saved-customer link only while the name still matches it.
  const handleCustomerNameChange = (name: string) => {
    setCustomerName(name);
    if (selectedCustomerId) {
      const linked = customers.find((c) => c.id === selectedCustomerId);
      if (!linked || linked.name !== name) {
        setSelectedCustomerId("");
        if (Object.keys(customerRates).length > 0) {
          setCustomerRates({});
          applyRates({});
        }
      }
    }
  };

  // One customer chosen and then another: the first one's special rates must not land on the second one's bill
  const askRates = useLatest();
  const handleCustomerPick = (cust: Customer) => {
    const isLatest = askRates();
    setSelectedCustomerId(cust.id);
    setCustomerName(cust.name);
    setCustomerPhone(cust.mobile || "");
    setCustomerAddress(cust.billingAddress || "");
    setCustomerGstin(cust.gstin || "");
    if (cust.state) setSupplyState(cust.state);
    fetch(`/api/customer-rates?customerId=${encodeURIComponent(cust.id)}`, { credentials: "include" })
      .then((res) => (res.ok ? res.json() : []))
      .then((data) => {
        if (!isLatest()) return;
        const rates: Record<string, number> = {};
        if (Array.isArray(data)) for (const r of data) rates[r.productId] = Number(r.rate) || 0;
        setCustomerRates(rates);
        applyRates(rates);
      })
      .catch(() => {
        if (isLatest()) setCustomerRates({});
      });
  };

  const handleAddItem = () => {
    const id = generateUuid();
    setLines((prev) => [
      ...prev,
      {
        id,
        entryType: "product",
        position: prev.length + 1,
        productId: "",
        itemName: "",
        sizeSpec: "",
        quantity: 1,
        days: rentalDays,
        unitPrice: 0,
        amount: 0,
      },
    ]);
    return id;
  };

  // Enter in a box of an item line goes to the next item line (a new one is added after the last), and opens its item list
  const [openPickerFor, setOpenPickerFor] = useState<{ id: string; n: number } | null>(null);
  const goToNextLine = (lineId: string) => {
    const at = lines.findIndex((l) => l.id === lineId);
    const next = lines.slice(at + 1).find((l) => l.entryType === "product");
    setOpenPickerFor({ id: next ? next.id : handleAddItem(), n: Date.now() });
  };
  const enterGoesToNextLine = (lineId: string) => (e: React.KeyboardEvent<HTMLTableRowElement>) => {
    if (e.key !== "Enter" || e.defaultPrevented || e.nativeEvent.isComposing) return;
    if (!(e.target instanceof HTMLInputElement)) return;
    e.preventDefault();
    goToNextLine(lineId);
  };

  const handleAddNote = () => {
    setLines((prev) => [
      ...prev,
      {
        id: generateUuid(),
        entryType: "note",
        position: prev.length + 1,
        text: "",
        itemName: "",
        quantity: 0,
        days: 0,
        unitPrice: 0,
        amount: 0,
      },
    ]);
  };

  const handleRemoveLine = (lineId: string) => {
    if (lines.length <= 1) return;
    setLines((prev) => {
      const filtered = prev.filter((l) => l.id !== lineId);
      return filtered.map((l, idx) => ({ ...l, position: idx + 1 }));
    });
  };

  const handleMoveLine = (idx: number, direction: "up" | "down") => {
    setLines((prev) => {
      const next = [...prev];
      const targetIdx = direction === "up" ? idx - 1 : idx + 1;
      if (targetIdx < 0 || targetIdx >= next.length) return prev;
      const temp = next[idx];
      next[idx] = next[targetIdx];
      next[targetIdx] = temp;
      return next.map((l, i) => ({ ...l, position: i + 1 }));
    });
  };

  const handleNoteTextChange = (lineId: string, text: string) => {
    setLines((prev) =>
      prev.map((l) => (l.id === lineId ? { ...l, text, itemName: text } : l))
    );
  };

  const handleProductSelect = (lineId: string, prodId: string, newProduct?: Product) => {
    const prod = newProduct || products.find((p) => p.id === prodId);
    setLines((prev) =>
      prev.map((it) => {
        if (it.id !== lineId) return it;
        const unitPrice = customerRates[prodId] ?? prod?.defaultRentalRate ?? 0;
        const q = it.quantity || 1;
        const d = it.days || rentalDays || 1;
        const amount = Math.round(q * d * unitPrice * 100) / 100;
        return {
          ...it,
          productId: prodId,
          itemName: prod?.name || "",
          sizeSpec: prod?.sizeSpec || "",
          unitPrice,
          amount,
        };
      })
    );
  };

  const handleItemChange = (lineId: string, field: keyof FormLine, value: any) => {
    setLines((prev) =>
      prev.map((it) => {
        if (it.id !== lineId) return it;
        const updated = { ...it, [field]: value };
        if (field === "quantity" || field === "days" || field === "unitPrice") {
          const q = Math.max(0, Number(field === "quantity" ? value : it.quantity) || 0);
          const d = Math.max(1, Number(field === "days" ? value : it.days) || 1);
          const p = Math.max(0, Number(field === "unitPrice" ? value : it.unitPrice) || 0);
          updated.amount = Math.round(q * d * p * 100) / 100;
        }
        return updated;
      })
    );
  };

  const itemsSubtotal = lines
    .filter((l) => l.entryType === "product")
    .reduce((sum, it) => sum + (it.amount || 0), 0);

  const financials = calculateDocumentFinancials({
    taxType: selectedCompany?.gstType || "NON_GST",
    branchSubtotals: [itemsSubtotal],
    transportCharges,
    loadingCharges,
    laborCharges,
    otherCharges,
    discountAmount,
    advancePaid,
    isInterState: interState,
  });
  // The advance paid now can never be more than the bill total
  const advanceTooBig = Math.round(advancePaid * 100) > Math.round(financials.grandTotal * 100);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);

    const noAmount = chargeMissingAmount(extraCharges);
    if (noAmount) {
      setFormError(`Type the amount for "${noAmount.label.trim()}", or remove that charge.`);
      return;
    }

    if (!selectedCompanyId) {
      setFormError(
        companies.length === 0
          ? "No company is switched on. Ask the owner to switch one on in Companies."
          : "Choose which company the bill is from."
      );
      return;
    }

    if (advanceTooBig) {
      setFormError(`The advance cannot be more than the bill total ${formatINR(financials.grandTotal)}.`);
      return;
    }

    if (isGstRegistered(selectedCompany?.gstType) && supplyState === OTHER_STATE_PENDING) {
      setFormError("You chose Other state (IGST). Choose the customer's state under GST.");
      return;
    }

    if (!customerName.trim()) {
      setFormError("Type the customer name.");
      return;
    }
    // The phone can be left empty, but a typed phone must be a real 10-digit number
    if (customerPhone.trim() && phoneDigits(customerPhone).length !== 10) {
      setFormError("Type a 10-digit phone number, or leave the phone empty.");
      return;
    }

    const dateError = getRentalDateError(rentalStartDate, rentalEndDate);
    if (dateError) {
      setFormError("The \"To date\" cannot be before the \"From date\".");
      return;
    }

    const noQuantity = lines.find((l) => l.entryType === "product" && l.productId && !(Number(l.quantity) > 0));
    if (noQuantity) {
      setFormError(`Type how many of ${noQuantity.itemName || "this item"}, or remove that line.`);
      return;
    }

    // Free items are allowed, but never by mistake
    const free = lines.filter((l) => l.entryType === "product" && l.productId && !(Number(l.unitPrice) > 0));
    if (free.length > 0 && !window.confirm(`No rate typed for ${free.map((l) => l.itemName).join(", ")}.\n\nSave ${free.length === 1 ? "it" : "them"} as free (₹0)?`)) {
      setFormError(`Type the rate for ${free[0].itemName}.`);
      return;
    }

    const validLines = lines.map((l, idx) => ({ ...l, position: idx + 1 }));
    const validItems = validLines
      .filter(
        (l) =>
          (l.entryType === "product" && l.productId && (l.quantity || 0) > 0) ||
          (l.entryType === "note" && (l.text || "").trim().length > 0)
      )
      .map((l) => ({
        id: (l.id && l.id.length === 36 && !l.id.startsWith("it-") && !l.id.startsWith("note-")) ? l.id : generateUuid(),
        entryType: l.entryType,
        position: l.position,
        productId: l.entryType === "product" ? l.productId : undefined,
        itemName: l.entryType === "note" ? (l.text || "").trim() : l.itemName,
        text: l.entryType === "note" ? (l.text || "").trim() : undefined,
        sizeSpec: l.sizeSpec || "",
        quantity: l.entryType === "note" ? 0 : Number(l.quantity) || 1,
        days: l.entryType === "note" ? 0 : Number(l.days) || 1,
        unitPrice: l.entryType === "note" ? 0 : Number(l.unitPrice) || 0,
        amount: l.entryType === "note" ? 0 : Number(l.amount) || 0,
        deliveryLocation: l.deliveryLocation?.trim() || placeOfSupply.trim() || null,
        notes: l.notes?.trim() || null,
      }));

    if (!validItems.some((it) => it.entryType === "product")) {
      setFormError("Add at least one item and its quantity.");
      return;
    }

    const validNotes = validLines
      .filter((l) => l.entryType === "note" && (l.text || "").trim())
      .map((l) => (l.text || "").trim());

    setSaving(true);
    try {
      const payload = {
        companyId: selectedCompanyId,
        customerId: selectedCustomerId || undefined,
        customerName: customerName.trim(),
        customerPhone: customerPhone.trim(),
        customerAddress: customerAddress.trim(),
        customerGstin: isGstRegistered(selectedCompany?.gstType) ? customerGstin.trim() || null : null,
        shipToName: shipElsewhere ? shipToName.trim() : "",
        shipToAddress: shipElsewhere ? shipToAddress.trim() : "",
        deliveryLocation: placeOfSupply.trim() || null,
        eventName: eventName.trim() || null,
        deliveryDate: deliveryDate || rentalStartDate || null,
        deliveryTime: deliveryTime || null,
        billDate,
        rentalStartDate,
        rentalEndDate,
        rentalDays,
        placeOfSupply: placeOfSupply.trim() || null,
        supplyState: effectiveSupplyState || null,
        items: validItems,
        documentLines: validItems,
        notesList: validNotes,
        notes: validNotes.join("\n"),
        transportCharges: Number(transportCharges) || 0,
        loadingCharges: Number(loadingCharges) || 0,
        laborCharges: Number(laborCharges) || 0,
        otherCharges,
        extraCharges: cleanExtraCharges(extraCharges),
        discountAmount: Number(discountAmount) || 0,
        advancePaid: Number(advancePaid) || 0,
      };

      copy.sending(true);
      const res = await fetch("/api/bills", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });

      const data = await res.json();
      if (res.status < 500) copy.sending(false);
      if (res.ok && data?.id) {
        copy.done();
        router.push(`/bills/${data.id}`);
      } else {
        const errorMsg = data.error || "Could not save the bill entry. Please try again.";
        setFormError(errorMsg);
        console.error("Bill creation failed:", data);
      }
    } catch (e: any) {
      setFormError(e.message || "Could not save. Check the internet connection and try again.");
    } finally {
      setSaving(false);
    }
  };

  // A copy of what is typed stays on this device until the bill is saved (refresh, Back, a closed browser)
  const typed = { selectedCompanyId, selectedCustomerId, customerName, customerPhone, customerAddress, customerGstin, placeOfSupply, supplyState, eventName, deliveryDate, deliveryDateTouched, deliveryTime, rentalStartDate, lines, transportCharges, loadingCharges, laborCharges, discountAmount, extraCharges, shipElsewhere, shipToName, shipToAddress, billDate, rentalEndDate, advancePaid };
  const pickedItems = lines.filter((l) => l.entryType === "product" && l.productId).length;
  const copy = useTypedCopy({
    name: "bill",
    data: typed,
    about: `${customerName.trim() || "No customer name yet"}, ${pickedItems} ${pickedItems === 1 ? "item" : "items"}`,
    worthKeeping: customerName.trim().length > 0 || pickedItems > 0,
  });
  const continueCopy = () => {
    const d = copy.take();
    if (!d) return;
    // Changing the dates sets the days on every line; the kept lines already have their days
    keepLineDays.current = d.rentalStartDate !== rentalStartDate || d.rentalEndDate !== rentalEndDate;
    setSelectedCompanyId(d.selectedCompanyId);
    setSelectedCustomerId(d.selectedCustomerId);
    setCustomerName(d.customerName);
    setCustomerPhone(d.customerPhone);
    setCustomerAddress(d.customerAddress);
    setCustomerGstin(d.customerGstin);
    setPlaceOfSupply(d.placeOfSupply);
    setSupplyState(d.supplyState);
    setEventName(d.eventName);
    setDeliveryDate(d.deliveryDate);
    setDeliveryDateTouched(d.deliveryDateTouched);
    setDeliveryTime(d.deliveryTime);
    setRentalStartDate(d.rentalStartDate);
    setTransportCharges(d.transportCharges);
    setLoadingCharges(d.loadingCharges);
    setLaborCharges(d.laborCharges);
    setDiscountAmount(d.discountAmount);
    setExtraCharges(d.extraCharges);
    setShipElsewhere(d.shipElsewhere);
    setShipToName(d.shipToName);
    setShipToAddress(d.shipToAddress);
    setBillDate(d.billDate);
    setRentalEndDate(d.rentalEndDate);
    setAdvancePaid(d.advancePaid);
    setLines(d.lines);
    // The customer's own rates, for items added from now on
    if (d.selectedCustomerId) {
      const isLatest = askRates();
      fetch(`/api/customer-rates?customerId=${encodeURIComponent(d.selectedCustomerId)}`, { credentials: "include" })
        .then((res) => (res.ok ? res.json() : []))
        .then((rows: Array<{ productId: string; rate: number }>) => isLatest() && Array.isArray(rows) && setCustomerRates(Object.fromEntries(rows.map((r) => [r.productId, Number(r.rate) || 0]))))
        .catch(() => undefined);
    }
  };

  const isGst = isGstRegistered(selectedCompany?.gstType);
  const productCount = lines.filter((l) => l.entryType === "product").length;
  const extrasFilled =
    !!customerAddress || !!customerGstin || !!eventName || billDate !== rentalStartDate || shipElsewhere;
  // Each item box has where it is placed and its own note. Places typed on this page are offered again (same spelling,
  // so the printed bill groups them under one heading).
  const showLineExtras = true;
  const placesTyped = Array.from(
    new Map(
      lines
        .map((l) => (l.entryType === "product" ? String(l.deliveryLocation || "").trim() : ""))
        .filter(Boolean)
        .map((v) => [v.toLowerCase(), v] as [string, string])
    ).values()
  );
  // The same item in one more place: a copy of the line right under it, with its own number and place
  const addSamePlaceLine = (lineId: string) => {
    const id = generateUuid();
    setLines((prev) => {
      const at = prev.findIndex((l) => l.id === lineId);
      if (at < 0) return prev;
      const src = prev[at];
      const copy: FormLine = {
        ...src,
        id,
        quantity: 1,
        amount: Math.round(1 * Math.max(1, Number(src.days) || 1) * Math.max(0, Number(src.unitPrice) || 0) * 100) / 100,
        deliveryLocation: "",
        notes: "",
      };
      return [...prev.slice(0, at + 1), copy, ...prev.slice(at + 1)].map((l, i) => ({ ...l, position: i + 1 }));
    });
    setTimeout(() => {
      const box = document.getElementById(`place-${id}`) as HTMLInputElement | null;
      box?.focus();
    }, 0);
  };

  return (
    <div className="max-w-[1200px] mx-auto pb-36">
      <div className="mb-6">
        <h1 className="text-2xl font-semibold text-slate-900">New bill entry</h1>
        <p className="text-sm text-slate-600 mt-1">Fill in the customer, dates and items. Then press &ldquo;Save bill entry&rdquo; at the bottom.</p>
      </div>

      <UnfinishedCopy word="bill" listHref="/bills" found={copy.found} onContinue={continueCopy} onThrowAway={copy.forget} />

      <form onSubmit={handleSubmit} onKeyDown={enterMovesToNextField} className="space-y-5">
        {/* Customer */}
        <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-lg font-semibold text-slate-900">Customer</h2>
            {companies.length > 1 && (
              <label className="flex flex-col sm:flex-row sm:items-center gap-1 sm:gap-2 w-full sm:w-auto min-w-0 text-sm text-slate-600">
                <span className="shrink-0">Bill from</span>
                <select
                  value={selectedCompanyId}
                  onChange={(e) => setSelectedCompanyId(e.target.value)}
                  className="h-11 sm:h-10 w-full sm:w-auto min-w-0 max-w-full bg-white border border-slate-300 rounded-lg px-3 text-base text-slate-900 focus:outline-none focus:border-blue-600"
                  required
                >
                  {companies.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.displayName || c.name} {isGstRegistered(c.gstType) ? "(GST)" : "(no GST)"}
                    </option>
                  ))}
                </select>
              </label>
            )}
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div>
              <label className={labelCls}>Customer name</label>
              <CustomerNameInput
                customers={customers}
                value={customerName}
                onChange={handleCustomerNameChange}
                onPick={handleCustomerPick}
                pickedCustomerId={selectedCustomerId}
                placeholder="Start typing the name"
                required
              />
              {Object.keys(customerRates).length > 0 && (
                <p className="mt-1 text-sm text-blue-800">This customer&rsquo;s own rates are used for {Object.keys(customerRates).length} item(s).</p>
              )}
            </div>
            <div>
              <label className={labelCls} htmlFor="bill-phone">Phone (optional)</label>
              <input
                id="bill-phone"
                type="tel"
                inputMode="numeric"
                value={customerPhone}
                onChange={(e) => setCustomerPhone(e.target.value)}
                placeholder="10-digit mobile"
                className={`${fieldCls} tabular-nums`}
              />
            </div>
            <div>
              <label className={labelCls} htmlFor="bill-place">Place (hall / venue)</label>
              <input
                id="bill-place"
                type="text"
                value={placeOfSupply}
                onChange={(e) => setPlaceOfSupply(e.target.value)}
                placeholder="e.g. VIT Auditorium, Vellore"
                className={fieldCls}
              />
            </div>
          </div>
        </section>

        {/* Dates */}
        <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-lg font-semibold text-slate-900">Dates</h2>
            <span className="text-base text-slate-700">
              Rent for <span className="font-semibold tabular-nums text-slate-900">{rentalDays}</span> {rentalDays === 1 ? "day" : "days"}
            </span>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <div>
              <label className={labelCls} htmlFor="bill-from">From date</label>
              <input id="bill-from" type="date" value={rentalStartDate} onChange={(e) => { setRentalStartDate(e.target.value); if (!deliveryDateTouched && e.target.value) setDeliveryDate(e.target.value); }} className={fieldCls} required />
            </div>
            <div>
              <label className={labelCls} htmlFor="bill-to">To date</label>
              <input id="bill-to" type="date" value={rentalEndDate} onChange={(e) => setRentalEndDate(e.target.value)} className={fieldCls} required />
            </div>
            <div>
              <label className={labelCls} htmlFor="bill-deliv">Delivery date</label>
              <input id="bill-deliv" type="date" value={deliveryDate} onChange={(e) => { setDeliveryDate(e.target.value); setDeliveryDateTouched(true); }} className={fieldCls} />
            </div>
            <div>
              <label className={labelCls} htmlFor="bill-time">Delivery time {optional}</label>
              <input id="bill-time" type="time" value={deliveryTime} onChange={(e) => setDeliveryTime(e.target.value)} className={fieldCls} />
            </div>
          </div>
        </section>

        {/* Items */}
        <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-lg font-semibold text-slate-900">
              Items <span className="text-base font-normal text-slate-500 tabular-nums">({productCount})</span>
            </h2>
            <p className="text-sm text-slate-600">Same item in more than one place? Use &ldquo;Same item, another place&rdquo; under it.</p>
          </div>

          <div className="overflow-x-auto -mx-5 px-5">
            {/* Below 1280 px each line is a card: item on its own row, then labelled boxes */}
            <table className="w-full text-left text-base max-xl:block xl:table-fixed">
              <thead className="text-sm text-slate-600 border-b border-slate-200 max-xl:hidden">
                <tr className="[&_th]:font-medium [&_th]:pb-2">
                  <th className="w-8 text-center">#</th>
                  <th className="px-2">Item</th>
                  <th className="px-2 w-28">Size</th>
                  <th className="px-2 w-24 text-center">Qty</th>
                  <th className="px-2 w-20 text-center">Days</th>
                  <th className="px-2 w-28 text-right">Rate (₹)</th>
                  <th className="px-2 w-36 text-right">Amount</th>
                  <th className="w-28"><span className="sr-only">Move or remove</span></th>
                </tr>
              </thead>
              <tbody className="max-xl:block">
                {lines.map((line, idx) => {
                  const moveButtons = (
                    <div className="flex items-center justify-end gap-0.5">
                      <button type="button" disabled={idx === 0} onClick={() => handleMoveLine(idx, "up")} className="p-2 max-xl:p-3 rounded-md text-slate-400 hover:text-slate-700 hover:bg-slate-100 disabled:opacity-20" title="Move up" aria-label="Move up">
                        <ArrowUp className="w-4 h-4" />
                      </button>
                      <button type="button" disabled={idx === lines.length - 1} onClick={() => handleMoveLine(idx, "down")} className="p-2 max-xl:p-3 rounded-md text-slate-400 hover:text-slate-700 hover:bg-slate-100 disabled:opacity-20" title="Move down" aria-label="Move down">
                        <ArrowDown className="w-4 h-4" />
                      </button>
                      {lines.length > 1 && (
                        <button type="button" onClick={() => handleRemoveLine(line.id)} className="p-2 max-xl:p-3 rounded-md text-slate-500 hover:text-rose-700 hover:bg-rose-50" title="Remove" aria-label="Remove line">
                          <Trash2 className="w-[18px] h-[18px]" />
                        </button>
                      )}
                    </div>
                  );

                  if (line.entryType === "note") {
                    return (
                      <tr key={line.id} className="bg-amber-50/50 border-t border-slate-200 xl:border-slate-100 max-xl:grid max-xl:grid-cols-6 max-xl:gap-2 max-xl:p-2">
                        <td className="xl:py-2 text-center text-sm text-slate-500 tabular-nums max-xl:col-span-2 max-xl:self-center max-xl:text-left">{idx + 1}<span className="xl:hidden">. Note</span></td>
                        <td colSpan={6} className="xl:p-2 max-xl:order-last max-xl:col-span-full">
                          <div className="flex items-center gap-2">
                            <StickyNote className="w-4 h-4 text-amber-700 shrink-0" />
                            <input
                              type="text"
                              value={line.text || ""}
                              onChange={(e) => handleNoteTextChange(line.id, e.target.value)}
                              placeholder="Note printed on the bill, e.g. Deliver before 8 am"
                              className={`${fieldCls} border-amber-300`}
                            />
                          </div>
                        </td>
                        <td className="xl:py-2 max-xl:col-span-4">{moveButtons}</td>
                      </tr>
                    );
                  }

                  return (
                    <React.Fragment key={line.id}>
                    <tr onKeyDown={enterGoesToNextLine(line.id)} className="border-t border-slate-200 xl:border-slate-100 max-xl:grid max-xl:grid-cols-6 sm:max-xl:grid-cols-10 max-xl:gap-2 max-xl:pt-3">
                      <td className="xl:py-2 text-center text-sm text-slate-500 tabular-nums max-xl:order-1 max-xl:col-span-2 max-xl:self-center max-xl:text-left max-xl:font-medium max-xl:text-slate-700"><span className="xl:hidden">Item </span>{idx + 1}</td>
                      <td className="xl:p-2 max-xl:order-3 max-xl:col-span-full">
                        <SearchableSelect
                          ariaLabel="Item"
                          value={line.productId}
                          openSignal={openPickerFor?.id === line.id ? openPickerFor.n : 0}
                          onChosen={() => {
                            const q = document.getElementById(`qty-${line.id}`) as HTMLInputElement | null;
                            q?.focus();
                            q?.select();
                          }}
                          onChange={(v) => handleProductSelect(line.id, v)}
                          onCreate={(typed) => setAddItemFor({ lineId: line.id, name: typed })}
                          placeholder="Choose item"
                          searchPlaceholder="Type item name or size"
                          emptyText="No item with that name"
                          options={productOptions}
                        />
                      </td>
                      <td className="xl:p-2 max-xl:order-4 max-xl:col-span-2">
                        <span aria-hidden="true" className="xl:hidden block text-sm text-slate-600 mb-1">Size</span>
                        <input type="text" value={line.sizeSpec} onChange={(e) => handleItemChange(line.id, "sizeSpec", e.target.value)} className={fieldCls} aria-label="Size" />
                      </td>
                      <td className="xl:p-2 max-xl:order-4 max-xl:col-span-2">
                        <span aria-hidden="true" className="xl:hidden block text-sm text-slate-600 mb-1">Qty</span>
                        <NumberInput id={`qty-${line.id}`} min="1" value={line.quantity || ""} onChange={(e) => handleItemChange(line.id, "quantity", e.target.value)} className={`${fieldCls} text-center tabular-nums font-medium`} aria-label="Quantity" required={!!line.productId} />
                      </td>
                      <td className="xl:p-2 max-xl:order-4 max-xl:col-span-2">
                        <span aria-hidden="true" className="xl:hidden block text-sm text-slate-600 mb-1">Days</span>
                        <NumberInput min="1" value={line.days || ""} onChange={(e) => handleItemChange(line.id, "days", e.target.value)} className={`${fieldCls} text-center tabular-nums`} aria-label="Days" required={!!line.productId} />
                      </td>
                      <td className="xl:p-2 max-xl:order-4 max-xl:col-span-3 sm:max-xl:col-span-2">
                        <span aria-hidden="true" className="xl:hidden block text-sm text-slate-600 mb-1">Rate (₹)</span>
                        <NumberInput min="0" step="0.01" value={line.unitPrice || ""} onChange={(e) => handleItemChange(line.id, "unitPrice", e.target.value)} className={`${fieldCls} text-right tabular-nums`} aria-label="Rate" placeholder={line.productId ? "0" : undefined} />
                      </td>
                      <td className="xl:p-2 text-right tabular-nums text-slate-900 max-xl:order-4 max-xl:col-span-3 sm:max-xl:col-span-2">
                        <span className="xl:hidden block text-sm text-slate-600 mb-1">Amount</span>
                        <span className="max-xl:flex max-xl:h-11 max-xl:items-center max-xl:justify-end max-xl:font-medium">{formatINR(line.amount || 0)}</span>
                      </td>
                      <td className="xl:py-2 max-xl:order-2 max-xl:col-span-4 sm:max-xl:col-span-8">{moveButtons}</td>
                    </tr>
                    {showLineExtras && (
                      <tr onKeyDown={enterGoesToNextLine(line.id)} className="max-xl:block">
                        <td aria-hidden="true" className="max-xl:hidden" />
                        <td colSpan={6} className="xl:px-2 xl:pb-3 max-xl:block max-xl:pt-2 max-xl:pb-4">
                          <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                            <label className="flex items-center gap-2">
                              <MapPin className="w-4 h-4 text-slate-500 shrink-0" aria-hidden="true" />
                              <span className="text-sm text-slate-600 shrink-0 w-16">Placed at</span>
                              <input
                                id={`place-${line.id}`}
                                type="text"
                                list="bill-places"
                                value={line.deliveryLocation || ""}
                                onChange={(e) => handleItemChange(line.id, "deliveryLocation", e.target.value)}
                                placeholder="e.g. Stage, Entrance, Side hall"
                                className={fieldCls}
                              />
                            </label>
                            <label className="flex items-center gap-2">
                              <StickyNote className="w-4 h-4 text-slate-500 shrink-0" aria-hidden="true" />
                              <span className="text-sm text-slate-600 shrink-0 w-16">Note</span>
                              <input
                                type="text"
                                value={line.notes || ""}
                                onChange={(e) => handleItemChange(line.id, "notes", e.target.value)}
                                placeholder="e.g. White colour, with bow"
                                className={fieldCls}
                              />
                            </label>
                          </div>
                          {line.productId && (
                            <button
                              type="button"
                              onClick={() => addSamePlaceLine(line.id)}
                              className="mt-2 inline-flex items-center gap-1.5 h-10 px-3 rounded-lg border border-slate-300 bg-white text-sm text-slate-700 hover:bg-slate-50"
                            >
                              <CopyPlus className="w-4 h-4 text-slate-500" aria-hidden="true" />
                              Same item, another place
                            </button>
                          )}
                        </td>
                        <td aria-hidden="true" className="max-xl:hidden" />
                      </tr>
                    )}
                    </React.Fragment>
                  );
                })}
              </tbody>
            </table>
            <datalist id="bill-places">
              {placesTyped.map((p) => (
                <option key={p} value={p} />
              ))}
            </datalist>
          </div>

          <div className="flex flex-wrap gap-3 pt-1">
            <button type="button" onClick={handleAddItem} className="inline-flex items-center gap-2 h-11 px-5 rounded-lg border-2 border-blue-700 text-blue-800 bg-white hover:bg-blue-50 text-base font-medium transition-colors">
              <Plus className="w-5 h-5" /> Add another item
            </button>
            <span className="self-center text-sm text-slate-500">Tip: press Enter in a line to go to the next item.</span>
            <button type="button" onClick={handleAddNote} className="inline-flex items-center gap-2 h-11 px-4 rounded-lg border border-slate-300 text-slate-700 bg-white hover:bg-slate-50 text-base transition-colors">
              <StickyNote className="w-4 h-4" /> Add a note line
            </button>
          </div>
          {itemNotice && (
            <div className="flex items-start gap-2 p-3 rounded-lg bg-amber-50 border border-amber-300 text-amber-900 text-base" role="status">
              <span className="flex-1">{itemNotice}</span>
              <button type="button" onClick={() => setItemNotice(null)} aria-label="Close message" className="p-1 text-amber-800 hover:text-amber-950">
                <X className="w-4 h-4" />
              </button>
            </div>
          )}
        </section>

        {/* Money */}
        <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-6">
          <ChargesEditor
            idPrefix="bill"
            transport={{ value: transportCharges, onChange: setTransportCharges }}
            loading={{ value: loadingCharges, onChange: setLoadingCharges }}
            labour={{ value: laborCharges, onChange: setLaborCharges }}
            discount={{ value: discountAmount, onChange: setDiscountAmount }}
            extra={extraCharges}
            onExtraChange={setExtraCharges}
          />
          <div className="grid grid-cols-1 md:grid-cols-2 gap-6 pt-5 border-t border-slate-100">
            <div className="space-y-2">
              <h2 className="text-lg font-semibold text-slate-900">Advance</h2>
              <label className={labelCls} htmlFor="bill-adv">Advance paid now (₹) {optional}</label>
              <NumberInput
                id="bill-adv"
                min="0"
                step="0.01"
                max={financials.grandTotal}
                value={advancePaid || ""}
                placeholder="0"
                onChange={(e) => setAdvancePaid(Math.max(0, Number(e.target.value) || 0))}
                className={`w-full h-14 bg-white border rounded-lg px-4 text-2xl tabular-nums text-slate-900 focus:outline-none focus:ring-4 ${
                  advanceTooBig ? "border-rose-500 focus:border-rose-600 focus:ring-rose-100" : "border-slate-300 focus:border-blue-600 focus:ring-blue-100"
                }`}
                aria-invalid={advanceTooBig || undefined}
                aria-describedby={advanceTooBig ? "bill-adv-warning" : undefined}
              />
              {advanceTooBig && (
                <p id="bill-adv-warning" className="text-base text-rose-700" role="alert">
                  The advance cannot be more than the bill total {formatINR(financials.grandTotal)}.
                </p>
              )}
            </div>

            <div className="space-y-4 md:border-l md:border-slate-100 md:pl-6">
            {isGst && (
              <GstPlaceChoice
                idPrefix="bill"
                companyState={selectedCompany?.state}
                value={effectiveSupplyState}
                onChange={setSupplyState}
              />
            )}
            <dl className="space-y-2 text-base text-slate-700">
              <div className="flex justify-between">
                <dt>Items</dt>
                <dd className="tabular-nums">{formatINR(itemsSubtotal)}</dd>
              </div>
              {(
                [
                  ["Transport", transportCharges],
                  ["Loading", loadingCharges],
                  ["Labour", laborCharges],
                ] as const
              )
                .filter(([, amount]) => amount > 0)
                .map(([label, amount]) => (
                  <div key={label} className="flex justify-between">
                    <dt>{label}</dt>
                    <dd className="tabular-nums">{formatINR(amount)}</dd>
                  </div>
                ))}
              {cleanExtraCharges(extraCharges).map((c) => (
                <div key={c.id} className="flex justify-between gap-3">
                  <dt className="truncate">{c.label}</dt>
                  <dd className="tabular-nums">{formatINR(c.amount)}</dd>
                </div>
              ))}
              {discountAmount > 0 && (
                <div className="flex justify-between">
                  <dt>Discount</dt>
                  <dd className="tabular-nums">−{formatINR(discountAmount)}</dd>
                </div>
              )}
              {isGst && (
                <div className="flex justify-between text-slate-600">
                  <dt>{interState ? `IGST ${financials.igstRate}%` : `GST ${financials.cgstRate + financials.sgstRate}% (CGST + SGST)`}</dt>
                  <dd className="tabular-nums">{formatINR(interState ? financials.igstAmount : financials.cgstAmount + financials.sgstAmount)}</dd>
                </div>
              )}
              <div className="flex justify-between pt-2 border-t border-slate-200 text-lg text-slate-900">
                <dt className="font-medium">Total</dt>
                <dd className="tabular-nums font-semibold">{formatINR(financials.grandTotal)}</dd>
              </div>
              {advancePaid > 0 && (
                <div className="flex justify-between">
                  <dt>Advance paid</dt>
                  <dd className="tabular-nums">−{formatINR(advancePaid)}</dd>
                </div>
              )}
              <div className="flex justify-between pt-2 border-t border-slate-200 text-lg">
                <dt className="font-medium text-slate-900">Balance to pay</dt>
                <dd className={`tabular-nums font-semibold ${financials.balanceDue > 0 ? "text-rose-700" : "text-emerald-700"}`}>{formatINR(financials.balanceDue)}</dd>
              </div>
            </dl>
            </div>
          </div>
        </section>

        {/* Less used fields */}
        <details className="group bg-white border border-slate-200 rounded-xl" open={extrasFilled || undefined}>
          <summary className="cursor-pointer list-none flex items-center justify-between gap-3 px-5 py-4">
            <span>
              <span className="block text-lg font-semibold text-slate-900">More details</span>
              <span className="block text-sm text-slate-500">Function name, address, GST no., bill date, shipped to</span>
            </span>
            <ChevronRight className="w-5 h-5 text-slate-400 transition-transform group-open:rotate-90" />
          </summary>
          <div className="px-5 pb-5 pt-1 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4 border-t border-slate-100">
            <div className="pt-4">
              <label className={labelCls} htmlFor="bill-event">Function name {optional}</label>
              <input id="bill-event" type="text" value={eventName} onChange={(e) => setEventName(e.target.value)} placeholder="e.g. Wedding, Convocation" className={fieldCls} />
            </div>
            <div className="sm:pt-4">
              <label className={labelCls} htmlFor="bill-addr">Customer address {optional}</label>
              <input id="bill-addr" type="text" value={customerAddress} onChange={(e) => setCustomerAddress(e.target.value)} className={fieldCls} />
            </div>
            <div className="lg:pt-4">
              <label className={labelCls} htmlFor="bill-date">Bill date</label>
              <input id="bill-date" type="date" value={billDate} onChange={(e) => setBillDate(e.target.value)} className={fieldCls} required />
            </div>
            {isGst && (
              <div>
                <label className={labelCls} htmlFor="bill-gstin">Customer GST no. {optional}</label>
                <input id="bill-gstin" type="text" value={customerGstin} onChange={(e) => setCustomerGstin(e.target.value)} className={`${fieldCls} font-mono uppercase`} />
              </div>
            )}
            <div className="sm:col-span-2 lg:col-span-3 pt-2 border-t border-slate-100">
              <label className="inline-flex items-center gap-2 text-base text-slate-800 cursor-pointer">
                <input type="checkbox" className="w-5 h-5 accent-blue-700" checked={shipElsewhere} onChange={(e) => setShipElsewhere(e.target.checked)} />
                Shipped to a different name or address
              </label>
            </div>
            {shipElsewhere && (
              <>
                <div>
                  <label className={labelCls} htmlFor="bill-ship-name">Shipped to name</label>
                  <input id="bill-ship-name" type="text" value={shipToName} onChange={(e) => setShipToName(e.target.value)} placeholder="e.g. VIT University" className={fieldCls} />
                </div>
                <div className="sm:col-span-1 lg:col-span-2">
                  <label className={labelCls} htmlFor="bill-ship-addr">Shipped to address</label>
                  <input id="bill-ship-addr" type="text" value={shipToAddress} onChange={(e) => setShipToAddress(e.target.value)} className={fieldCls} />
                </div>
              </>
            )}
          </div>
        </details>

        {/* Save bar: always visible at the bottom of the screen */}
        <div className="fixed bottom-0 right-0 left-[var(--menu-width,0px)] z-30 material-bar bottom-bar border-t border-[var(--hairline)]">
          <div className="max-w-[1200px] mx-auto px-4 sm:px-6 py-2.5 sm:py-3 flex flex-wrap items-center gap-2 sm:gap-3">
            {formError ? (
              <div className="flex-1 basis-full sm:basis-64 flex items-center gap-2 p-2.5 rounded-lg bg-rose-50 border border-rose-200 text-rose-800 text-base" role="alert">
                <span className="flex-1">{formError}</span>
                <button type="button" onClick={() => setFormError(null)} aria-label="Close message" className="p-1 text-rose-700 hover:text-rose-900">
                  <X className="w-4 h-4" />
                </button>
              </div>
            ) : (
              <div className="flex-1 basis-full sm:basis-48 text-base text-slate-700">
                Total <span className="font-semibold text-slate-900 tabular-nums">{formatINR(financials.grandTotal)}</span>
                <span className="mx-2 text-slate-300">|</span>
                To pay <span className={`font-semibold tabular-nums ${financials.balanceDue > 0 ? "text-rose-700" : "text-emerald-700"}`}>{formatINR(financials.balanceDue)}</span>
              </div>
            )}
            <button type="button" onClick={() => (window.history.length > 1 ? router.back() : router.push("/bills"))} className="h-12 px-5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 text-base">
              Cancel
            </button>
            <button type="submit" disabled={saving} className="flex-1 sm:flex-none inline-flex items-center justify-center gap-2 h-12 px-4 sm:px-8 rounded-lg bg-blue-700 hover:bg-blue-800 text-white text-lg font-medium disabled:opacity-60 transition-colors">
              {saving && <Loader2 className="w-5 h-5 animate-spin" />}
              {saving ? "Saving…" : "Save bill entry"}
            </button>
          </div>
        </div>
      </form>

      {addItemFor && (
        <AddItemDialog
          initialName={addItemFor.name}
          onClose={() => setAddItemFor(null)}
          onAdded={(product, alreadyExisted) => {
            setProducts((prev) => (prev.some((x) => x.id === product.id) ? prev : [...prev, product]));
            handleProductSelect(addItemFor.lineId, product.id, product);
            setAddItemFor(null);
            // An item with this name was already saved: it is picked, and the number typed is not added to its stock
            setItemNotice(
              alreadyExisted
                ? `This item already exists, so it was picked. Its rate is ${formatINR(customerRates[product.id] ?? product.defaultRentalRate ?? 0)}. The number you typed was not added to stock — use Stock count or Stock entry.`
                : null
            );
          }}
        />
      )}
    </div>
  );
}
