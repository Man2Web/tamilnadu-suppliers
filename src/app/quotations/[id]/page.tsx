"use client";

import { say } from "@/components/ui/Notice";
import React, { useEffect, useMemo, useState, useRef, use } from "react";
import NumberInput from "@/components/ui/NumberInput";
import { cleanExtraCharges, extraChargesTotal, otherChargeLines, type ExtraCharge } from "@/lib/extraCharges";
import SearchableSelect from "@/components/ui/SearchableSelect";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  FileText,
  Building2,
  Calendar,
  User,
  MapPin,
  Clock,
  Plus,
  Trash2,
  Download,
  Share2,
  ArrowRight,
  ArrowLeft,
  CheckCircle2,
  AlertCircle,
  Loader2,
  History,
  Layers,
  Edit3,
  Check,
  X,
  CreditCard,
  DollarSign,
  Receipt,
  Eye,
  ArrowUp,
  ArrowDown,
} from "lucide-react";
import { Quotation, Product, Company, Customer, QuotationItem } from "@/lib/types";
import {
  calculateDocumentFinancials,
  isGstRegistered,
  formatINR,
  numberToIndianWords,
  isInterStateSupply,
  INDIAN_STATES,
} from "@/lib/calculations/financial";
import { useAuth } from "@/lib/auth/AuthContext";
import { DocumentActivityHistory } from "@/components/history/DocumentActivityHistory";
import { isWaitingForOk, orderStatusLabel } from "@/lib/statusLabels";
import { longestLineDays, quoteEndDate } from "@/lib/calculations/quoteDates";
// No phone: the WhatsApp link opens without a number and WhatsApp asks whom to send to
import WhatsAppSendDialog from "@/components/WhatsAppSendDialog";
import { formatDate } from "@/components/makebill/shared";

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

/** The dates a quotation was last saved with. */
function savedDatesOf(q: Quotation | null) {
  return { start: q?.rentalStartDate || "", end: q?.rentalEndDate || "", days: Number(q?.rentalDays) || 0 };
}

/** To date: the saved one while the Date and the Days are unchanged (older quotations had their own), else Date + Days - 1. */
function endDateFrom(saved: ReturnType<typeof savedDatesOf>, start: string, days: number): string {
  return saved.end && start === saved.start && days === saved.days ? saved.end : quoteEndDate(start, days);
}

export default function QuotationDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const router = useRouter();
  const resolvedParams = use(params);
  const quotationId = resolvedParams.id;
  const { isSuperAdmin } = useAuth();

  const [quotation, setQuotation] = useState<Quotation | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Reference lists for dropdowns
  const [products, setProducts] = useState<Product[]>([]);
  const productOptions = useMemo(
    () =>
      products.map((p) => ({
        value: p.id,
        label: `${p.name}${p.sizeSpec ? ` (${p.sizeSpec})` : ""} — ₹${p.defaultRentalRate}/${p.unit}`,
        searchText: p.sizeSpec || "",
      })),
    [products]
  );

  // Editable Form State
  const [quotationDate, setQuotationDate] = useState("");
  const [validUntil, setValidUntil] = useState("");
  // The Date: first day of the rental. There is no To date to type: the Days are on each item line.
  const [rentalStartDate, setRentalStartDate] = useState("");
  const [deliveryLocation, setDeliveryLocation] = useState("");
  const [eventName, setEventName] = useState("");
  const [placeOfSupply, setPlaceOfSupply] = useState("");
  // Empty = not recorded (quotations saved before Supply State existed keep their original CGST/SGST or IGST split)
  const [supplyState, setSupplyState] = useState("");
  const [deliveryDate, setDeliveryDate] = useState("");
  const [deliveryTime, setDeliveryTime] = useState("");

  const [customerName, setCustomerName] = useState("");
  const [customerPhone, setCustomerPhone] = useState("");
  const [customerAddress, setCustomerAddress] = useState("");
  const [customerGstin, setCustomerGstin] = useState("");

  // Single unified ordered sequence of products and document notes
  const [lines, setLines] = useState<FormLine[]>([]);

  const [transportCharges, setTransportCharges] = useState(0);
  const [loadingCharges, setLoadingCharges] = useState(0);
  const [laborCharges, setLaborCharges] = useState(0);
  // Charges staff name themselves (e.g. "Generator rent"); their total is the order's other charges
  const [extraCharges, setExtraCharges] = useState<ExtraCharge[]>([]);
  const otherCharges = extraChargesTotal(cleanExtraCharges(extraCharges));
  const [discountAmount, setDiscountAmount] = useState(0);
  const [advanceRequired, setAdvanceRequired] = useState(0);
  const [securityDepositRequired, setSecurityDepositRequired] = useState(0);
  // Special rates agreed with this quotation's customer (productId -> rate)
  const [customerRates, setCustomerRates] = useState<Record<string, number>>({});

  // Autosave State
  const [autoSaveStatus, setAutoSaveStatus] = useState<"idle" | "saving" | "saved" | "error">("idle");
  const [autoSaveError, setAutoSaveError] = useState<string | null>(null);
  const saveTimeoutRef = useRef<NodeJS.Timeout | null>(null);
  const saveVersionRef = useRef<number>(0);

  // State ref for latest values during autosave debouncing
  const stateRef = useRef({
    quotationDate,
    validUntil,
    rentalStartDate,
    deliveryLocation,
    eventName,
    placeOfSupply,
    supplyState,
    deliveryDate,
    deliveryTime,
    customerName,
    customerPhone,
    customerAddress,
    customerGstin,
    lines,
    transportCharges,
    loadingCharges,
    laborCharges,
    extraCharges,
    discountAmount,
    advanceRequired,
    securityDepositRequired,
  });

  useEffect(() => {
    stateRef.current = {
      quotationDate,
      validUntil,
      rentalStartDate,
      deliveryLocation,
      eventName,
      placeOfSupply,
      supplyState,
      deliveryDate,
      deliveryTime,
      customerName,
      customerPhone,
      customerAddress,
      customerGstin,
      lines,
      transportCharges,
      loadingCharges,
      laborCharges,
      extraCharges,
      discountAmount,
      advanceRequired,
      securityDepositRequired,
    };
  });

  // Modal States
  const [showConvertModal, setShowConvertModal] = useState(false);
  const [advancePaidInput, setAdvancePaidInput] = useState<number>(0);
  const [paymentModeInput, setPaymentModeInput] = useState<string>("CASH");
  const [converting, setConverting] = useState(false);

  const [showHistoryModal, setShowHistoryModal] = useState(false);
  const [historyRefreshKey, setHistoryRefreshKey] = useState(0);
  const [showWhatsApp, setShowWhatsApp] = useState(false);

  // Authoritative Converted Status
  const isConverted = quotation
    ? quotation.status === "CONVERTED" || Boolean(quotation.convertedBillId)
    : false;
  const isCancelled = quotation ? quotation.status === "CANCELLED" : false;
  // Quotation and bill are kept apart: once the bill is made, the quotation is locked.
  const canEdit = !isCancelled && !isConverted;
  const isAccepted = quotation?.status === "ACCEPTED" && !isConverted;
  const waitingForOk = quotation ? isWaitingForOk(quotation.status) && !isConverted : false;
  const isRejected = quotation?.status === "REJECTED";
  const [statusSaving, setStatusSaving] = useState(false);

  // Fetch Quotation Data
  const fetchQuotation = async () => {
    try {
      setLoading(true);
      setError(null);
      const res = await fetch(`/api/quotations/${quotationId}`);
      if (!res.ok) {
        const err = await res.json();
        throw new Error(err.error || "Failed to load quotation");
      }
      const data: Quotation = await res.json();
      setQuotation(data);

      // Populate Form State
      setQuotationDate(data.quotationDate || "");
      setValidUntil(data.validUntil || data.expectedReturnDate || data.rentalEndDate || "");
      setRentalStartDate(data.rentalStartDate || "");
      // "Delivery location" is now called Place of Supply: one field, saved to both columns.
      setDeliveryLocation(data.deliveryLocation || data.placeOfSupply || "");
      setEventName(data.eventName || "");
      setPlaceOfSupply(data.placeOfSupply || "");
      setSupplyState(data.supplyState || "");
      setDeliveryDate(data.deliveryDate || "");
      setDeliveryTime(data.deliveryTime || "");

      setCustomerName(data.customerName || "");
      setCustomerPhone(data.customerPhone || "");
      setCustomerAddress(data.customerAddress || "");
      setCustomerGstin(data.customerGstin || "");

      // Populate Ordered Lines (Products + Document Notes)
      let initialLines: FormLine[] = [];
      if (data.documentLines && data.documentLines.length > 0) {
        initialLines = data.documentLines.map((l, idx) => ({
          id: l.id || `line-${idx}-${Date.now()}`,
          entryType: l.entryType || (l.productId ? "product" : "note"),
          position: l.position || idx + 1,
          text: l.text || (l.entryType === "note" ? l.itemName : ""),
          productId: l.productId || "",
          itemName: l.itemName || (l.entryType === "note" ? (l.text || "Note") : ""),
          sizeSpec: l.sizeSpec || "",
          quantity: l.quantity ?? (l.entryType === "note" ? 0 : 1),
          days: l.days ?? (l.entryType === "note" ? 0 : data.rentalDays || 1),
          unitPrice: l.unitPrice ?? 0,
          amount: l.amount ?? 0,
          deliveryLocation: l.deliveryLocation || data.deliveryLocation || "",
          notes: l.notes || "",
        }));
      } else {
        const rawItems = (data.items && data.items.length > 0)
          ? data.items
          : (data.branches || []).flatMap((b) => b.items || []);

        if (rawItems.some((it) => it.entryType === "note")) {
          initialLines = rawItems.map((it, idx) => ({
            id: it.id || `line-${idx}-${Date.now()}`,
            entryType: it.entryType || (it.productId ? "product" : "note"),
            position: it.position || it.itemOrder || idx + 1,
            text: it.text || (it.entryType === "note" ? it.itemName : ""),
            productId: it.productId || "",
            itemName: it.itemName || "",
            sizeSpec: it.sizeSpec || "",
            quantity: it.quantity ?? 1,
            days: it.days ?? data.rentalDays ?? 1,
            unitPrice: it.unitPrice ?? 0,
            amount: it.amount ?? 0,
            deliveryLocation: it.deliveryLocation || data.deliveryLocation || "",
            notes: it.notes || "",
          }));
        } else {
          // Backward compatibility: load products then notes
          const prodLines: FormLine[] = rawItems.map((it, idx) => ({
            id: it.id || `it-${idx}-${Date.now()}`,
            entryType: "product",
            position: idx + 1,
            productId: it.productId || "",
            itemName: it.itemName || "",
            sizeSpec: it.sizeSpec || "",
            quantity: it.quantity ?? 1,
            days: it.days ?? data.rentalDays ?? 1,
            unitPrice: it.unitPrice ?? 0,
            amount: it.amount ?? 0,
            deliveryLocation: it.deliveryLocation || data.deliveryLocation || "",
            notes: it.notes || "",
          }));

          const rawNotes = (data.notesList && data.notesList.length > 0)
            ? data.notesList
            : data.notes
            ? data.notes.split("\n").filter(Boolean)
            : [];

          const noteLines: FormLine[] = rawNotes.map((text, idx) => ({
            id: `note-${idx}-${Date.now()}`,
            entryType: "note",
            position: prodLines.length + idx + 1,
            text,
            itemName: text,
            quantity: 0,
            days: 0,
            unitPrice: 0,
            amount: 0,
          }));

          initialLines = [...prodLines, ...noteLines];
        }
      }

      initialLines.sort((a, b) => a.position - b.position);
      setLines(initialLines);

      setTransportCharges(data.transportCharges || 0);
      setLoadingCharges(data.loadingCharges || 0);
      setLaborCharges(data.laborCharges || 0);
      // Older orders have only one unnamed amount: it shows as an "Other charges" line that can be renamed
      setExtraCharges(otherChargeLines(data).map((c, i) => ({ id: `charge-${i + 1}`, label: c.label, amount: c.amount })));
      setDiscountAmount(data.discountAmount || 0);
      setAdvanceRequired(data.advanceRequired || 0);
      setSecurityDepositRequired(data.securityDepositRequired || 0);
    } catch (e: any) {
      setError(e.message);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchQuotation();
    fetch("/api/products")
      .then((res) => res.json())
      .then((data) => {
        if (Array.isArray(data)) setProducts(data);
      });
  }, [quotationId]);

  // The customer's own rates (same as on the New quotation and New bill entry pages): used when an item is picked
  const quoteCustomerId = quotation?.customerId || "";
  useEffect(() => {
    if (!quoteCustomerId) return;
    let ignore = false;
    fetch(`/api/customer-rates?customerId=${encodeURIComponent(quoteCustomerId)}`, { credentials: "include" })
      .then((res) => (res.ok ? res.json() : []))
      .then((data) => {
        if (ignore) return;
        const rates: Record<string, number> = {};
        if (Array.isArray(data)) for (const r of data) rates[r.productId] = Number(r.rate) || 0;
        setCustomerRates(rates);
      })
      .catch(() => !ignore && setCustomerRates({}));
    return () => {
      ignore = true;
    };
  }, [quoteCustomerId]);

  // Opened from the Quotations list or Deliveries due with ?make=1: open the Make bill entry box once
  const makeBoxOpenedRef = useRef(false);
  useEffect(() => {
    if (makeBoxOpenedRef.current || !quotation) return;
    const params = new URLSearchParams(window.location.search);
    if (params.get("make") !== "1") return;
    makeBoxOpenedRef.current = true;
    // Take ?make=1 off the address, so a refresh does not open the box again
    window.history.replaceState(null, "", window.location.pathname);
    if (quotation.status === "ACCEPTED" && !quotation.convertedBillId) {
      // Runs once, after the quotation has loaded (the address is only readable in the browser)
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setShowConvertModal(true);
    }
  }, [quotation]);

  // The rental runs for the longest Days on the item lines and ends on Date + longest Days - 1.
  // A quotation saved with its own To date (made before there was only a Date) keeps it until the Date or the
  // Days are changed. The last saved dates are kept in a ref, because the auto-save runs from a timer.
  const savedDatesRef = useRef(savedDatesOf(null));
  useEffect(() => {
    if (quotation) savedDatesRef.current = savedDatesOf(quotation);
  }, [quotation]);
  const lineDays = longestLineDays(lines) || 1;
  // A locked quotation (bill made, or cancelled) shows the dates it was saved with
  const rentalDays = canEdit ? lineDays : Math.max(1, Number(quotation?.rentalDays) || lineDays);
  const rentalEndDate = canEdit
    ? endDateFrom(savedDatesOf(quotation), rentalStartDate, rentalDays)
    : quotation?.rentalEndDate || quoteEndDate(rentalStartDate, rentalDays);

  const handleStartDateChange = (val: string) => {
    setRentalStartDate(val);
    triggerAutoSave();
  };

  // Live item subtotal and recalculation ignoring note lines
  const itemsSubtotal = lines
    .filter((l) => l.entryType === "product")
    .reduce((sum, it) => sum + (it.amount || 0), 0);

  const companyState: string = (quotation?.companySnapshot as any)?.state || "";
  const interState = supplyState
    ? isInterStateSupply(companyState, supplyState)
    : Number(quotation?.igstAmount || 0) > 0;

  const liveFinancials = calculateDocumentFinancials({
    taxType: quotation?.taxType || "NON_GST",
    branchSubtotals: [itemsSubtotal],
    transportCharges,
    loadingCharges,
    laborCharges,
    otherCharges,
    discountAmount,
    isInterState: interState,
  });
  // The advance paid when the bill is made can never be more than the bill total
  const advanceTooBig = Math.round(advancePaidInput * 100) > Math.round(liveFinancials.grandTotal * 100);

  // Autosave execution - strictly disabled for converted quotations
  const triggerAutoSave = (immediate = false) => {
    if (!quotation || quotation.status === "CANCELLED" || quotation.status === "CONVERTED" || quotation.convertedBillId) return;

    if (saveTimeoutRef.current) clearTimeout(saveTimeoutRef.current);

    if (immediate) {
      performAutoSave();
    } else {
      setAutoSaveStatus("saving");
      saveTimeoutRef.current = setTimeout(() => {
        performAutoSave();
      }, 600);
    }
  };

  const performAutoSave = async () => {
    if (!quotation || quotation.status === "CANCELLED") return;
    const version = ++saveVersionRef.current;
    setAutoSaveStatus("saving");
    setAutoSaveError(null);

    const cur = stateRef.current;
    const validLines = cur.lines.map((l, idx) => ({
      ...l,
      position: idx + 1,
    }));
    const curDays = longestLineDays(cur.lines) || 1;
    const curEndDate = endDateFrom(savedDatesRef.current, cur.rentalStartDate, curDays);

    const validItems = validLines
      .filter(
        (l) =>
          (l.entryType === "product" && l.productId && (l.quantity || 0) > 0) ||
          (l.entryType === "note" && (l.text || "").trim().length > 0)
      )
      .map((l) => ({
        id: l.id,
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
        deliveryLocation: l.deliveryLocation || cur.deliveryLocation || null,
        notes: l.notes || null,
      }));

    const noteTexts = validLines
      .filter((l) => l.entryType === "note" && (l.text || "").trim())
      .map((l) => (l.text || "").trim());

    try {
      const payload = {
        action: "update",
        quotationDate: cur.quotationDate,
        validUntil: cur.validUntil,
        // A Date box cleared while typing keeps the saved dates (an empty date cannot be saved)
        ...(cur.rentalStartDate
          ? { rentalStartDate: cur.rentalStartDate, rentalEndDate: curEndDate, rentalDays: curDays, expectedReturnDate: curEndDate }
          : {}),
        deliveryLocation: cur.deliveryLocation.trim() || null,
        eventName: cur.eventName.trim() || null,
        placeOfSupply: cur.deliveryLocation.trim() || null,
        // Sent only once chosen, so older quotations keep their original tax split until someone picks a state
        supplyState: cur.supplyState || undefined,
        deliveryDate: cur.deliveryDate || null,
        deliveryTime: cur.deliveryTime || null,
        customerName: cur.customerName.trim(),
        customerPhone: cur.customerPhone.trim(),
        customerAddress: cur.customerAddress.trim(),
        customerGstin: cur.customerGstin.trim() || null,
        items: validItems,
        documentLines: validItems,
        notesList: noteTexts,
        notes: noteTexts.join("\n"),
        transportCharges: Number(cur.transportCharges) || 0,
        loadingCharges: Number(cur.loadingCharges) || 0,
        laborCharges: Number(cur.laborCharges) || 0,
        otherCharges: extraChargesTotal(cleanExtraCharges(cur.extraCharges)),
        extraCharges: cleanExtraCharges(cur.extraCharges),
        discountAmount: Number(cur.discountAmount) || 0,
        advanceRequired: Number(cur.advanceRequired) || 0,
        securityDepositRequired: Number(cur.securityDepositRequired) || 0,
      };

      const res = await fetch(`/api/quotations/${quotation.id}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });

      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Failed to save quotation changes");

      if (version === saveVersionRef.current) {
        setAutoSaveStatus("saved");
        setQuotation(data.quotation || data);
        setHistoryRefreshKey((k) => k + 1);
        setTimeout(() => {
          if (version === saveVersionRef.current) {
            setAutoSaveStatus("idle");
          }
        }, 2000);
      }
    } catch (e: any) {
      if (version === saveVersionRef.current) {
        setAutoSaveStatus("error");
        setAutoSaveError(e.message || "Failed to save quotation");
      }
    }
  };

  // Line Sequence Management: Add Item / Product
  const handleAddItem = () => {
    if (!canEdit) return;
    const newProd: FormLine = {
      id: `it-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      entryType: "product",
      position: lines.length + 1,
      productId: "",
      itemName: "",
      sizeSpec: "",
      quantity: 1,
      days: rentalDays,
      unitPrice: 0,
      amount: 0,
      deliveryLocation,
      notes: "",
    };
    setLines((prev) => [...prev, newProd]);
    triggerAutoSave();
  };

  // Line Sequence Management: Add Note
  const handleAddNote = (presetText?: string) => {
    if (!canEdit) return;
    const newNote: FormLine = {
      id: `note-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      entryType: "note",
      position: lines.length + 1,
      text: presetText || "",
      itemName: presetText || "",
      quantity: 0,
      days: 0,
      unitPrice: 0,
      amount: 0,
    };
    setLines((prev) => [...prev, newNote]);
    triggerAutoSave();
  };

  // A note can come before the first product: insert at the top and renumber
  const handleAddNoteAtTop = () => {
    if (!canEdit) return;
    setLines((prev) =>
      [
        {
          id: `note-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
          entryType: "note" as const,
          position: 1,
          text: "",
          itemName: "",
          quantity: 0,
          days: 0,
          unitPrice: 0,
          amount: 0,
        },
        ...prev,
      ].map((l, i) => ({ ...l, position: i + 1 }))
    );
    triggerAutoSave();
  };

  const handleRemoveLine = (lineId: string) => {
    if (!canEdit) return;
    setLines((prev) => {
      const filtered = prev.filter((l) => l.id !== lineId);
      return filtered.map((l, idx) => ({ ...l, position: idx + 1 }));
    });
    triggerAutoSave();
  };

  const handleMoveLine = (idx: number, direction: "up" | "down") => {
    if (!canEdit) return;
    setLines((prev) => {
      const next = [...prev];
      const targetIdx = direction === "up" ? idx - 1 : idx + 1;
      if (targetIdx < 0 || targetIdx >= next.length) return prev;
      const temp = next[idx];
      next[idx] = next[targetIdx];
      next[targetIdx] = temp;
      return next.map((l, i) => ({ ...l, position: i + 1 }));
    });
    triggerAutoSave();
  };

  const handleProductSelect = (lineId: string, prodId: string) => {
    if (!canEdit) return;
    const prod = products.find((p) => p.id === prodId);
    setLines((prev) =>
      prev.map((l) => {
        if (l.id !== lineId) return l;
        const price = customerRates[prodId] ?? prod?.defaultRentalRate ?? 0;
        const q = l.quantity || 1;
        const d = l.days || rentalDays || 1;
        return {
          ...l,
          productId: prodId,
          itemName: prod?.name || "Rental Product",
          sizeSpec: prod?.sizeSpec || "",
          unitPrice: price,
          amount: Math.round(q * d * price * 100) / 100,
        };
      })
    );
    triggerAutoSave();
  };

  const handleProductFieldChange = (lineId: string, field: keyof FormLine, value: any) => {
    if (!canEdit) return;
    setLines((prev) =>
      prev.map((l) => {
        if (l.id !== lineId) return l;
        const updated = { ...l, [field]: value };
        if (field === "quantity" || field === "days" || field === "unitPrice") {
          const q = Math.max(0, Number(field === "quantity" ? value : l.quantity) || 0);
          const d = Math.max(1, Number(field === "days" ? value : l.days) || 1);
          const p = Math.max(0, Number(field === "unitPrice" ? value : l.unitPrice) || 0);
          updated.amount = Math.round(q * d * p * 100) / 100;
        }
        return updated;
      })
    );
    triggerAutoSave();
  };

  const handleNoteTextChange = (lineId: string, text: string) => {
    if (!canEdit) return;
    setLines((prev) =>
      prev.map((l) => (l.id === lineId ? { ...l, text, itemName: text } : l))
    );
    triggerAutoSave();
  };

  // Save any typed change now instead of waiting for the auto-save timer.
  const flushPendingSave = async () => {
    if (saveTimeoutRef.current) {
      clearTimeout(saveTimeoutRef.current);
      saveTimeoutRef.current = null;
      await performAutoSave();
    }
  };

  // Customer OK'd / said no / back to waiting / sent
  const changeStatus = async (status: "ACCEPTED" | "REJECTED" | "ISSUED" | "SENT", quiet = false) => {
    if (!quotation) return;
    if (!quiet) setStatusSaving(true);
    try {
      await flushPendingSave();
      const res = await fetch(`/api/quotations/${quotation.id}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Could not change the status.");
      if (data.quotation) setQuotation(data.quotation);
      setHistoryRefreshKey((k) => k + 1);
    } catch (e) {
      if (!quiet) say(e instanceof Error ? e.message : "Could not change the status.", "problem");
    } finally {
      if (!quiet) setStatusSaving(false);
    }
  };

  // Quotation-to-Bill Conversion (only after the customer's OK)
  const handleConfirmConvert = async () => {
    if (!quotation || isConverted || !isAccepted || advanceTooBig) return;
    setConverting(true);
    try {
      await flushPendingSave();
      const res = await fetch(`/api/quotations/${quotation.id}/convert`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          advancePaid: advancePaidInput,
          paymentMethod: paymentModeInput,
        }),
      });
      const data = await res.json();
      if (data.success && data.bill?.id) {
        setShowConvertModal(false);
        router.push(`/bills/${data.bill.id}`);
      } else {
        say(data.error || "Could not make the bill entry.", "problem");
      }
    } catch (e: any) {
      say(e.message, "problem");
    } finally {
      setConverting(false);
    }
  };

  if (loading) {
    return (
      <div className="max-w-[1600px] mx-auto p-12 text-center text-slate-500 font-medium">
        <Loader2 className="w-8 h-8 animate-spin mx-auto text-indigo-600 mb-3" />
        Loading Quotation details...
      </div>
    );
  }

  if (error || !quotation) {
    return (
      <div className="max-w-3xl mx-auto p-8">
        <div className="bg-rose-50 border border-rose-300 rounded-xl p-6 text-center text-rose-800">
          <AlertCircle className="w-10 h-10 text-rose-600 mx-auto mb-2" />
          <h2 className="text-base font-semibold">Failed to Load Quotation</h2>
          <p className="text-xs mt-1">{error || "Quotation not found"}</p>
          <Link
            href="/quotations"
            className="inline-flex items-center gap-1.5 mt-4 px-4 py-2 bg-rose-600 text-white rounded-lg text-xs font-semibold hover:bg-rose-700 transition"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            Back to Quotations List
          </Link>
        </div>
      </div>
    );
  }

  const isGst = isGstRegistered(quotation.taxType);
  const comp = quotation.companySnapshot || {};

  return (
    <div className="max-w-[1600px] mx-auto space-y-6 pb-24">
      {/* Top Navigation & Status Bar */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 border-b border-slate-200 pb-4">
        <div className="flex items-center gap-3">
          <Link
            href="/quotations"
            className="w-10 h-10 shrink-0 inline-flex items-center justify-center rounded-lg border border-slate-200 bg-white hover:bg-slate-100 text-slate-600 transition"
            title="Back to quotations"
            aria-label="Back to quotations"
          >
            <ArrowLeft className="w-4 h-4" />
          </Link>
          <div>
            <div className="flex items-center gap-2">
              <h1 className="text-xl font-semibold text-slate-900 font-mono tracking-tight">
                {quotation.quotationNumber}
              </h1>
              {(quotation.revisionNumber || 1) > 1 && (
                <span className="pill pill-orange">
                  Rev {quotation.revisionNumber}
                </span>
              )}
              <span
                className={`pill ${
                  isConverted
                    ? "pill-green"
                    : quotation.status === "ACCEPTED"
                    ? "pill-blue"
                    : quotation.status === "REJECTED" || quotation.status === "CANCELLED"
                    ? "pill-red"
                    : "pill-orange"
                }`}
              >
                {orderStatusLabel(isConverted ? "CONVERTED" : quotation.status)}
              </span>
            </div>
            <p className="text-xs text-slate-500 mt-0.5">
              Issued by <strong className="text-slate-700">{comp.displayName || comp.name || "Tamilnadu Suppliers"}</strong> • {formatDate(quotation.quotationDate)}
            </p>
          </div>
        </div>

        {/* Header Autosave Status & Primary Actions */}
        <div className="flex items-center gap-2 flex-wrap">
          {/* Autosave Status Indicator - shown only when editable */}
          {canEdit && (
            <div className="flex items-center gap-1.5 text-xs font-semibold px-2.5 py-1 rounded-lg border mr-2 bg-slate-50 border-slate-200">
              {autoSaveStatus === "saving" && (
                <>
                  <Loader2 className="w-3.5 h-3.5 text-indigo-600 animate-spin" />
                  <span className="text-indigo-600">Saving...</span>
                </>
              )}
              {autoSaveStatus === "saved" && (
                <>
                  <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
                  <span className="text-emerald-700">Saved</span>
                </>
              )}
              {autoSaveStatus === "error" && (
                <>
                  <AlertCircle className="w-3.5 h-3.5 text-rose-600" />
                  <span className="text-rose-700">Save Failed</span>
                </>
              )}
              {autoSaveStatus === "idle" && (
                <span className="text-slate-500 font-normal">Auto-save ready</span>
              )}
            </div>
          )}

          {/* Download PDF Action - ALWAYS available */}
          <a
            href={`/api/documents/quotation/${quotation.id}/pdf`}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1.5 px-3 h-10 bg-white border border-slate-200 text-slate-800 rounded-lg text-xs font-semibold transition"
          >
            <Download className="w-3.5 h-3.5 text-blue-600" />
            <span>Download PDF</span>
          </a>

          {/* Send on WhatsApp: the PDF and a short message, no link */}
          <button
            type="button"
            onClick={async () => {
              await flushPendingSave();
              setShowWhatsApp(true);
            }}
            className="inline-flex items-center gap-1.5 px-3 h-10 bg-white border border-slate-200 text-slate-800 rounded-lg text-xs font-semibold transition"
          >
            <Share2 className="w-3.5 h-3.5 text-emerald-600" />
            <span>WhatsApp</span>
          </button>

          {/* Previous Revisions */}
          {quotation.revisionHistory && quotation.revisionHistory.length > 0 && (
            <button
              onClick={() => setShowHistoryModal(true)}
              className="inline-flex items-center gap-1.5 px-3 h-10 bg-white border border-slate-200 text-slate-800 rounded-lg text-xs font-semibold transition"
            >
              <History className="w-3.5 h-3.5 text-slate-500" />
              <span>Revisions ({quotation.revisionHistory.length})</span>
            </button>
          )}

          {/* History: who did what on this quotation */}
          <a
            href="#document-activity-history-section"
            className="inline-flex items-center gap-1.5 px-3 h-10 bg-white border border-slate-200 text-slate-800 rounded-lg text-xs font-semibold transition"
          >
            <History className="w-3.5 h-3.5 text-slate-500" />
            <span>History</span>
          </a>

          {/* Customer's answer: only an OK'd quotation becomes a bill */}
          {(waitingForOk || isRejected) && (
            <>
              {waitingForOk && (
                <button
                  type="button"
                  onClick={() => changeStatus("REJECTED")}
                  disabled={statusSaving}
                  className="inline-flex items-center gap-1.5 px-3 h-10 bg-white hover:bg-rose-50 text-rose-700 rounded-lg text-xs font-semibold border border-rose-200 transition disabled:opacity-50"
                >
                  Customer said no
                </button>
              )}
              <button
                type="button"
                onClick={() => changeStatus("ACCEPTED")}
                disabled={statusSaving}
                className="inline-flex items-center gap-1.5 px-4 h-10 bg-blue-700 hover:bg-blue-800 text-white rounded-lg text-xs font-semibold shadow-xs transition disabled:opacity-50"
              >
                {statusSaving ? <Loader2 className="w-4 h-4 animate-spin" /> : <CheckCircle2 className="w-4 h-4" />}
                <span>{isRejected ? "Customer agreed now" : "Customer OK'd"}</span>
              </button>
            </>
          )}

          {/* Make the bill - ONLY after the customer's OK */}
          {isAccepted && (
            <button
              onClick={() => {
                setAdvancePaidInput(0);
                setShowConvertModal(true);
              }}
              className="inline-flex items-center gap-1.5 px-4 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg text-xs font-semibold shadow-xs transition"
            >
              <CheckCircle2 className="w-4 h-4" />
              <span>Make bill entry</span>
            </button>
          )}
        </div>
      </div>

      {/* Auto-Save Error Alert Banner */}
      {autoSaveError && (
        <div className="bg-rose-50 border border-rose-300 rounded-xl p-3 text-xs text-rose-800 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" />
            <span>{autoSaveError}</span>
          </div>
          <button
            onClick={() => setAutoSaveError(null)}
            className="w-10 h-10 shrink-0 inline-flex items-center justify-center rounded-full text-slate-500 hover:bg-slate-100 hover:text-slate-800"
                      aria-label="Close"
          >
            <X className="w-5 h-5" strokeWidth={1.75} aria-hidden="true" />
          </button>
        </div>
      )}

      {/* Finalized / Converted Banner */}
      {isConverted && (
        <div className="bg-emerald-50 border border-emerald-300 rounded-xl p-4 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 shadow-xs">
          <div className="flex items-center gap-3">
            <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0" />
            <div>
              <h3 className="text-xs font-semibold text-emerald-900">
                Bill made: {quotation.convertedBillNumber || "see the bill"}
              </h3>
              <p className="text-xs text-emerald-700 mt-0.5">
                This quotation is now locked. You can still download it. Make any changes on the bill.
              </p>
            </div>
          </div>
          {quotation.convertedBillId && (
            <Link
              href={`/bills/${quotation.convertedBillId}`}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold rounded-lg transition shrink-0"
            >
              <span>Open bill</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </Link>
          )}
        </div>
      )}

      {/* Where this quotation stands with the customer */}
      {waitingForOk && (
        <div className="bg-amber-50 border border-amber-200 rounded-xl px-4 py-3 text-sm text-amber-900">
          Waiting for the customer&apos;s OK{quotation.sentAt ? ` (sent ${formatDate(quotation.sentAt)})` : ""}. When the customer agrees, press{" "}
          <strong>Customer OK&apos;d</strong>. Then you can make the bill entry.
        </div>
      )}
      {isAccepted && (
        <div className="bg-blue-50 border border-blue-200 rounded-xl px-4 py-3 text-sm text-blue-900 flex flex-wrap items-center justify-between gap-2">
          <span>
            Customer OK&apos;d
            {quotation.acceptedAt ? ` on ${formatDate(quotation.acceptedAt)}` : ""}
            {quotation.acceptedBy ? ` (marked by ${quotation.acceptedBy})` : ""}. Press <strong>Make bill entry</strong> when ready. If the amount
            changes, the customer must OK it again.
          </span>
          <button type="button" onClick={() => changeStatus("ISSUED")} disabled={statusSaving} className="text-xs text-blue-700 underline disabled:opacity-50">
            Not OK&apos;d yet
          </button>
        </div>
      )}
      {isRejected && (
        <div className="bg-rose-50 border border-rose-200 rounded-xl px-4 py-3 text-sm text-rose-900 flex flex-wrap items-center justify-between gap-2">
          <span>The customer said no to this quotation.</span>
          <button type="button" onClick={() => changeStatus("ISSUED")} disabled={statusSaving} className="text-xs text-rose-700 underline disabled:opacity-50">
            Back to waiting for OK
          </button>
        </div>
      )}

      {/* Top 3 Information Cards */}
      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
        {/* Card 1: Quotation & Schedule */}
        <div className="bg-white border border-slate-200 rounded-xl p-4 shadow-xs space-y-3">
          <div className="flex items-center gap-2 text-xs font-semibold text-slate-800 border-b border-slate-100 pb-2">
            <Calendar className="w-4 h-4 text-indigo-600" />
            <span>Quotation Schedule</span>
          </div>

          <div className="space-y-2 text-xs">
            <div className="flex items-center justify-between">
              <span className="text-slate-500 font-medium">Quotation Date:</span>
              {canEdit ? (
                <input
                  type="date"
                  value={quotationDate}
                  onChange={(e) => {
                    setQuotationDate(e.target.value);
                    triggerAutoSave();
                  }}
                  className="border border-slate-200 rounded px-2 py-0.5 text-xs text-slate-900 font-mono focus:ring-1 focus:ring-indigo-500"
                />
              ) : (
                <span className="font-mono font-semibold text-slate-800">{formatDate(quotationDate)}</span>
              )}
            </div>

            <div className="flex items-center justify-between">
              <span className="text-slate-500 font-medium">Date:</span>
              {canEdit ? (
                <input
                  type="date"
                  value={rentalStartDate}
                  onChange={(e) => handleStartDateChange(e.target.value)}
                  className="border border-slate-200 rounded px-2 py-0.5 text-xs text-slate-900 font-mono focus:ring-1 focus:ring-indigo-500"
                />
              ) : (
                <span className="font-mono font-semibold text-slate-800">{formatDate(rentalStartDate)}</span>
              )}
            </div>

            <div className="flex items-center justify-between pt-1 border-t border-slate-100">
              <span className="text-slate-500 font-medium">Rent for:</span>
              <span className="pill pill-blue">
                {/* one text, so the pill puts no gap before the comma */}
                {`${rentalDays} ${rentalDays === 1 ? "Day" : "Days"}${rentalEndDate && rentalEndDate !== rentalStartDate ? `, till ${formatDate(rentalEndDate)}` : ""}`}
              </span>
            </div>
            {canEdit && <div className="text-2xs text-slate-500 -mt-1">From the longest Days on the items below.</div>}

            <div>
              <label className="block text-slate-500 font-medium">Place of Supply</label>
              {canEdit ? (
                <input
                  type="text"
                  value={deliveryLocation}
                  onChange={(e) => {
                    setDeliveryLocation(e.target.value);
                    triggerAutoSave();
                  }}
                  placeholder="e.g. Scudder Auditorium, Vellore"
                  className="w-full mt-0.5 border border-slate-200 rounded px-2 py-1 text-slate-900 focus:ring-1 focus:ring-indigo-500"
                />
              ) : (
                <div className="font-semibold text-slate-900 mt-0.5">{deliveryLocation || "—"}</div>
              )}
            </div>

            <div>
              <label className="block text-slate-500 font-medium">State for GST (other state = IGST)</label>
              {canEdit ? (
                <select
                  value={supplyState}
                  onChange={(e) => {
                    setSupplyState(e.target.value);
                    triggerAutoSave();
                  }}
                  className="w-full mt-0.5 border border-slate-200 rounded px-2 py-1 text-slate-900 focus:ring-1 focus:ring-indigo-500 bg-white"
                >
                  {!supplyState && (
                    <option value="">
                      {interState ? "Other state (not recorded)" : companyState || "Same as company"}
                    </option>
                  )}
                  {supplyState && !INDIAN_STATES.includes(supplyState) && <option value={supplyState}>{supplyState}</option>}
                  {INDIAN_STATES.map((st) => (
                    <option key={st} value={st}>
                      {st}
                    </option>
                  ))}
                </select>
              ) : (
                <div className="font-semibold text-slate-900 mt-0.5">{supplyState || companyState || "—"}</div>
              )}
              {isGstRegistered(quotation?.taxType) && (
                <div className={`mt-0.5 text-2xs font-semibold ${interState ? "text-amber-700" : "text-slate-500"}`}>
                  {interState ? "IGST applies" : "CGST + SGST"}
                </div>
              )}
            </div>

            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="block text-slate-500 font-medium">Delivery Date</label>
                {canEdit ? (
                  <input
                    type="date"
                    value={deliveryDate}
                    onChange={(e) => {
                      setDeliveryDate(e.target.value);
                      triggerAutoSave();
                    }}
                    className="w-full mt-0.5 border border-slate-200 rounded px-2 py-1 text-slate-900 font-mono focus:ring-1 focus:ring-indigo-500"
                  />
                ) : (
                  <div className="font-mono font-semibold text-slate-800 mt-0.5">{formatDate(deliveryDate)}</div>
                )}
              </div>
              <div>
                <label className="block text-slate-500 font-medium">Delivery Time</label>
                {canEdit ? (
                  <input
                    type="time"
                    value={deliveryTime}
                    onChange={(e) => {
                      setDeliveryTime(e.target.value);
                      triggerAutoSave();
                    }}
                    className="w-full mt-0.5 border border-slate-200 rounded px-2 py-1 text-slate-900 font-mono focus:ring-1 focus:ring-indigo-500"
                  />
                ) : (
                  <div className="font-mono font-semibold text-slate-800 mt-0.5">{deliveryTime || "—"}</div>
                )}
              </div>
            </div>

            <div>
              <label className="block text-slate-500 font-medium">Event Name / Reference</label>
              {canEdit ? (
                <input
                  type="text"
                  value={eventName}
                  onChange={(e) => {
                    setEventName(e.target.value);
                    triggerAutoSave();
                  }}
                  placeholder="e.g. Vellore Tech Summit"
                  className="w-full mt-0.5 border border-slate-200 rounded px-2 py-1 text-slate-900 focus:ring-1 focus:ring-indigo-500"
                />
              ) : (
                <div className="font-semibold text-slate-900 mt-0.5">{eventName || "—"}</div>
              )}
            </div>
          </div>
        </div>

        {/* Card 2: Customer Details */}
        <div className="bg-white border border-slate-200 rounded-xl p-4 shadow-xs space-y-3">
          <div className="flex items-center gap-2 text-xs font-semibold text-slate-800 border-b border-slate-100 pb-2">
            <User className="w-4 h-4 text-indigo-600" />
            <span>Customer Information</span>
          </div>

          <div className="space-y-2.5 text-xs">
            <div>
              <label className="block text-slate-500 font-medium">Customer Name *</label>
              {canEdit ? (
                <input
                  type="text"
                  value={customerName}
                  onChange={(e) => {
                    setCustomerName(e.target.value);
                    triggerAutoSave();
                  }}
                  className="w-full mt-0.5 border border-slate-200 rounded px-2 py-1 font-semibold text-slate-900 focus:ring-1 focus:ring-indigo-500"
                  required
                />
              ) : (
                <div className="font-semibold text-slate-900 text-sm mt-0.5">{customerName}</div>
              )}
            </div>

            <div>
              <label className="block text-slate-500 font-medium">Mobile Contact (if any)</label>
              {canEdit ? (
                <input
                  type="tel"
                  inputMode="numeric"
                  value={customerPhone}
                  onChange={(e) => {
                    setCustomerPhone(e.target.value);
                    triggerAutoSave();
                  }}
                  placeholder="10-digit mobile"
                  className="w-full mt-0.5 border border-slate-200 rounded px-2 py-1 font-mono text-slate-900 focus:ring-1 focus:ring-indigo-500"
                />
              ) : (
                <div className="font-mono text-slate-800 mt-0.5">{customerPhone || "—"}</div>
              )}
            </div>

            <div>
              <label className="block text-slate-500 font-medium">Billing Address</label>
              {canEdit ? (
                <textarea
                  value={customerAddress}
                  onChange={(e) => {
                    setCustomerAddress(e.target.value);
                    triggerAutoSave();
                  }}
                  rows={2}
                  className="w-full mt-0.5 border border-slate-200 rounded px-2 py-1 text-slate-900 focus:ring-1 focus:ring-indigo-500"
                />
              ) : (
                <div className="text-slate-700 mt-0.5">{customerAddress || "Vellore, Tamil Nadu"}</div>
              )}
            </div>

            {isGst && (
            <div>
              <label className="block text-slate-500 font-medium">Customer GSTIN</label>
              {canEdit ? (
                <input
                  type="text"
                  value={customerGstin}
                  onChange={(e) => {
                    setCustomerGstin(e.target.value);
                    triggerAutoSave();
                  }}
                  placeholder="e.g. 33AAAAA0000A1Z5"
                  className="w-full mt-0.5 border border-slate-200 rounded px-2 py-1 font-mono text-slate-900 focus:ring-1 focus:ring-indigo-500 uppercase"
                />
              ) : (
                <div className="font-mono text-slate-700 mt-0.5">{customerGstin || "Unregistered / Consumer"}</div>
              )}
            </div>
            )}
          </div>
        </div>

        {/* Card 3: Issuing Company Profile */}
        <div className="bg-white border border-slate-200 rounded-xl p-4 shadow-xs space-y-3">
          <div className="flex items-center gap-2 text-xs font-semibold text-slate-800 border-b border-slate-100 pb-2">
            <Building2 className="w-4 h-4 text-indigo-600" />
            <span>Issuing Company (Snapshot)</span>
          </div>

          <div className="space-y-2 text-xs">
            <div className="font-semibold text-sm text-slate-900">
              {comp.displayName || comp.name || "TAMILNADU SUPPLIERS"}
            </div>
            <div className="text-slate-600">
              {comp.address || "Vellore, Tamil Nadu - 632012"}
            </div>
            <div className="flex items-center justify-between text-slate-600">
              <span>Phone:</span>
              <span className="font-mono font-semibold">{comp.phone || "9842345678"}</span>
            </div>
            {comp.gstin && (
              <div className="flex items-center justify-between text-slate-600">
                <span>GSTIN:</span>
                <span className="font-mono font-semibold text-slate-900">{comp.gstin}</span>
              </div>
            )}
            <div className="flex items-center justify-between pt-1 border-t border-slate-100">
              <span className="text-slate-500 font-medium">Tax Registration:</span>
              <span
                className={`font-semibold px-2 py-0.5 rounded text-2xs ${
                  isGst
                    ? "bg-purple-50 text-purple-700 border border-purple-200"
                    : "bg-amber-50 text-amber-800 border border-amber-200"
                }`}
              >
                {isGst ? "GST REGISTERED (18%)" : "NON-GST RENTAL"}
              </span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-slate-500 font-medium">Company State:</span>
              <span className="font-semibold text-slate-800">{companyState || "Tamil Nadu"}</span>
            </div>
          </div>
        </div>
      </div>

      {/* Unified Rental Items & Document Notes Area */}
      <div className="bg-white border border-slate-200 rounded-xl shadow-xs overflow-hidden">
        <div className="p-4 border-b border-slate-200 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 bg-slate-50/70">
          <div>
            <h2 className="text-xs font-semibold text-slate-800 flex items-center gap-2">
              <Layers className="w-4 h-4 text-indigo-600" />
              <span>Items and notes</span>
              <span className="text-xs font-normal text-slate-500">
                ({lines.filter((l) => l.entryType === "product").length} items, {lines.filter((l) => l.entryType === "note").length} notes)
              </span>
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Add items and notes in any order. They print on the quotation in the same order.
            </p>
          </div>
          {canEdit && (
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={handleAddNoteAtTop}
                title="Add a note above the first product"
                className="inline-flex items-center gap-1.5 px-3 h-10 whitespace-nowrap bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-lg text-xs font-semibold border border-slate-300 transition"
              >
                <ArrowUp className="w-3.5 h-3.5" />
                <span>Note at top</span>
              </button>
              <button
                type="button"
                onClick={() => handleAddNote()}
                className="inline-flex items-center gap-1.5 px-3 h-10 whitespace-nowrap bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-lg text-xs font-semibold border border-slate-300 transition"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Add note</span>
              </button>
              <button
                type="button"
                onClick={handleAddItem}
                className="inline-flex items-center gap-1.5 px-3 h-10 whitespace-nowrap bg-indigo-600 hover:bg-indigo-700 text-white rounded-lg text-xs font-semibold shadow-xs transition"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Add item</span>
              </button>
            </div>
          )}
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs max-xl:block xl:table-fixed">
            <thead className="max-xl:hidden">
              <tr className="bg-slate-50 text-slate-600 font-semibold border-b border-slate-200 text-xs">
                <th className="py-2.5 px-3 w-10 text-center">#</th>
                <th className="py-2.5 px-3">Item</th>
                <th className="py-2.5 px-3 w-[21%]">Placed at / Note</th>
                <th className="py-2.5 px-2 text-center w-20">Qty</th>
                <th className="py-2.5 px-2 text-center w-16">Days</th>
                <th className="py-2.5 px-3 text-right w-28">Rate / day (₹)</th>
                <th className="py-2.5 px-3 text-right w-36">Amount (₹)</th>
                {canEdit && <th className="py-2.5 px-3 text-center w-24"><span className="sr-only">Move or remove</span></th>}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 bg-white max-xl:block">
              {lines.length === 0 ? (
                <tr className="max-xl:block">
                  <td colSpan={canEdit ? 8 : 7} className="max-xl:block max-xl:px-4 py-8 text-center text-slate-500">
                    No rental items or notes added yet. Press &quot;Add item&quot; or &quot;Add note&quot;.
                  </td>
                </tr>
              ) : (
                lines.map((line, idx) => {
                  if (line.entryType === "note") {
                    return (
                      <tr key={line.id} className="bg-amber-50/40 hover:bg-amber-50/70 transition border-y border-amber-200/50 max-xl:grid max-xl:grid-cols-6 max-xl:gap-2 max-xl:p-4">
                        <td className="xl:py-2.5 xl:px-3 text-center text-amber-800 font-mono font-semibold max-xl:col-span-2 max-xl:self-center max-xl:text-left">
                          {idx + 1}
                        </td>
                        <td colSpan={6} className="xl:py-2 xl:px-3 max-xl:order-last max-xl:col-span-full">
                          {canEdit ? (
                            <div className="flex items-center gap-2">
                              <span className="text-2xs font-semibold bg-amber-200/80 text-amber-900 px-2 py-0.5 rounded shrink-0">
                                Note
                              </span>
                              <input
                                type="text"
                                value={line.text || ""}
                                onChange={(e) => handleNoteTextChange(line.id, e.target.value)}
                                placeholder="e.g. VIT College — Main Auditorium or Deliver before 8:00 AM"
                                className="w-full bg-white border border-amber-300 rounded px-2.5 py-1 max-xl:h-11 text-xs font-semibold text-slate-900 focus:outline-none focus:ring-1 focus:ring-indigo-500"
                              />
                            </div>
                          ) : (
                            <div className="flex items-center gap-2 py-1">
                              <span className="pill pill-orange shrink-0">
                                Note
                              </span>
                              <span className="font-semibold text-slate-900 text-xs">
                                {line.text || line.itemName}
                              </span>
                            </div>
                          )}
                        </td>
                        {canEdit && (
                          <td className="xl:py-2 xl:px-3 text-center max-xl:col-span-4">
                            <div className="flex items-center justify-center max-xl:justify-end gap-1">
                              <button
                                type="button"
                                disabled={idx === 0}
                                onClick={() => handleMoveLine(idx, "up")}
                                className="p-1 max-xl:p-3 text-slate-500 hover:text-slate-700 disabled:opacity-20"
                                title="Move Up"
                              >
                                <ArrowUp className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                disabled={idx === lines.length - 1}
                                onClick={() => handleMoveLine(idx, "down")}
                                className="p-1 max-xl:p-3 text-slate-500 hover:text-slate-700 disabled:opacity-20"
                                title="Move Down"
                              >
                                <ArrowDown className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() => handleRemoveLine(line.id)}
                                className="p-1 max-xl:p-3 text-slate-500 hover:text-rose-600 rounded transition"
                                title="Remove Note"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          </td>
                        )}
                      </tr>
                    );
                  }

                  // Product Row
                  return (
                    <tr key={line.id} className="hover:bg-slate-50/50 transition max-xl:grid max-xl:grid-cols-6 sm:max-xl:grid-cols-10 max-xl:gap-2 max-xl:p-4">
                      <td className="xl:py-2.5 xl:px-3 text-center text-slate-500 font-mono max-xl:order-1 max-xl:col-span-2 max-xl:self-center max-xl:text-left max-xl:font-sans max-xl:text-sm max-xl:font-medium max-xl:text-slate-700">
                        <span className="xl:hidden">Item </span>
                        {idx + 1}
                      </td>

                      {/* Product Name & Size Spec */}
                      <td className="xl:py-2.5 xl:px-3 max-xl:order-3 max-xl:col-span-full">
                        {canEdit ? (
                          <div className="space-y-1">
                            <SearchableSelect
                              ariaLabel="Select rental product"
                              value={line.productId || ""}
                              onChange={(v) => handleProductSelect(line.id, v)}
                              placeholder="Choose item"
                              searchPlaceholder="Search product by name or size..."
                              emptyText="No products match your search"
                              options={productOptions}
                              className="text-xs"
                            />
                            <input
                              type="text"
                              value={line.sizeSpec || ""}
                              onChange={(e) =>
                                handleProductFieldChange(line.id, "sizeSpec", e.target.value)
                              }
                              placeholder="Size / Spec (e.g. 4*18, 15kg)"
                              className="w-full border border-slate-200 rounded px-2 py-0.5 max-xl:h-10 text-xs text-slate-600 focus:ring-1 focus:ring-indigo-500"
                            />
                          </div>
                        ) : (
                          <div>
                            <div className="font-semibold text-slate-900">{line.itemName}</div>
                            {line.sizeSpec && (
                              <div className="text-xs text-slate-500 font-mono mt-0.5">
                                Spec: {line.sizeSpec}
                              </div>
                            )}
                          </div>
                        )}
                      </td>

                      {/* Where the things are placed, and a note for this item */}
                      <td className="xl:py-2.5 xl:px-3 max-xl:order-5 max-xl:col-span-full">
                        {canEdit ? (
                          <div className="grid grid-cols-1 sm:max-xl:grid-cols-2 gap-1 max-xl:gap-2">
                            <input
                              type="text"
                              aria-label={`Placed at, for ${line.itemName || "this item"}`}
                              value={line.deliveryLocation || ""}
                              onChange={(e) =>
                                handleProductFieldChange(line.id, "deliveryLocation", e.target.value)
                              }
                              placeholder="Placed at, e.g. Stage, Entrance"
                              list="quote-places-edit"
                              className="w-full border border-slate-200 rounded px-2 py-1 max-xl:h-10 text-xs text-slate-800 focus:ring-1 focus:ring-indigo-500"
                            />
                            <input
                              type="text"
                              aria-label={`Note for ${line.itemName || "this item"}`}
                              value={line.notes || ""}
                              onChange={(e) => handleProductFieldChange(line.id, "notes", e.target.value)}
                              placeholder="Note, e.g. White colour"
                              className="w-full border border-slate-200 rounded px-2 py-1 max-xl:h-10 text-xs text-slate-800 focus:ring-1 focus:ring-indigo-500"
                            />
                          </div>
                        ) : (
                          <div className="text-slate-700 text-xs space-y-0.5">
                            <div>{line.deliveryLocation || deliveryLocation || "—"}</div>
                            {line.notes && <div className="text-slate-600">Note: {line.notes}</div>}
                          </div>
                        )}
                      </td>

                      {/* Quantity */}
                      <td className="xl:py-2.5 xl:px-2 text-center max-xl:order-4 max-xl:col-span-3 sm:max-xl:col-span-2">
                        <span aria-hidden="true" className="xl:hidden block text-sm text-slate-600 mb-1">Qty</span>
                        {canEdit ? (
                          <NumberInput
                            
                            min={1}
                            value={line.quantity || ""}
                            onChange={(e) =>
                              handleProductFieldChange(line.id, "quantity", e.target.value)
                            }
                            className="w-full max-xl:h-11 border border-slate-200 rounded px-1.5 py-1 text-center font-semibold text-slate-900 focus:ring-1 focus:ring-indigo-500"
                          />
                        ) : (
                          <div className="font-semibold font-mono text-slate-900">{line.quantity}</div>
                        )}
                      </td>

                      {/* Days */}
                      <td className="xl:py-2.5 xl:px-2 text-center max-xl:order-4 max-xl:col-span-3 sm:max-xl:col-span-2">
                        <span aria-hidden="true" className="xl:hidden block text-sm text-slate-600 mb-1">Days</span>
                        {canEdit ? (
                          <NumberInput
                            
                            min={1}
                            value={line.days || ""}
                            onChange={(e) =>
                              handleProductFieldChange(line.id, "days", e.target.value)
                            }
                            className="w-full max-xl:h-11 border border-slate-200 rounded px-1.5 py-1 text-center font-semibold text-slate-800 focus:ring-1 focus:ring-indigo-500"
                          />
                        ) : (
                          <div className="font-semibold font-mono text-slate-700">{line.days}</div>
                        )}
                      </td>

                      {/* Daily Rate */}
                      <td className="xl:py-2.5 xl:px-3 text-right max-xl:order-4 max-xl:col-span-3">
                        <span aria-hidden="true" className="xl:hidden block text-sm text-slate-600 mb-1">Rate / day (₹)</span>
                        {canEdit ? (
                          <NumberInput
                            
                            min={0}
                           step="0.01"
                            value={line.unitPrice || ""}
                            onChange={(e) =>
                              handleProductFieldChange(line.id, "unitPrice", e.target.value)
                            }
                            className="w-full max-xl:h-11 border border-slate-200 rounded px-2 py-1 text-right font-mono text-slate-900 focus:ring-1 focus:ring-indigo-500"
                          />
                        ) : (
                          <div className="font-mono text-slate-800">
                            ₹{Number(line.unitPrice).toFixed(2)}
                          </div>
                        )}
                      </td>

                      {/* Calculated Amount */}
                      <td className="xl:py-2.5 xl:px-3 text-right font-mono font-semibold text-slate-900 max-xl:order-4 max-xl:col-span-3">
                        <span aria-hidden="true" className="xl:hidden block !font-sans font-normal text-sm text-slate-600 mb-1">Amount</span>
                        <span className="max-xl:flex max-xl:h-11 max-xl:items-center max-xl:justify-end max-xl:text-sm">₹{Number(line.amount).toLocaleString("en-IN", { minimumFractionDigits: 2 })}</span>
                      </td>

                      {/* Reorder and Delete Actions */}
                      {canEdit && (
                        <td className="xl:py-2.5 xl:px-3 text-center max-xl:order-2 max-xl:col-span-4 sm:max-xl:col-span-8">
                          <div className="flex items-center justify-center max-xl:justify-end gap-1">
                            <button
                              type="button"
                              disabled={idx === 0}
                              onClick={() => handleMoveLine(idx, "up")}
                              className="p-1 max-xl:p-3 text-slate-500 hover:text-slate-700 disabled:opacity-20"
                              title="Move Up"
                            >
                              <ArrowUp className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              disabled={idx === lines.length - 1}
                              onClick={() => handleMoveLine(idx, "down")}
                              className="p-1 max-xl:p-3 text-slate-500 hover:text-slate-700 disabled:opacity-20"
                              title="Move Down"
                            >
                              <ArrowDown className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => handleRemoveLine(line.id)}
                              className="p-1 max-xl:p-3 text-slate-500 hover:text-rose-600 rounded transition"
                              title="Remove Item"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </td>
                      )}
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
          <datalist id="quote-places-edit">
            {Array.from(new Map(lines.map((l) => (l.entryType === "product" ? String(l.deliveryLocation || "").trim() : "")).filter(Boolean).map((v) => [v.toLowerCase(), v] as [string, string])).values()).map((p) => (
              <option key={p} value={p} />
            ))}
          </datalist>
        </div>
      </div>

      {/* Grid: Terms & Conditions + Financial Summary */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
        {/* Document Terms & Rental Conditions */}
        <div className="bg-white border border-slate-200 rounded-xl p-4 shadow-xs space-y-3">
          <div className="flex items-center gap-2 text-xs font-semibold text-slate-800 border-b border-slate-100 pb-2">
            <FileText className="w-4 h-4 text-indigo-600" />
            <span>Rental Conditions & Company Policies</span>
          </div>

          <div className="space-y-2 text-xs text-slate-600">
            <div className="p-2.5 bg-slate-50 rounded-lg border border-slate-100">
              <span className="font-semibold text-slate-800 block text-xs mb-1">Standard Rental Terms:</span>
              <ul className="list-disc pl-4 space-y-1 text-xs text-slate-600">
                <li>Material delivery subject to 100% advance or approved credit terms.</li>
                <li>Loading and unloading at delivery venue strictly in customer scope.</li>
                <li>Transportation charges extra as per actual distance and vehicle type.</li>
                <li>Breakages, burns, damages, or missing items charged as per replacement schedule.</li>
              </ul>
            </div>

            {canEdit && (
              <div className="pt-2 border-t border-slate-100 flex flex-wrap gap-1.5">
                <span className="text-2xs text-slate-500 self-center">Quick Preset Notes:</span>
                <button
                  type="button"
                  onClick={() => handleAddNote("Transportation charges extra at actuals.")}
                  className="text-2xs px-2 py-0.5 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded transition"
                >
                  + Transport Extra
                </button>
                <button
                  type="button"
                  onClick={() => handleAddNote("Loading & Unloading at site in customer scope.")}
                  className="text-2xs px-2 py-0.5 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded transition"
                >
                  + Loading Scope
                </button>
                <button
                  type="button"
                  onClick={() => handleAddNote("100% advance required before material dispatch.")}
                  className="text-2xs px-2 py-0.5 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded transition"
                >
                  + Advance Mandatory
                </button>
                <button
                  type="button"
                  onClick={() => handleAddNote("Damage or missing materials charged as per replacement schedule.")}
                  className="text-2xs px-2 py-0.5 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded transition"
                >
                  + Breakage Policy
                </button>
              </div>
            )}
          </div>
        </div>

        {/* Financial Summary Breakdown */}
        <div className="bg-white border border-slate-200 rounded-xl p-4 shadow-xs space-y-3">
          <div className="flex items-center gap-2 text-xs font-semibold text-slate-800 border-b border-slate-100 pb-2">
            <DollarSign className="w-4 h-4 text-indigo-600" />
            <span>Financial Summary & Tax Details</span>
          </div>

          <div className="space-y-2 text-xs">
            {/* Products Subtotal */}
            <div className="flex items-center justify-between text-slate-700">
              <span>Products Subtotal:</span>
              <span className="font-mono font-semibold text-slate-900">
                ₹{liveFinancials.subtotal.toFixed(2)}
              </span>
            </div>

            {/* Transport Charges */}
            <div className="flex items-center justify-between text-slate-700">
              <span>Transportation Charges:</span>
              {canEdit ? (
                <NumberInput
                  
                  min={0}
                  step="0.01"
                  value={transportCharges || ""}
                  onChange={(e) => {
                    setTransportCharges(Number(e.target.value) || 0);
                    triggerAutoSave();
                  }}
                  className="w-24 border border-slate-200 rounded px-2 py-0.5 text-right font-mono"
                  placeholder="0.00"
                />
              ) : (
                <span className="font-mono font-semibold text-slate-900">
                  ₹{transportCharges.toFixed(2)}
                </span>
              )}
            </div>

            {/* Loading Charges */}
            <div className="flex items-center justify-between text-slate-700">
              <span>Loading / Unloading:</span>
              {canEdit ? (
                <NumberInput
                  
                  min={0}
                  step="0.01"
                  value={loadingCharges || ""}
                  onChange={(e) => {
                    setLoadingCharges(Number(e.target.value) || 0);
                    triggerAutoSave();
                  }}
                  className="w-24 border border-slate-200 rounded px-2 py-0.5 text-right font-mono"
                  placeholder="0.00"
                />
              ) : (
                <span className="font-mono font-semibold text-slate-900">
                  ₹{loadingCharges.toFixed(2)}
                </span>
              )}
            </div>

            {/* Labor Charges */}
            <div className="flex items-center justify-between text-slate-700">
              <span>Labor / Setup Charges:</span>
              {canEdit ? (
                <NumberInput
                  
                  min={0}
                  step="0.01"
                  value={laborCharges || ""}
                  onChange={(e) => {
                    setLaborCharges(Number(e.target.value) || 0);
                    triggerAutoSave();
                  }}
                  className="w-24 border border-slate-200 rounded px-2 py-0.5 text-right font-mono"
                  placeholder="0.00"
                />
              ) : (
                <span className="font-mono font-semibold text-slate-900">
                  ₹{laborCharges.toFixed(2)}
                </span>
              )}
            </div>

            {/* Charges named by staff, e.g. "Generator rent" */}
            {extraCharges.map((c) => (
              <div key={c.id} className="flex items-center justify-between gap-2 text-slate-700">
                {canEdit ? (
                  <>
                    <input
                      type="text"
                      value={c.label}
                      maxLength={80}
                      placeholder="Charge name"
                      aria-label="Charge name"
                      onChange={(e) => {
                        setExtraCharges((list) => list.map((x) => (x.id === c.id ? { ...x, label: e.target.value } : x)));
                        triggerAutoSave();
                      }}
                      className="flex-1 min-w-0 border border-slate-200 rounded px-2 py-0.5"
                    />
                    <NumberInput
                      min={0}
                      step="0.01"
                      aria-label={`Amount for ${c.label || "this charge"}`}
                      value={c.amount || ""}
                      onChange={(e) => {
                        setExtraCharges((list) => list.map((x) => (x.id === c.id ? { ...x, amount: Math.max(0, Number(e.target.value) || 0) } : x)));
                        triggerAutoSave();
                      }}
                      className="w-24 border border-slate-200 rounded px-2 py-0.5 text-right font-mono"
                      placeholder="0.00"
                    />
                    <button
                      type="button"
                      onClick={() => {
                        setExtraCharges((list) => list.filter((x) => x.id !== c.id));
                        triggerAutoSave();
                      }}
                      className="p-1 text-slate-400 hover:text-rose-600"
                      aria-label={`Remove ${c.label || "this charge"}`}
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </>
                ) : (
                  <>
                    <span>{c.label}:</span>
                    <span className="font-mono font-semibold text-slate-900">₹{Number(c.amount || 0).toFixed(2)}</span>
                  </>
                )}
              </div>
            ))}
            {canEdit && (
              <button
                type="button"
                onClick={() => setExtraCharges((list) => [...list, { id: `charge-${Date.now()}`, label: "", amount: 0 }])}
                className="inline-flex items-center gap-1 text-blue-800 hover:underline font-medium"
              >
                <Plus className="w-3.5 h-3.5" /> Add a charge
              </button>
            )}

            {/* Discount */}
            <div className="flex items-center justify-between text-slate-700">
              <span>Special Discount:</span>
              {canEdit ? (
                <NumberInput
                  
                  min={0}
                  step="0.01"
                  value={discountAmount || ""}
                  onChange={(e) => {
                    setDiscountAmount(Number(e.target.value) || 0);
                    triggerAutoSave();
                  }}
                  className="w-24 border border-slate-200 rounded px-2 py-0.5 text-right font-mono text-rose-600"
                  placeholder="0.00"
                />
              ) : (
                <span className="font-mono text-rose-600">
                  -₹{discountAmount.toFixed(2)}
                </span>
              )}
            </div>

            {/* Taxable Amount */}
            <div className="flex items-center justify-between pt-1 border-t border-slate-100 font-semibold text-slate-800">
              <span>Taxable Value:</span>
              <span className="font-mono">₹{liveFinancials.taxableAmount.toFixed(2)}</span>
            </div>

            {/* GST Breakdown */}
            {isGst ? (
              <div className="bg-slate-50 p-2.5 rounded-lg border border-slate-100 space-y-1 text-xs">
                {!interState && (
                  <>
                    <div className="flex items-center justify-between text-slate-600">
                      <span>CGST ({liveFinancials.cgstRate}%):</span>
                      <span className="font-mono font-semibold">₹{liveFinancials.cgstAmount.toFixed(2)}</span>
                    </div>
                    <div className="flex items-center justify-between text-slate-600">
                      <span>SGST ({liveFinancials.sgstRate}%):</span>
                      <span className="font-mono font-semibold">₹{liveFinancials.sgstAmount.toFixed(2)}</span>
                    </div>
                  </>
                )}
                {liveFinancials.igstAmount > 0 && (
                  <div className="flex items-center justify-between text-slate-600">
                    <span>IGST ({liveFinancials.igstRate}%):</span>
                    <span className="font-mono font-semibold">₹{liveFinancials.igstAmount.toFixed(2)}</span>
                  </div>
                )}
                <div className="flex items-center justify-between font-semibold text-slate-700 pt-1 border-t border-slate-200">
                  <span>Total GST (18%):</span>
                  <span className="font-mono text-indigo-700">₹{liveFinancials.totalTax.toFixed(2)}</span>
                </div>
              </div>
            ) : (
              <div className="bg-amber-50/50 p-2 rounded border border-amber-200/50 text-xs text-amber-800">
                Non-GST Bill • GST not applicable
              </div>
            )}

            {/* Final Grand Total */}
            <div className="flex items-center justify-between pt-2 border-t-2 border-slate-200 text-sm font-semibold text-indigo-900">
              <span>Quoted Grand Total:</span>
              <span className="font-mono text-base text-indigo-600">
                ₹{liveFinancials.grandTotal.toLocaleString("en-IN", { minimumFractionDigits: 2 })}
              </span>
            </div>

            {/* Amount In Words */}
            <div className="text-xs text-slate-500 bg-slate-50 p-2 rounded">
              {numberToIndianWords(liveFinancials.grandTotal)}
            </div>

            {/* Advance & Security Deposit Required */}
            <div className="grid grid-cols-2 gap-3 pt-2 border-t border-slate-100">
              <div>
                <label className="block text-slate-500 font-medium text-xs">Advance Required (₹)</label>
                {canEdit ? (
                  <NumberInput
                    
                    min={0}
                    step="0.01"
                    value={advanceRequired || ""}
                    onChange={(e) => {
                      setAdvanceRequired(Number(e.target.value) || 0);
                      triggerAutoSave();
                    }}
                    className="w-full mt-0.5 border border-slate-200 rounded px-2 py-1 font-mono font-semibold text-slate-900"
                    placeholder="0.00"
                  />
                ) : (
                  <div className="font-mono font-semibold text-slate-900 mt-0.5">
                    ₹{advanceRequired.toFixed(2)}
                  </div>
                )}
              </div>
              <div>
                <label className="block text-slate-500 font-medium text-xs">Security Deposit (₹)</label>
                {canEdit ? (
                  <NumberInput
                    
                    min={0}
                    step="0.01"
                    value={securityDepositRequired || ""}
                    onChange={(e) => {
                      setSecurityDepositRequired(Number(e.target.value) || 0);
                      triggerAutoSave();
                    }}
                    className="w-full mt-0.5 border border-slate-200 rounded px-2 py-1 font-mono font-semibold text-slate-900"
                    placeholder="0.00"
                  />
                ) : (
                  <div className="font-mono font-semibold text-slate-900 mt-0.5">
                    ₹{securityDepositRequired.toFixed(2)}
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Activity History Section */}
      <div className="pt-2">
        <DocumentActivityHistory
          entityType="QUOTATION"
          entityId={quotation.id}
          documentNumber={quotation.quotationNumber}
          isSuperAdmin={isSuperAdmin}
          refreshTrigger={historyRefreshKey}
        />
      </div>

      {/* Make bill entry box: the one place a quotation becomes a bill (the list and Deliveries due open it with ?make=1) */}
      {showConvertModal && isAccepted && (
        <div className="fixed inset-0 bg-slate-900/60 backdrop-blur-xs flex items-start justify-center p-4 z-50 overflow-y-auto overscroll-contain [&>*]:my-auto">
          <div className="bg-white rounded-2xl max-w-md w-full p-6 shadow-xl space-y-5 animate-in fade-in zoom-in-95 duration-150">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <div className="flex items-center gap-2">
                <CheckCircle2 className="w-5 h-5 text-emerald-600" />
                <h3 className="text-base font-semibold text-slate-900">
                  Make bill entry
                </h3>
              </div>
              <button
                onClick={() => setShowConvertModal(false)}
                className="w-10 h-10 shrink-0 inline-flex items-center justify-center rounded-full text-slate-500 hover:bg-slate-100 hover:text-slate-800"
                              aria-label="Close"
              >
                <X className="w-5 h-5" strokeWidth={1.75} aria-hidden="true" />
              </button>
            </div>

            <p className="text-xs text-slate-600">
              The customer OK&apos;d quotation <strong className="text-slate-900">{quotation.quotationNumber}</strong>. This makes the bill with the same items, rates, dates and place. The bill starts as a Draft until you share, print or mark it as sent.
            </p>

            <div className="space-y-3 text-xs">
              <div className="bg-slate-50 p-3 rounded-xl border border-slate-200 space-y-1">
                <div className="flex justify-between text-slate-600">
                  <span>Customer:</span>
                  <span className="font-semibold text-slate-900">{quotation.customerName}</span>
                </div>
                <div className="flex justify-between text-slate-600">
                  <span>Bill total:</span>
                  <span className="font-mono font-semibold text-slate-900">{formatINR(liveFinancials.grandTotal)}</span>
                </div>
                {advanceRequired > 0 && (
                  <div className="flex justify-between text-slate-600">
                    <span>Advance asked for:</span>
                    <span className="font-mono font-semibold text-emerald-700">{formatINR(advanceRequired)}</span>
                  </div>
                )}
              </div>

              <div>
                <label className="block text-slate-700 font-semibold mb-1" htmlFor="make-bill-advance">
                  Advance paid now (₹)
                </label>
                <NumberInput
                  id="make-bill-advance"
                  min="0"
                  step="0.01"
                  max={liveFinancials.grandTotal}
                  value={advancePaidInput || ""}
                  onChange={(e) => setAdvancePaidInput(Math.max(0, Number(e.target.value) || 0))}
                  placeholder="0.00"
                  className={`w-full border rounded-lg px-3 py-2 text-xs font-mono font-semibold text-slate-900 focus:outline-none focus:ring-1 ${
                    advanceTooBig ? "border-rose-400 focus:ring-rose-500" : "border-slate-300 focus:ring-emerald-500"
                  }`}
                />
                {advanceTooBig ? (
                  <p className="text-xs text-rose-700 font-semibold mt-1" role="alert">
                    The advance cannot be more than the bill total {formatINR(liveFinancials.grandTotal)}.
                  </p>
                ) : (
                  <p className="text-xs text-slate-500 mt-1">Only money the customer has actually paid.</p>
                )}
              </div>

              <div>
                <label className="block text-slate-700 font-semibold mb-1" htmlFor="make-bill-paid-by">Paid by</label>
                <select
                  id="make-bill-paid-by"
                  value={paymentModeInput}
                  onChange={(e) => setPaymentModeInput(e.target.value)}
                  className="w-full border border-slate-300 rounded-lg px-3 py-2 text-xs focus:outline-none focus:ring-1 focus:ring-emerald-500"
                >
                  <option value="CASH">Cash</option>
                  <option value="UPI">UPI / GPay / PhonePe</option>
                  <option value="BANK_TRANSFER">Bank transfer</option>
                  <option value="CHEQUE">Cheque</option>
                </select>
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-2 border-t border-slate-100">
              <button
                type="button"
                onClick={() => setShowConvertModal(false)}
                className="px-4 py-2 text-xs font-semibold text-slate-600 hover:bg-slate-100 rounded-lg transition"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleConfirmConvert}
                disabled={converting || advanceTooBig}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-emerald-600 hover:bg-emerald-700 rounded-lg shadow-xs transition disabled:opacity-50 disabled:cursor-not-allowed"
              >
                {converting ? (
                  <>
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    <span>Making bill entry…</span>
                  </>
                ) : (
                  <>
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    <span>Make bill entry</span>
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Send on WhatsApp: the PDF and a short message, no link */}
      {showWhatsApp && quotation && (
        <WhatsAppSendDialog
          documentType="QUOTATION"
          documentId={quotation.id}
          documentNumber={quotation.quotationNumber}
          customerName={quotation.customerName}
          defaultPhone={quotation.customerPhone}
          onClose={() => setShowWhatsApp(false)}
          onSent={() => {
            if (waitingForOk && quotation.status !== "SENT") setQuotation((prev) => (prev ? { ...prev, status: "SENT" } : prev));
            setHistoryRefreshKey((k) => k + 1);
          }}
        />
      )}

      {/* Revision History Modal */}
      {showHistoryModal && (
        <div className="fixed inset-0 bg-slate-900/60 backdrop-blur-xs flex items-start justify-center p-4 z-50 overflow-y-auto overscroll-contain [&>*]:my-auto">
          <div className="bg-white rounded-2xl max-w-2xl w-full p-6 shadow-xl space-y-4 max-h-[85vh] flex flex-col overflow-hidden animate-in fade-in zoom-in-95 duration-150">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <div className="flex items-center gap-2">
                <History className="w-5 h-5 text-amber-600" />
                <h3 className="text-base font-semibold text-slate-900">
                  Revision History ({quotation.revisionHistory?.length || 0})
                </h3>
              </div>
              <button
                onClick={() => setShowHistoryModal(false)}
                className="w-10 h-10 shrink-0 inline-flex items-center justify-center rounded-full text-slate-500 hover:bg-slate-100 hover:text-slate-800"
                              aria-label="Close"
              >
                <X className="w-5 h-5" strokeWidth={1.75} aria-hidden="true" />
              </button>
            </div>

            <div className="overflow-y-auto space-y-3 pr-1 text-xs">
              {(quotation.revisionHistory || []).map((rev) => (
                <div
                  key={rev.revisionNumber}
                  className="p-4 bg-slate-50 border border-slate-200 rounded-xl space-y-2"
                >
                  <div className="flex items-center justify-between">
                    <span className="font-semibold text-slate-900 text-sm">
                      Rev {rev.revisionNumber}
                    </span>
                    <span className="text-slate-500 font-mono text-xs">
                      {rev.createdAt}
                    </span>
                  </div>
                  {rev.reason && (
                    <div className="text-slate-700 bg-white p-2 rounded border border-slate-100">
                      &quot;{rev.reason}&quot;
                    </div>
                  )}
                  <div className="grid grid-cols-3 gap-2 pt-1 font-mono text-xs text-slate-600">
                    <div>Days: <strong>{rev.rentalDays}</strong></div>
                    <div>Items: <strong>{(rev.items || []).length}</strong></div>
                    <div>Grand Total: <strong className="text-indigo-700">{formatINR(rev.grandTotal)}</strong></div>
                  </div>
                </div>
              ))}
            </div>

            <div className="flex justify-end pt-2 border-t border-slate-100">
              <button
                type="button"
                onClick={() => setShowHistoryModal(false)}
                className="px-4 py-2 text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg transition"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
