"use client";

import React, { useEffect, useState, use } from "react";
import NumberInput from "@/components/ui/NumberInput";
import Link from "next/link";
import {
  ArrowLeft,
  Truck,
  RotateCcw,
  AlertTriangle,
  CheckCircle2,
  Clock,
  Download,
  Share2,
  FileCheck,
  Calendar,
  Lock,
  PlusCircle,
  CreditCard,
  Info,
  ChevronDown,
  XCircle,
  X,
  FileText,
  Trash2,
  Plus,
  Layers,
  Ban,
  MapPin,
  FileSpreadsheet,
  PackageCheck,
  Scale,
  Wallet,
  Printer,
} from "lucide-react";
import { Bill, IncidentChargeStatus } from "@/lib/types";
import { otherChargeLines } from "@/lib/extraCharges";
import { additionsGst, billTaxRatePercent, formatINR } from "@/lib/calculations/financial";
import { useAuth } from "@/lib/auth/AuthContext";
import { DocumentActivityHistory } from "@/components/history/DocumentActivityHistory";
import AttachmentsPanel from "@/components/ui/AttachmentsPanel";
import type { EwayBill } from "@/lib/types/modules";
import BillStepBar, { getBillStepIndex } from "@/components/bill/BillStepBar";
import NextStepCard from "@/components/bill/NextStepCard";
import { invoiceStage, invoiceStageInfo } from "@/lib/books/invoiceStatus";

const todayInIndia = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date());

interface RowState {
  returnedGood: number;
  damaged: number;
  missing: number;
  physicalReturned?: number;
  damageChargeDecision: IncidentChargeStatus;
  damageChargeAmount: number;
  missingChargeDecision: IncidentChargeStatus;
  missingChargeAmount: number;
  damageNotes: string;
  missingNotes: string;
  deliveryLocation: string;
  pickupLocation: string;
  notes: string;
}

/** "07:30" -> "7:30 AM" */
function formatTime12(value: string): string {
  const m = /^(\d{1,2}):(\d{2})/.exec(value);
  if (!m) return value;
  const h = Number(m[1]);
  return `${h % 12 === 0 ? 12 : h % 12}:${m[2]} ${h < 12 ? "AM" : "PM"}`;
}

/** "1 day", "3 days" */
const dayCount = (n: number) => `${n} day${n === 1 ? "" : "s"}`;

/** A payment as the bill API returns it (older rows use "type", newer ones "paymentType"). */
type PaymentRow = {
  id: string;
  paymentDate?: string;
  receiptNumber?: string;
  referenceNumber?: string | null;
  type?: string;
  paymentType?: string;
  paymentMethod?: string;
  amount: number;
  status?: string;
};

/** Plain words for the stored payment codes (shown in the payments list only). */
const PAYMENT_TYPE_LABELS: Record<string, string> = {
  RENTAL_PAYMENT: "Rent",
  ADVANCE: "Advance",
  SECURITY_DEPOSIT: "Security deposit",
  DEPOSIT_REFUND: "Deposit returned",
  DAMAGE_SETTLEMENT: "Damage charges",
};
const PAYMENT_METHOD_LABELS: Record<string, string> = {
  CASH: "Cash",
  UPI: "UPI",
  BANK_TRANSFER: "Bank transfer",
  CHEQUE: "Cheque",
  ONLINE: "Online",
  CARD: "Card",
  OTHER: "Other",
};
const PAYMENT_STATUS_LABELS: Record<string, string> = {
  CONFIRMED: "Received",
  REVERSED: "Taken back",
};

// Shared control styles: readable inputs (40px high, 14px text) and buttons
const inputCls =
  "w-full h-10 bg-white border border-slate-300 rounded-lg px-3 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-700/30 focus:border-blue-700 disabled:bg-slate-50 disabled:text-slate-600";
const labelCls = "block text-sm font-medium text-slate-700 mb-1";
const primaryBtnCls =
  "inline-flex items-center justify-center gap-2 h-11 px-5 rounded-lg bg-blue-700 hover:bg-blue-800 text-white text-base font-medium transition-colors disabled:opacity-60 disabled:cursor-not-allowed";
const secondaryBtnCls =
  "inline-flex items-center justify-center gap-2 h-11 px-5 rounded-lg bg-white hover:bg-slate-50 border border-slate-300 text-slate-800 text-base font-medium transition-colors disabled:opacity-60 disabled:cursor-not-allowed";
// Shown after Send goods; the message then offers the gate pass to print
const GOODS_SENT_MESSAGE = "Goods sent. Stock updated. Print the gate pass and give it to the staff loading the goods.";

const smallBtnCls =
  "inline-flex items-center justify-center gap-1.5 h-10 px-4 rounded-lg bg-white hover:bg-slate-50 border border-slate-300 text-slate-800 text-sm font-medium transition-colors disabled:opacity-60 disabled:cursor-not-allowed";
const cardCls = "bg-white rounded-xl border border-slate-200 p-5 space-y-4";

export default function BillWorkspacePage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const resolvedParams = use(params);
  const billId = resolvedParams.id;
  const { isSuperAdmin, isAdmin, hasPermission, fetchWithAuth } = useAuth();

  const [bill, setBill] = useState<Bill | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [actionSuccess, setActionSuccess] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  // Silent, High-Performance Auto-Save Engine Refs
  const [autoSaveError, setAutoSaveError] = useState<string | null>(null);
  const saveTimeoutRef = React.useRef<NodeJS.Timeout | null>(null);
  const saveVersionRef = React.useRef<number>(0);
  const isSavingRef = React.useRef<boolean>(false);
  const hasPendingChangesRef = React.useRef<boolean>(false);
  const lastSavedPayloadRef = React.useRef<string>("");
  const retryCountRef = React.useRef<number>(0);
  const retryTimeoutRef = React.useRef<NodeJS.Timeout | null>(null);

  // Clean up timers on unmount
  React.useEffect(() => {
    return () => {
      if (saveTimeoutRef.current) {
        clearTimeout(saveTimeoutRef.current);
        saveTimeoutRef.current = null;
      }
      if (retryTimeoutRef.current) {
        clearTimeout(retryTimeoutRef.current);
        retryTimeoutRef.current = null;
      }
    };
  }, []);

  // Return Date, Delivery Location, Event Name
  const [returnDate, setReturnDate] = useState(todayInIndia());
  const [deliveryLocation, setDeliveryLocation] = useState("");
  const [eventName, setEventName] = useState("");
  const [deliveryDate, setDeliveryDate] = useState("");
  const [applyOverdueCharges, setApplyOverdueCharges] = useState(false);

  // Location filter for products table
  const [selectedLocationFilter, setSelectedLocationFilter] = useState("ALL");

  // Ordered bill lines (products and inline document notes)
  const [billLines, setBillLines] = useState<any[]>([]);

  // Compact Inline Table Row States (keyed by item id)
  const [rowStates, setRowStates] = useState<Record<string, RowState>>({});

  // Products reference for adding items

  // Ref to hold live state for debounced auto-save
  const stateRef = React.useRef({
    rowStates,
    returnDate,
    deliveryLocation,
    eventName,
    deliveryDate,
    applyOverdueCharges,
    billLines,
  });

  // True once goods have left on a gate pass. From then on physical return quantities can only be changed through the
  // formal return endpoint, so the autosave must not resend them (the server rejects it).
  const dispatchedRef = React.useRef(false);

  // Keep stateRef up to date
  React.useEffect(() => {
    stateRef.current = {
      rowStates,
      returnDate,
      deliveryLocation,
      eventName,
      deliveryDate,
      applyOverdueCharges,
      billLines,
    };
  }, [rowStates, returnDate, deliveryLocation, eventName, deliveryDate, applyOverdueCharges, billLines]);

  // Inline Amend Panel State
  const [showAmendPanel, setShowAmendPanel] = useState(false);
  const [amendReason, setAmendReason] = useState("");
  const [amendReturnDate, setAmendReturnDate] = useState("");
  const [amendExtraDays, setAmendExtraDays] = useState(0);
  const [amendExtraCharges, setAmendExtraCharges] = useState(0);
  const [amendNotes, setAmendNotes] = useState("");

  // Inline Payment Panel State
  const [showPaymentPanel, setShowPaymentPanel] = useState(false);
  const [paymentAmount, setPaymentAmount] = useState<number>(0);
  const [paymentType, setPaymentType] = useState("RENTAL_PAYMENT");
  const [paymentMethod, setPaymentMethod] = useState("CASH");
  const [paymentDate, setPaymentDate] = useState(todayInIndia());
  const [referenceNumber, setReferenceNumber] = useState("");
  const [paymentNotes, setPaymentNotes] = useState("");

  // Close Bill & Cash Payment Confirmation State
  const [closePaymentInFull, setClosePaymentInFull] = useState(false);
  const [closePaymentMethod, setClosePaymentMethod] = useState("CASH");
  const [closeAmountReceived, setCloseAmountReceived] = useState<number>(0);
  const [closePaymentDate, setClosePaymentDate] = useState(todayInIndia());
  const [closePaymentNotes, setClosePaymentNotes] = useState("");
  const [closureNotes, setClosureNotes] = useState("");

  // Quick WhatsApp Phone State
  const [showWhatsAppInput, setShowWhatsAppInput] = useState(false);
  const [whatsAppPhone, setWhatsAppPhone] = useState("");
  const [historyRefreshKey, setHistoryRefreshKey] = useState(0);

  // Cancel bill dialog
  const [showCancelDialog, setShowCancelDialog] = useState(false);
  const [cancelReasonText, setCancelReasonText] = useState("");
  const [cancelling, setCancelling] = useState(false);
  const [cancelError, setCancelError] = useState<string | null>(null);

  // E-way bills linked to this bill
  const [ewayBills, setEwayBills] = useState<EwayBill[]>([]);
  const [ewayError, setEwayError] = useState<string | null>(null);

  // Section briefly outlined after the "Next step" button scrolls to it
  const [flashSection, setFlashSection] = useState<string | null>(null);

  const fetchBill = async () => {
    try {
      setLoading(true);
      const res = await fetchWithAuth(`/api/bills/${billId}`);
      if (!res.ok) throw new Error("Bill not found");
      const data: Bill = await res.json();
      setBill(data);
      dispatchedRef.current =
        (data.totalDispatched || 0) > 0 || !["ACTIVE", "ISSUED", "DRAFT"].includes(String(data.status));

      if (data.expectedReturnDate) {
        setAmendReturnDate(data.expectedReturnDate);
      }
      // The box is labelled Place of Supply; older bills may only have one of the two columns filled.
      if (data.placeOfSupply || data.deliveryLocation) {
        setDeliveryLocation(data.placeOfSupply || data.deliveryLocation || "");
      }
      if (data.eventName) {
        setEventName(data.eventName);
      }
      if (data.deliveryDate) {
        setDeliveryDate(data.deliveryDate);
      }
      if (data.customerPhone) {
        setWhatsAppPhone(data.customerPhone);
      }
      if (data.balanceDue > 0) {
        setPaymentAmount(data.balanceDue);
        setCloseAmountReceived(data.balanceDue);
      } else {
        setPaymentAmount(0);
        setCloseAmountReceived(0);
      }

      // Populate bill lines preserving document notes and products
      const branchesList = data.branches || [];
      const flat = (data.documentLines && data.documentLines.length > 0)
        ? data.documentLines
        : branchesList.length > 0
        ? branchesList.flatMap((b: any) => b.items || [])
        : data.items || [];

      setBillLines(flat);

      // Populate row states for all items
      const initialStates: Record<string, RowState> = {};
      flat.forEach((item: any) => {
        const damageInc = data.incidents?.find(
          (inc) => inc.productId === item.productId && inc.type === "DAMAGED"
        );
        const missingInc = data.incidents?.find(
          (inc) => inc.productId === item.productId && inc.type === "MISSING"
        );

        const dispatchedQty = Math.max(0, Number(item.quantity || item.dispatchedQuantity || 0));
        let damagedQty = Math.max(0, Number(item.quantityDamaged ?? (damageInc?.quantityAffected || 0)));
        let missingQty = Math.max(0, Number(item.quantityMissing ?? (missingInc?.quantityAffected || 0)));

        // Never allow negative quantities or total of damaged + missing greater than dispatched quantity
        if (damagedQty + missingQty > dispatchedQty) {
          damagedQty = Math.min(dispatchedQty, damagedQty);
          missingQty = Math.max(0, dispatchedQty - damagedQty);
        }

        // Formula: Returned Good = Dispatched Quantity − Damaged Quantity − Missing Quantity
        const calculatedReturnedGood = item.entryType === "note" ? 0 : Math.max(0, dispatchedQty - damagedQty - missingQty);

        const damageDecision: IncidentChargeStatus =
          item.damageChargeDecision ||
          damageInc?.chargeApprovalStatus ||
          (item.chargeDecision && damagedQty > 0 ? item.chargeDecision : damagedQty > 0 ? "PENDING_DECISION" : "NO_CHARGE");

        const damageAmount =
          item.damageChargeAmount !== undefined
            ? item.damageChargeAmount
            : damageInc?.finalApprovedCharge || damageInc?.proposedCharge || (damagedQty > 0 ? item.chargeAmount || 0 : 0);

        const missingDecision: IncidentChargeStatus =
          item.missingChargeDecision ||
          missingInc?.chargeApprovalStatus ||
          (item.chargeDecision && missingQty > 0 ? item.chargeDecision : missingQty > 0 ? "PENDING_DECISION" : "NO_CHARGE");

        const missingAmount =
          item.missingChargeAmount !== undefined
            ? item.missingChargeAmount
            : missingInc?.finalApprovedCharge || missingInc?.proposedCharge || (missingQty > 0 ? item.chargeAmount || 0 : 0);

        initialStates[item.id] = {
          returnedGood: calculatedReturnedGood,
          damaged: damagedQty,
          missing: missingQty,
          physicalReturned: calculatedReturnedGood + damagedQty,
          damageChargeDecision: damageDecision,
          damageChargeAmount: damageAmount,
          missingChargeDecision: missingDecision,
          missingChargeAmount: missingAmount,
          damageNotes: item.damageNotes || damageInc?.description || "",
          missingNotes: item.missingNotes || missingInc?.description || "",
          deliveryLocation: item.deliveryLocation || data.deliveryLocation || "",
          pickupLocation: item.pickupLocation || item.deliveryLocation || data.deliveryLocation || "",
          notes: item.notes || item.text || "",
        };
      });
      setRowStates(initialStates);
      stateRef.current.rowStates = initialStates;
      stateRef.current.billLines = flat;
      stateRef.current.returnDate = todayInIndia();
      stateRef.current.deliveryLocation = data.placeOfSupply || data.deliveryLocation || "";
      stateRef.current.eventName = data.eventName || "";
      stateRef.current.deliveryDate = data.deliveryDate || "";

      // Initialize snapshot baseline to prevent redundant saves on initial load
      const initialItemsPayload = flat.map((it, idx) => {
        const state = initialStates[it.id] || {
          returnedGood: 0,
          damaged: 0,
          missing: 0,
          physicalReturned: 0,
          damageChargeDecision: "NO_CHARGE",
          damageChargeAmount: 0,
          missingChargeDecision: "NO_CHARGE",
          missingChargeAmount: 0,
          damageNotes: "",
          missingNotes: "",
          deliveryLocation: it.deliveryLocation || "",
          pickupLocation: it.pickupLocation || it.deliveryLocation || "",
          notes: it.notes || it.text || "",
        };
        return {
          id: it.id,
          entryType: it.entryType || (it.productId ? "product" : "note"),
          position: idx + 1,
          productId: it.entryType === "note" ? undefined : it.productId,
          itemName: it.itemName,
          text: it.entryType === "note" ? (state.notes || it.text || it.itemName) : undefined,
          quantity: it.entryType === "note" ? 0 : it.quantity,
          days: it.entryType === "note" ? 0 : it.days,
          unitPrice: it.entryType === "note" ? 0 : it.unitPrice,
          amount: it.entryType === "note" ? 0 : it.amount,
          // Return counts are only changed by "Save returned goods"; the autosave sends back what was loaded
          quantityPhysicallyReturned: it.entryType === "note" ? 0 : it.quantityPhysicallyReturned ?? 0,
          quantityReturnedGood: it.entryType === "note" ? 0 : it.quantityReturnedGood ?? 0,
          quantityDamaged: it.entryType === "note" ? 0 : it.quantityDamaged ?? 0,
          quantityMissing: it.entryType === "note" ? 0 : it.quantityMissing ?? 0,
          damageChargeDecision: state.damageChargeDecision,
          damageChargeAmount: state.damageChargeAmount,
          missingChargeDecision: state.missingChargeDecision,
          missingChargeAmount: state.missingChargeAmount,
          damageNotes: state.damageNotes || state.notes || "",
          missingNotes: state.missingNotes || state.notes || "",
          deliveryLocation: state.deliveryLocation || it.deliveryLocation || "",
          pickupLocation: state.pickupLocation || state.deliveryLocation || "",
          notes: state.notes || "",
        };
      });

      lastSavedPayloadRef.current = JSON.stringify({
        deliveryLocation: stateRef.current.deliveryLocation,
        eventName: stateRef.current.eventName,
        deliveryDate: stateRef.current.deliveryDate,
        applyOverdueCharges: false,
        items: initialItemsPayload,
        documentLines: initialItemsPayload,
      });
    } catch (err: any) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    let ignore = false;
    fetch(`/api/eway-bills?billId=${encodeURIComponent(billId)}`, { credentials: "include" })
      .then(async (res) => {
        const data = await res.json().catch(() => null);
        if (ignore) return;
        if (!res.ok) {
          setEwayError(res.status === 403 ? "You do not have access to e-way bills." : data?.error || "Could not load e-way bills.");
          return;
        }
        setEwayBills(Array.isArray(data) ? data : []);
      })
      .catch(() => !ignore && setEwayError("Could not load e-way bills."));
    return () => {
      ignore = true;
    };
  }, [billId]);

  const hashScrolled = React.useRef(false);
  useEffect(() => {
    if (loading || !bill || hashScrolled.current) return;
    hashScrolled.current = true;
    const hash = window.location.hash.slice(1);
    const target = hash ? document.getElementById(hash) : null;
    if (target) {
      // Sections under "More options" sit inside a closed <details>; open it so the link lands on something visible
      const folded = target.closest("details");
      if (folded && !folded.open) folded.open = true;
      target.scrollIntoView({ behavior: "smooth", block: "start" });
    }
  }, [loading, bill?.id]); // eslint-disable-line react-hooks/exhaustive-deps


  useEffect(() => {
    fetchBill();
  }, [billId]);

  if (loading) {
    return (
      <div className="max-w-[1600px] mx-auto p-8 text-center text-base text-slate-600">
        Loading bill…
      </div>
    );
  }

  if (error || !bill) {
    return (
      <div className="max-w-[1600px] mx-auto p-8 space-y-4">
        <div className="p-4 bg-rose-50 border border-rose-200 text-rose-700 rounded-xl text-sm">
          {error === "Bill not found" || !error ? "This bill could not be found." : error}
        </div>
        <Link
          href="/bills"
          className="inline-flex items-center gap-2 text-sm font-medium text-blue-700 hover:underline"
        >
          <ArrowLeft className="w-4 h-4" /> Back to bills
        </Link>
      </div>
    );
  }

  const productLines = billLines.filter((l) => l.entryType !== "note");
  // A cancelled bill is read-only, like a closed one
  const isCancelled = bill.status === "CANCELLED";
  const isLocked = bill.status === "CLOSED" || isCancelled;
  const depositHeld = Math.max(0, Number(bill.securityDepositHeld || 0));
  const canCancelBill =
    (isSuperAdmin || hasPermission("bills:amend") || hasPermission("bills:close")) &&
    !["CANCELLED", "CLOSED", "SETTLED", "PAID"].includes(String(bill.status));
  const canEditAttachments =
    (isSuperAdmin || hasPermission("bills:amend") || hasPermission("bills:create") || hasPermission("dispatch:manage")) && !isCancelled;
  const canRecordReturn =
    ((bill.totalDispatched || 0) > 0 || !["ACTIVE", "ISSUED", "DRAFT"].includes(String(bill.status))) &&
    bill.status !== "CLOSED" &&
    bill.status !== "CANCELLED";
  // A bill that has not been dispatched yet has nothing dispatched or returned, whatever the pre-filled return fields say
  // A cancelled bill was never dispatched (cancelling is refused once goods go out)
  const isUndispatched = !bill.totalDispatched && (bill.status === "ACTIVE" || bill.status === "ISSUED" || bill.status === "CANCELLED");
  const totalDispatched = isUndispatched ? 0 : bill.totalDispatched || productLines.reduce((acc, it) => acc + (it.quantity || 0), 0);

  // Live row calculations
  let liveGood = 0;
  let liveDamaged = 0;
  let liveMissing = 0;
  let liveDamageCharges = 0;
  let liveMissingCharges = 0;

  productLines.forEach((it) => {
    const state = rowStates[it.id];
    if (state) {
      liveGood += state.returnedGood || 0;
      liveDamaged += state.damaged || 0;
      liveMissing += state.missing || 0;
      if (state.damageChargeDecision === "ADD_CHARGE") {
        liveDamageCharges += state.damageChargeAmount || 0;
      }
      if (state.missingChargeDecision === "ADD_CHARGE") {
        liveMissingCharges += state.missingChargeAmount || 0;
      }
    }
  });

  const totalAccounted = isUndispatched ? 0 : liveGood + liveDamaged + liveMissing;

  // Check if any product row has pending decisions
  const hasPendingDecisions = productLines.some((it) => {
    const state = rowStates[it.id];
    if (!state) return false;
    // "Charge customer" without an amount is not decided yet
    const open = (decision: IncidentChargeStatus, amount: number) =>
      decision === "PENDING_DECISION" || (decision === "ADD_CHARGE" && !(Number(amount) > 0));
    return (
      (state.damaged > 0 && open(state.damageChargeDecision, state.damageChargeAmount)) ||
      (state.missing > 0 && open(state.missingChargeDecision, state.missingChargeAmount))
    );
  });

  // Unique delivery locations across all items for filtering
  const uniqueLocations = Array.from(
    new Set(
      billLines
        .map((it) => (rowStates[it.id]?.deliveryLocation || it.deliveryLocation || "").trim())
        .filter(Boolean)
    )
  );

  const displayedLines =
    selectedLocationFilter === "ALL"
      ? billLines
      : billLines.filter(
          (it) =>
            it.entryType === "note" ||
            (rowStates[it.id]?.deliveryLocation || it.deliveryLocation || "Unassigned").trim() ===
              selectedLocationFilter
        );

  // Status badges: same words and colours as src/lib/statusLabels (bills list)
  const badgeCls = "inline-flex items-center gap-1 px-2.5 py-1 rounded-full border text-sm font-medium";
  const getOperationalStatusBadge = (status: string) => {
    switch (status) {
      case "DRAFT":
        return <span className={`${badgeCls} bg-slate-100 text-slate-700 border-slate-200`}>Draft</span>;
      case "ACTIVE":
      case "ISSUED":
        return <span className={`${badgeCls} bg-blue-50 text-blue-800 border-blue-200`}>Booked</span>;
      case "OUT_ON_RENT":
        return <span className={`${badgeCls} bg-amber-50 text-amber-800 border-amber-200`}><Truck className="w-4 h-4" aria-hidden="true" /> Goods out</span>;
      case "PARTIALLY_RETURNED":
        return <span className={`${badgeCls} bg-amber-50 text-amber-800 border-amber-200`}><RotateCcw className="w-4 h-4" aria-hidden="true" /> Part returned</span>;
      case "RETURN_INSPECTION":
        return <span className={`${badgeCls} bg-orange-50 text-orange-800 border-orange-200`}><Clock className="w-4 h-4" aria-hidden="true" /> Damage check</span>;
      case "PENDING_SETTLEMENT":
        return <span className={`${badgeCls} bg-orange-50 text-orange-800 border-orange-200`}><Wallet className="w-4 h-4" aria-hidden="true" /> Waiting for payment</span>;
      case "CLOSED":
      case "SETTLED":
      case "PAID":
        return <span className={`${badgeCls} bg-emerald-50 text-emerald-700 border-emerald-200`}><CheckCircle2 className="w-4 h-4" aria-hidden="true" /> Finished</span>;
      case "CANCELLED":
        return <span className={`${badgeCls} bg-rose-50 text-rose-700 border-rose-200`}>Cancelled</span>;
      default:
        return <span className={`${badgeCls} bg-slate-100 text-slate-700 border-slate-200`}>{status}</span>;
    }
  };

  // Silent, High-Performance Debounced Auto-Save Engine
  const triggerAutoSave = (immediate = false) => {
    if (!bill || isLocked) return;
    if (saveTimeoutRef.current) {
      clearTimeout(saveTimeoutRef.current);
      saveTimeoutRef.current = null;
    }
    if (immediate) {
      performAutoSave();
    } else {
      saveTimeoutRef.current = setTimeout(() => {
        performAutoSave();
      }, 500); // 500ms debounce
    }
  };

  const performAutoSave = async () => {
    if (!bill || isLocked) return;

    // Concurrency Lock: only one save in flight per bill at any time
    if (isSavingRef.current) {
      hasPendingChangesRef.current = true;
      return;
    }

    const cur = stateRef.current;
    const itemsPayload = cur.billLines.map((it, idx) => {
      const state = cur.rowStates[it.id] || {
        returnedGood: it.quantityReturnedGood ?? 0,
        damaged: it.quantityDamaged ?? 0,
        missing: it.quantityMissing ?? 0,
        physicalReturned: it.quantityPhysicallyReturned,
        damageChargeDecision: "NO_CHARGE",
        damageChargeAmount: 0,
        missingChargeDecision: "NO_CHARGE",
        missingChargeAmount: 0,
        damageNotes: "",
        missingNotes: "",
        deliveryLocation: it.deliveryLocation || "",
        pickupLocation: it.pickupLocation || it.deliveryLocation || "",
        notes: it.notes || it.text || "",
      };
      return {
        id: it.id,
        entryType: it.entryType || (it.productId ? "product" : "note"),
        position: idx + 1,
        productId: it.entryType === "note" ? undefined : it.productId,
        itemName: it.entryType === "note" ? (state.notes || it.text || it.itemName) : it.itemName,
        text: it.entryType === "note" ? (state.notes || it.text || it.itemName) : undefined,
        quantity: it.entryType === "note" ? 0 : it.quantity,
        days: it.entryType === "note" ? 0 : it.days,
        unitPrice: it.entryType === "note" ? 0 : it.unitPrice,
        amount: it.entryType === "note" ? 0 : it.amount,
        // Return counts are only changed by "Save returned goods" (before the goods went out this used to
        // mark every piece as returned and add stock); the autosave sends back what was loaded
        quantityPhysicallyReturned: it.entryType === "note" ? 0 : it.quantityPhysicallyReturned ?? 0,
        quantityReturnedGood: it.entryType === "note" ? 0 : it.quantityReturnedGood ?? 0,
        quantityDamaged: it.entryType === "note" ? 0 : it.quantityDamaged ?? 0,
        quantityMissing: it.entryType === "note" ? 0 : it.quantityMissing ?? 0,
        damageChargeDecision: state.damageChargeDecision,
        damageChargeAmount: state.damageChargeAmount,
        missingChargeDecision: state.missingChargeDecision,
        missingChargeAmount: state.missingChargeAmount,
        damageNotes: state.damageNotes || state.notes || "",
        missingNotes: state.missingNotes || state.notes || "",
        deliveryLocation: state.deliveryLocation || it.deliveryLocation || "",
        pickupLocation: state.pickupLocation || state.deliveryLocation || "",
        notes: state.notes || "",
      };
    });

    const payload = {
      deliveryLocation: cur.deliveryLocation,
      eventName: cur.eventName,
      deliveryDate: cur.deliveryDate,
      applyOverdueCharges: cur.applyOverdueCharges,
      items: itemsPayload,
      documentLines: itemsPayload,
    };

    const payloadStr = JSON.stringify(payload);
    // Dirty check: skip save if identical to last confirmed save and no queued pending changes
    if (payloadStr === lastSavedPayloadRef.current && !hasPendingChangesRef.current) {
      return;
    }

    isSavingRef.current = true;
    const version = ++saveVersionRef.current;

    try {
      const res = await fetchWithAuth(`/api/bills/${bill.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: payloadStr,
      });

      const data = await res.json();
      if (!res.ok) throw new Error(data.error || `Save failed (error ${res.status})`);

      // Persisted and confirmed
      lastSavedPayloadRef.current = payloadStr;
      retryCountRef.current = 0;
      setAutoSaveError(null);
      setHistoryRefreshKey((k) => k + 1);

      // Only update metadata financials if this is still the newest version
      if (version === saveVersionRef.current) {
        setBill((prev) =>
          prev
            ? {
                ...prev,
                grandTotal: data.bill?.grandTotal ?? prev.grandTotal,
                balanceDue: data.bill?.balanceDue ?? prev.balanceDue,
                amountPaid: data.bill?.amountPaid ?? prev.amountPaid,
                status: data.bill?.status ?? prev.status,
                approvedDamageCharges: data.bill?.approvedDamageCharges ?? prev.approvedDamageCharges,
                approvedMissingCharges: data.bill?.approvedMissingCharges ?? prev.approvedMissingCharges,
                totalReturnedGood: data.bill?.totalReturnedGood ?? prev.totalReturnedGood,
                totalDamaged: data.bill?.totalDamaged ?? prev.totalDamaged,
                totalMissing: data.bill?.totalMissing ?? prev.totalMissing,
              }
            : data.bill
        );
      }
    } catch (err: any) {
      console.warn("[Autosave] Transient save error:", err.message);
      // Auto-retry transient failures (up to 2 retries with backoff)
      if (retryCountRef.current < 2) {
        retryCountRef.current++;
        if (retryTimeoutRef.current) clearTimeout(retryTimeoutRef.current);
        retryTimeoutRef.current = setTimeout(() => {
          performAutoSave();
        }, 1000);
      } else {
        setAutoSaveError(err.message || "Could not reach the server");
      }
    } finally {
      isSavingRef.current = false;
      // If user typed/edited during this save request, process queued changes immediately
      if (hasPendingChangesRef.current) {
        hasPendingChangesRef.current = false;
        performAutoSave();
      }
    }
  };

  // Formula: Returned Good = Dispatched Quantity − Damaged Quantity − Missing Quantity
  const updateRowState = (
    itemId: string,
    updates: Partial<RowState>,
    immediate = false
  ) => {
    setRowStates((prev) => {
      const current = prev[itemId] || {
        returnedGood: 0,
        damaged: 0,
        missing: 0,
        damageChargeDecision: "NO_CHARGE",
        damageChargeAmount: 0,
        missingChargeDecision: "NO_CHARGE",
        missingChargeAmount: 0,
        damageNotes: "",
        missingNotes: "",
        deliveryLocation: "",
        pickupLocation: "",
        notes: "",
      };

      const line = (stateRef.current.billLines || []).find((l: any) => l.id === itemId);
      const dispatched = Math.max(0, Number(line?.quantity || 0));

      let nextDamaged = updates.damaged !== undefined ? Math.max(0, Number(updates.damaged)) : (current.damaged || 0);
      let nextMissing = updates.missing !== undefined ? Math.max(0, Number(updates.missing)) : (current.missing || 0);

      // Never allow negative quantities or total of damaged + missing greater than dispatched
      if (updates.damaged !== undefined) {
        if (nextDamaged + nextMissing > dispatched) {
          nextDamaged = Math.max(0, dispatched - nextMissing);
        }
      }
      if (updates.missing !== undefined) {
        if (nextDamaged + nextMissing > dispatched) {
          nextMissing = Math.max(0, dispatched - nextDamaged);
        }
      }

      // Automatically calculate: Returned Good = Dispatched Quantity − Damaged Quantity − Missing Quantity
      const returnedGood = Math.max(0, dispatched - nextDamaged - nextMissing);
      const physicalReturned = returnedGood + nextDamaged;

      const next: RowState = {
        ...current,
        ...updates,
        damaged: nextDamaged,
        missing: nextMissing,
        returnedGood,
        physicalReturned,
      };

      const nextMap = { ...prev, [itemId]: next };
      stateRef.current.rowStates = nextMap;
      return nextMap;
    });

    triggerAutoSave(immediate);
  };

  // Line additions for open bill
  const handleAddBillNote = () => {
    if (!bill || isLocked) return;
    const newNote = {
      id: `note-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      entryType: "note",
      position: billLines.length + 1,
      text: "",
      itemName: "Note",
      quantity: 0,
      days: 0,
      unitPrice: 0,
      amount: 0,
    };
    setBillLines((prev) => [...prev, newNote]);
    updateRowState(newNote.id, { notes: "" }, true);
  };

  const handleRemoveBillLine = (lineId: string) => {
    if (!bill || isLocked) return;
    setBillLines((prev) => prev.filter((l) => l.id !== lineId));
    triggerAutoSave(true);
  };

  // AMEND OPEN RENTAL BILL (Authorized Workflow Preserved)
  const handleAmendBill = async () => {
    if (!amendReason.trim()) {
      setActionError("Please write why you are changing this bill.");
      return;
    }

    setActionError(null);
    setActionSuccess(null);
    setSubmitting(true);

    try {
      const res = await fetchWithAuth(`/api/bills/${bill.id}/amend`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          reason: amendReason,
          newExpectedReturnDate: amendReturnDate || undefined,
          additionalRentalDays: amendExtraDays,
          additionalCharges: amendExtraCharges,
          notes: amendNotes,
        }),
      });

      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "The bill could not be changed.");

      setActionSuccess(`Bill ${bill.billNumber} changed.`);
      setShowAmendPanel(false);
      setAmendReason("");
      setAmendExtraDays(0);
      setAmendExtraCharges(0);
      setAmendNotes("");
      fetchBill();
    } catch (e: any) {
      setActionError(e.message);
    } finally {
      setSubmitting(false);
    }
  };

  // RECORD PAYMENT (Authorized Workflow Preserved)
  const handleCancelBill = async () => {
    if (!bill) return;
    const reason = cancelReasonText.trim();
    if (reason.length < 3) {
      setCancelError("Please write why this bill is being cancelled.");
      return;
    }
    setCancelling(true);
    setCancelError(null);
    try {
      const res = await fetchWithAuth(`/api/bills/${bill.id}/cancel`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ reason }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "The bill could not be cancelled.");
      setShowCancelDialog(false);
      setCancelReasonText("");
      await fetchBill();
      setActionSuccess(data.message || `Bill ${bill.billNumber} cancelled.`);
      setHistoryRefreshKey((k) => k + 1);
    } catch (err: any) {
      setCancelError(err.message);
    } finally {
      setCancelling(false);
    }
  };

  const handleRecordPayment = async () => {
    if (!paymentAmount || paymentAmount <= 0) {
      setActionError("Please type the amount received.");
      return;
    }

    setActionError(null);
    setActionSuccess(null);
    setSubmitting(true);

    try {
      const res = await fetchWithAuth(`/api/bills/${bill.id}/payments`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          amount: paymentAmount,
          paymentType,
          paymentMethod,
          paymentDate,
          referenceNumber,
          notes: paymentNotes,
        }),
      });

      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "The payment could not be saved.");

      setActionSuccess(
        paymentType === "DEPOSIT_REFUND"
          ? `Deposit of ${formatINR(paymentAmount)} given back. Saved.`
          : `Payment of ${formatINR(paymentAmount)} saved.`
      );
      if (paymentType === "DEPOSIT_REFUND") setPaymentType("RENTAL_PAYMENT");
      setShowPaymentPanel(false);
      setReferenceNumber("");
      setPaymentNotes("");
      fetchBill();
    } catch (e: any) {
      setActionError(e.message);
    } finally {
      setSubmitting(false);
    }
  };

  // TAKE BACK A PAYMENT typed wrongly (owner / admin only)
  const handleReversePayment = async (paymentId: string, label: string) => {
    const reason = window.prompt(`Take back ${label}? It stays on record as "taken back" and the balance goes up again.\n\nWhy? (for example: typed wrong amount)`);
    if (reason === null) return;
    if (!reason.trim()) {
      setActionError("Please write why the payment is being taken back.");
      return;
    }
    setActionError(null);
    setActionSuccess(null);
    setSubmitting(true);
    try {
      const res = await fetchWithAuth(`/api/payments/${paymentId}/reverse`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ reason: reason.trim() }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "The payment could not be taken back.");
      setActionSuccess(`${label} taken back. The balance is updated.`);
      fetchBill();
    } catch (e: any) {
      setActionError(e.message);
    } finally {
      setSubmitting(false);
    }
  };

  // CLOSE BILL (Authorized Workflow Preserved)
  const handleCloseBill = async () => {
    setActionError(null);
    setActionSuccess(null);

    if (hasPendingDecisions) {
      setActionError("Decide the damage charges first. For each damaged or missing item, choose Charge customer or No charge.");
      return;
    }

    if (bill.balanceDue > 0 && !closePaymentInFull) {
      setActionError(
        `The customer still has to pay ${formatINR(bill.balanceDue)}. Take the payment first, or tick "Customer paid the full balance now".`
      );
      return;
    }

    if (closePaymentInFull && bill.balanceDue > 0) {
      if (!closeAmountReceived || closeAmountReceived < bill.balanceDue) {
        setActionError(
          `The amount received (${formatINR(closeAmountReceived)}) is less than the balance to pay (${formatINR(bill.balanceDue)}).`
        );
        return;
      }
    }

    if (!confirm(`Finish bill ${bill.billNumber}? After this the bill is locked and cannot be changed.`)) {
      return;
    }

    setSubmitting(true);

    try {
      const res = await fetchWithAuth(`/api/bills/${bill.id}/close`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          paymentReceivedInFull: closePaymentInFull,
          paymentMethod: closePaymentMethod,
          amountReceived: closeAmountReceived,
          paymentDate: closePaymentDate,
          paymentNotes: closePaymentNotes,
          notes: closureNotes,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "The bill could not be finished.");
      setActionSuccess(`Bill ${bill.billNumber} is finished.`);
      setClosePaymentInFull(false);
      fetchBill();
    } catch (e: any) {
      setActionError(e.message);
    } finally {
      setSubmitting(false);
    }
  };

  // REOPEN RENTAL BILL (Authorized Workflow)
  const handleReopenBill = async () => {
    const reason = prompt("Why are you opening this finished bill again?");
    if (!reason || !reason.trim()) return;

    setSubmitting(true);
    setActionError(null);
    setActionSuccess(null);
    try {
      const res = await fetchWithAuth(`/api/bills/${bill.id}/reopen`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ reason }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "The bill could not be opened again.");
      setActionSuccess(`Bill ${bill.billNumber} is open again.`);
      fetchBill();
    } catch (e: any) {
      setActionError(e.message);
    } finally {
      setSubmitting(false);
    }
  };

  // Dispatch Action
  const handleDispatch = async () => {
    if (!confirm("Send the goods to the customer now? The stock count will go down.")) return;
    setSubmitting(true);
    try {
      const res = await fetch(`/api/bills/${bill.id}/dispatch`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({}),
      });
      const data = await res.json();
      if (data.success) {
        setActionSuccess(GOODS_SENT_MESSAGE);
        fetchBill();
      } else {
        setActionError(data.error || "The goods could not be sent.");
      }
    } catch (e: any) {
      setActionError(e.message);
    } finally {
      setSubmitting(false);
    }
  };

  // Record Return: sends only the NEW units (entered minus already recorded) to the formal return endpoint
  const handleRecordReturn = async () => {
    if (!bill) return;
    setActionError(null);
    setActionSuccess(null);
    setSubmitting(true);
    try {
      const gpRes = await fetchWithAuth(`/api/operations/gate-passes?billId=${encodeURIComponent(bill.id)}`);
      const gpData = await gpRes.json();
      const gatePasses = (Array.isArray(gpData) ? gpData : gpData.gatePasses || []).filter((g: any) => g.billId === bill.id);
      const gpItems: any[] = gatePasses.flatMap((g: any) => g.items || []);
      if (gpItems.length === 0) throw new Error("No goods have been sent on this bill yet. Send goods first.");

      // Pieces still out on each gate pass line
      const num = (v: unknown) => Math.max(0, Number(v) || 0);
      const left = new Map<string, number>(
        gpItems.map((g) => [g.id, Math.max(0, num(g.quantityDispatched) - num(g.quantityReturned) - num(g.quantityDamaged) - num(g.quantityMissing))])
      );
      // One save per gate pass (the server keeps each return to one gate pass)
      const byGatePass = new Map<string, any[]>();
      for (const line of billLines) {
        if (line.entryType === "note" || !line.productId) continue;
        const st = rowStates[line.id];
        if (!st) continue;
        const need = {
          good: Math.max(0, (st.returnedGood || 0) - (line.quantityReturnedGood ?? 0)),
          damaged: Math.max(0, (st.damaged || 0) - (line.quantityDamaged ?? 0)),
          missing: Math.max(0, (st.missing || 0) - (line.quantityMissing ?? 0)),
        };
        if (need.good + need.damaged + need.missing === 0) continue;
        const candidates = gpItems.filter((g) => g.productId === line.productId && (left.get(g.id) || 0) > 0);
        if (candidates.length === 0) throw new Error(`All "${line.itemName}" pieces sent on this bill are already back.`);
        for (const g of candidates) {
          let room = left.get(g.id) || 0;
          const take = (k: keyof typeof need) => {
            const t = Math.min(room, need[k]);
            need[k] -= t;
            room -= t;
            return t;
          };
          const damagedQuantity = take("damaged");
          const missingQuantity = take("missing");
          const goodQuantity = take("good");
          if (goodQuantity + damagedQuantity + missingQuantity === 0) continue;
          left.set(g.id, room);
          const list = byGatePass.get(g.gatePassId) || [];
          list.push({
            gatePassItemId: g.id,
            productId: line.productId,
            itemName: line.itemName,
            goodQuantity,
            damagedQuantity,
            missingQuantity,
            damageNotes: st.damageNotes || "",
            missingNotes: st.missingNotes || "",
          });
          byGatePass.set(g.gatePassId, list);
        }
        if (need.good + need.damaged + need.missing > 0) {
          throw new Error(`"${line.itemName}": that is more pieces than are still out. Check the numbers.`);
        }
      }
      const items = [...byGatePass.values()].flat();
      if (items.length === 0) throw new Error("Nothing new to save. Type any damaged or missing pieces first. The rest are counted as good.");

      for (const [gatePassId, gpLines] of byGatePass) {
        const res = await fetchWithAuth(`/api/bills/${bill.id}/returns`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ returnDate: stateRef.current.returnDate || todayInIndia(), gatePassId, items: gpLines }),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.error || `Returned goods could not be saved (error ${res.status}).`);
      }
      setActionSuccess(
        items.some((it) => it.damagedQuantity + it.missingQuantity > 0)
          ? "Returned goods saved. Stock updated. Now decide the damage charges."
          : "Returned goods saved. Stock updated."
      );
      await fetchBill();
      setHistoryRefreshKey((k) => k + 1);
    } catch (e: any) {
      setActionError(e.message || "Returned goods could not be saved.");
    } finally {
      setSubmitting(false);
    }
  };

  // WhatsApp Share Action
  // A bill is a Draft until it is shared, printed, downloaded or marked as sent.
  const markSent = async () => {
    if (!bill || bill.sentAt || bill.status === "CANCELLED") return;
    try {
      const res = await fetch(`/api/bills/${bill.id}/sent`, { method: "POST", credentials: "include" });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.sentAt) setBill((prev) => (prev ? { ...prev, sentAt: data.sentAt } : prev));
    } catch {
      // Not worth stopping the print or download for.
    }
  };

  const handleWhatsAppShare = async () => {
    if (!whatsAppPhone) {
      setActionError("Please type the customer's WhatsApp number.");
      return;
    }
    try {
      const res = await fetch("/api/whatsapp/share", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          documentType: "BILL",
          documentId: bill.id,
          phone: whatsAppPhone,
        }),
      });
      const data = await res.json();
      if (data.handoffUrl) {
        window.open(data.handoffUrl, "_blank");
        setShowWhatsAppInput(false);
        if (!bill.sentAt) setBill((prev) => (prev ? { ...prev, sentAt: new Date().toISOString() } : prev));
      } else {
        setActionError(data.error || "Could not open WhatsApp. Please try again.");
      }
    } catch (e: any) {
      setActionError(e.message);
    }
  };

  // ---------- Where the bill is, and what to do next ----------
  const stepIndex = getBillStepIndex(String(bill.status));
  const isFinished = stepIndex === 4;
  // Goods have gone out at some point, so the "Goods returned" section is worth showing (read-only once finished)
  const returnsRelevant =
    (bill.totalDispatched || 0) > 0 || !["ACTIVE", "ISSUED", "DRAFT", "CANCELLED"].includes(String(bill.status));
  // The "Finish bill" form sits in the main flow once the goods are back; before that it is kept under "More options"
  const finishInMain = !isLocked && !isFinished && stepIndex >= 2;
  const canReopen = isSuperAdmin || isAdmin;
  // Taking back a wrongly typed payment is for the owner / admin, and not on a cancelled bill
  const canTakeBack = (isSuperAdmin || isAdmin) && !isCancelled;

  const stepHint =
    bill.status === "PARTIALLY_RETURNED"
      ? "Some goods back"
      : bill.status === "RETURN_INSPECTION"
      ? "Damage check pending"
      : stepIndex === 3
      ? bill.balanceDue > 0
        ? `${formatINR(bill.balanceDue)} to pay`
        : "Fully paid"
      : undefined;

  const goToSection = (id: string) => {
    document.getElementById(id)?.scrollIntoView({ behavior: "smooth", block: "start" });
    setFlashSection(id);
    window.setTimeout(() => setFlashSection((cur) => (cur === id ? null : cur)), 1800);
  };
  const flashCls = (id: string) => (flashSection === id ? "ring-2 ring-blue-700 ring-offset-2" : "");

  // Gate pass (staff copy, no rates) exists once goods have been sent
  const goodsSent =
    (bill.totalDispatched || 0) > 0 ||
    ["OUT_ON_RENT", "PARTIALLY_RETURNED", "RETURN_INSPECTION", "PENDING_SETTLEMENT", "CLOSED", "SETTLED", "PAID"].includes(bill.status);
  const gatePassHref = `/api/documents/bill/${bill.id}/gate-pass`;
  // A bill with goods on it can only be finished after the goods were sent (the server checks this too)
  const hasGoodsLines = (bill.branches || []).some((b) =>
    (b.items || []).some((it) => (it.entryType || "product") !== "note" && it.productId && Number(it.quantity || 0) > 0)
  );
  const canFinishEarly = goodsSent || !hasGoodsLines;

  // One main action for the current step. Each runs the same handler, with the same enabled/disabled rule, as before.
  type NextKind = "send" | "returns" | "decide" | "pay" | "finish";
  let nextStep: { title: string; text: string; done?: boolean; kind?: NextKind } | null = null;
  if (isCancelled) {
    nextStep = null;
  } else if (isFinished) {
    nextStep = {
      title: "This bill is finished",
      text: "Nothing more to do. You can still print the bill or send it on WhatsApp.",
      done: true,
    };
  } else if (bill.status === "DRAFT") {
    nextStep = {
      title: "Draft bill",
      text: "This bill is still a draft. Goods can be sent once it is booked.",
    };
  } else if (bill.status === "ISSUED" || bill.status === "ACTIVE") {
    nextStep = {
      title: "Send goods",
      text: "The booking is ready. When the goods leave the godown, press Send goods. The stock count will go down.",
      kind: "send",
    };
  } else if (stepIndex === 1 && canRecordReturn) {
    nextStep = {
      title: "Record returned goods",
      text:
        bill.status === "PARTIALLY_RETURNED"
          ? "Some goods have come back. When the rest come back, record them here."
          : "Goods are with the customer. When they come back, record them here.",
      kind: "returns",
    };
  } else if (stepIndex >= 2 && hasPendingDecisions) {
    nextStep = {
      title: "Decide damage charges",
      text: "Some goods came back damaged or missing. For each one, choose Charge customer or No charge.",
      kind: "decide",
    };
  } else if (stepIndex >= 2 && !isLocked && bill.balanceDue > 0) {
    nextStep = {
      title: "Take payment",
      text: `All goods are back. The customer still has to pay ${formatINR(bill.balanceDue)}.`,
      kind: "pay",
    };
  } else if (stepIndex >= 2 && !isLocked) {
    nextStep = {
      title: "Finish bill",
      text: "All goods are back and the bill is fully paid. Press Finish bill to close it.",
      kind: "finish",
    };
  }

  const NEXT_ACTIONS: Record<NextKind, { label: string; icon: React.ReactNode; busyBlocks: boolean }> = {
    send: { label: "Send goods", icon: <Truck className="w-5 h-5" aria-hidden="true" />, busyBlocks: true },
    returns: { label: "Record returned goods", icon: <PackageCheck className="w-5 h-5" aria-hidden="true" />, busyBlocks: false },
    decide: { label: "Decide damage charges", icon: <Scale className="w-5 h-5" aria-hidden="true" />, busyBlocks: false },
    pay: { label: "Take payment", icon: <Wallet className="w-5 h-5" aria-hidden="true" />, busyBlocks: false },
    finish: { label: "Finish bill", icon: <CheckCircle2 className="w-5 h-5" aria-hidden="true" />, busyBlocks: true },
  };
  const nextAction = nextStep?.kind ? NEXT_ACTIONS[nextStep.kind] : undefined;

  const runNextStep = (kind: NextKind) => {
    if (kind === "send") handleDispatch();
    else if (kind === "returns" || kind === "decide") goToSection("returns");
    else if (kind === "pay") {
      setShowPaymentPanel(true);
      goToSection("payments");
    } else if (kind === "finish") handleCloseBill();
  };

  const payments: PaymentRow[] =
    (bill.payments as unknown as PaymentRow[] | undefined) ||
    (bill as unknown as { paymentRecords?: PaymentRow[] }).paymentRecords ||
    [];
  const totalPaidSoFar = (bill.amountPaid || 0) + (bill.advancePaid || 0) + (bill.depositAdjustment || 0);
  const incidentCharges =
    (bill.approvedDamageCharges || 0) + (bill.approvedMissingCharges || 0) || liveDamageCharges + liveMissingCharges;

  const decisionCls = (decision: IncidentChargeStatus) =>
    decision === "ADD_CHARGE"
      ? "bg-rose-50 text-rose-800 border-rose-300"
      : decision === "PENDING_DECISION"
      ? "bg-amber-50 text-amber-900 border-amber-300"
      : "bg-white text-slate-800 border-slate-300";
  const qtyInputCls =
    "w-20 h-10 text-center bg-white border rounded-lg px-2 text-sm font-medium focus:outline-none focus:ring-2 focus:ring-blue-700/30 focus:border-blue-700 disabled:bg-slate-50";

  // "Finish bill" form. Shown in the main flow once goods are back, otherwise under "More options".
  const renderFinishBill = (inMoreOptions: boolean) => {
    if (isLocked) return null;
    return (
      <section id="finish" className={inMoreOptions ? "p-5 space-y-4 scroll-mt-4" : `${cardCls} scroll-mt-4`}>
        <div className={inMoreOptions ? "" : "border-b border-slate-100 pb-3"}>
          <h2 className="text-base font-semibold text-slate-900 flex items-center gap-2">
            <CheckCircle2 className="w-5 h-5 text-emerald-600" aria-hidden="true" />
            {inMoreOptions ? "Finish bill now" : "Finish bill"}
          </h2>
          <p className="text-sm text-slate-600 mt-0.5">
            {inMoreOptions
              ? "Normally a bill is finished after the goods are back and paid for. Use this only if this bill must be finished now."
              : "When all goods are back and the customer has paid, finish the bill. A finished bill is locked."}
          </p>
        </div>

        {bill.balanceDue > 0 && (
          <div className="p-4 bg-slate-50 border border-slate-200 rounded-xl space-y-3">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <div className="text-base font-semibold text-slate-900">Final payment</div>
              <div className="text-sm text-slate-700">
                Balance to pay: <span className="text-base font-semibold text-rose-700">{formatINR(bill.balanceDue)}</span>
              </div>
            </div>
            <label className="flex items-center gap-3 text-sm font-medium text-slate-900 cursor-pointer">
              <input
                type="checkbox"
                checked={closePaymentInFull}
                onChange={(e) => {
                  setClosePaymentInFull(e.target.checked);
                  if (e.target.checked) {
                    setCloseAmountReceived(bill.balanceDue);
                  }
                }}
                className="w-5 h-5 rounded border-slate-300 text-blue-700 focus:ring-blue-700"
              />
              <span>Customer paid the full balance now ({formatINR(bill.balanceDue)})</span>
            </label>

            {closePaymentInFull && (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                <div>
                  <label htmlFor="close-pay-method" className={labelCls}>Paid by</label>
                  <select
                    id="close-pay-method"
                    value={closePaymentMethod}
                    onChange={(e) => setClosePaymentMethod(e.target.value)}
                    className={inputCls}
                  >
                    <option value="CASH">Cash</option>
                    <option value="UPI">UPI</option>
                    <option value="BANK_TRANSFER">Bank transfer</option>
                    <option value="CARD">Card</option>
                  </select>
                </div>
                <div>
                  <label htmlFor="close-pay-amount" className={labelCls}>Amount received (₹)</label>
                  <input
                    id="close-pay-amount"
                    type="number"
                    min="0"
                    value={closeAmountReceived || ""}
                    onChange={(e) => setCloseAmountReceived(Number(e.target.value) || 0)}
                    className={`${inputCls} font-medium`}
                  />
                </div>
                <div>
                  <label htmlFor="close-pay-date" className={labelCls}>Date</label>
                  <input
                    id="close-pay-date"
                    type="date"
                    value={closePaymentDate}
                    onChange={(e) => setClosePaymentDate(e.target.value)}
                    className={inputCls}
                  />
                </div>
                <div>
                  <label htmlFor="close-pay-notes" className={labelCls}>Note (optional)</label>
                  <input
                    id="close-pay-notes"
                    type="text"
                    placeholder="e.g. Cash received at the counter"
                    value={closePaymentNotes}
                    onChange={(e) => setClosePaymentNotes(e.target.value)}
                    className={inputCls}
                  />
                </div>
              </div>
            )}
          </div>
        )}

        <div>
          <label htmlFor="closure-notes" className={labelCls}>Closing note (optional)</label>
          <input
            id="closure-notes"
            type="text"
            placeholder="e.g. All items checked"
            value={closureNotes}
            onChange={(e) => setClosureNotes(e.target.value)}
            className={inputCls}
          />
        </div>

        <div className="flex justify-end pt-3 border-t border-slate-100">
          <button type="button" onClick={handleCloseBill} disabled={submitting} className={inMoreOptions ? secondaryBtnCls : primaryBtnCls}>
            <CheckCircle2 className="w-5 h-5" aria-hidden="true" />
            Finish bill
          </button>
        </div>
      </section>
    );
  };

  return (
    <div className="space-y-5 max-w-[1600px] mx-auto pb-24">
      {/* Header */}
      <div className="flex flex-col lg:flex-row items-start lg:items-end justify-between gap-4">
        <div className="min-w-0">
          <Link
            href="/bills"
            className="inline-flex items-center gap-1.5 text-sm font-medium text-slate-600 hover:text-slate-900 transition mb-2"
          >
            <ArrowLeft className="w-4 h-4" aria-hidden="true" /> Back to bills
          </Link>
          <div className="flex items-center gap-2.5 flex-wrap">
            <h1 className="text-2xl font-semibold text-slate-900">Bill {bill.billNumber}</h1>
            {getOperationalStatusBadge(bill.status)}
            {!isCancelled && (() => {
              const stage = invoiceStageInfo(invoiceStage(bill, todayInIndia()));
              return (
                <span title={stage.hint} className={`inline-flex items-center px-2.5 py-1 rounded-full border text-sm font-medium ${stage.badge}`}>
                  {stage.label}
                </span>
              );
            })()}
            {bill.isOverdue && (
              <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full border text-sm font-medium bg-rose-50 text-rose-700 border-rose-200">
                <AlertTriangle className="w-4 h-4" aria-hidden="true" /> Late by {dayCount(bill.overdueDays || 0)}
              </span>
            )}
          </div>
          <p className="text-sm text-slate-600 mt-1">
            {bill.customerName}
            <span className="text-slate-400 mx-2" aria-hidden="true">|</span>
            Company: <span className="text-slate-800">{bill.companySnapshot?.displayName || "Tamilnadu Suppliers"}</span>
          </p>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          {!isCancelled && !bill.sentAt && (
            <button type="button" onClick={markSent} className={smallBtnCls} title="The bill was given to the customer">
              <CheckCircle2 className="w-4 h-4 text-blue-700" aria-hidden="true" />
              Mark as sent
            </button>
          )}
          <a href={`/api/documents/bill/${bill.id}/pdf`} target="_blank" rel="noreferrer" onClick={markSent} className={smallBtnCls}>
            <Printer className="w-4 h-4 text-blue-700" aria-hidden="true" />
            Print bill
          </a>
          <a href={`/api/documents/bill/${bill.id}/pdf?download=1`} download onClick={markSent} className={smallBtnCls} title="Save the bill as a PDF file">
            <Download className="w-4 h-4 text-blue-700" aria-hidden="true" />
            Download
          </a>
          {goodsSent && (
            <a href={gatePassHref} target="_blank" rel="noreferrer" className={smallBtnCls} title="Gate pass for staff, without rates">
              <Printer className="w-4 h-4 text-slate-600" aria-hidden="true" />
              Gate pass
            </a>
          )}
          <button type="button" onClick={() => setShowWhatsAppInput(!showWhatsAppInput)} className={smallBtnCls}>
            <Share2 className="w-4 h-4 text-emerald-600" aria-hidden="true" />
            Send on WhatsApp
          </button>
        </div>
      </div>

      {/* WhatsApp number box */}
      {showWhatsAppInput && (
        <div className="p-4 bg-white border border-slate-200 rounded-xl flex flex-wrap items-end gap-3">
          <div className="flex-1 min-w-[220px] max-w-xs">
            <label htmlFor="whatsapp-phone" className={labelCls}>Customer&apos;s WhatsApp number</label>
            <input
              id="whatsapp-phone"
              type="tel"
              value={whatsAppPhone}
              onChange={(e) => setWhatsAppPhone(e.target.value)}
              placeholder="+91..."
              className={inputCls}
            />
          </div>
          <button
            type="button"
            onClick={handleWhatsAppShare}
            className="inline-flex items-center justify-center gap-1.5 h-10 px-4 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-sm font-medium transition-colors"
          >
            <Share2 className="w-4 h-4" aria-hidden="true" />
            Send
          </button>
          <button type="button" onClick={() => setShowWhatsAppInput(false)} className={smallBtnCls}>
            Close
          </button>
        </div>
      )}

      {/* Step bar, or the cancelled banner instead */}
      {isCancelled ? (
        <div role="status" className="p-4 bg-rose-50 border border-rose-200 rounded-xl text-sm text-rose-900 flex items-start gap-3">
          <Ban className="w-5 h-5 text-rose-600 shrink-0 mt-0.5" aria-hidden="true" />
          <div className="space-y-1">
            <div className="text-base font-semibold text-rose-800">This bill is cancelled</div>
            <div>
              <span className="font-medium">Reason:</span> {bill.cancelReason || "No reason written"}
            </div>
            <div className="text-rose-800">
              Cancelled{bill.cancelledBy ? ` by ${bill.cancelledBy}` : ""}
              {bill.cancelledAt ? ` on ${new Date(bill.cancelledAt).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" })}` : ""}.
              Nothing on this bill can be changed. You can make a new bill from the same quotation if needed.
            </div>
          </div>
        </div>
      ) : (
        <BillStepBar status={String(bill.status)} currentHint={stepHint} />
      )}

      {/* Next step: one main action */}
      {nextStep && (
        <NextStepCard
          title={nextStep.title}
          text={nextStep.text}
          done={nextStep.done}
          actionLabel={nextAction?.label}
          actionIcon={nextAction?.icon}
          actionDisabled={!!nextAction?.busyBlocks && submitting}
          onAction={nextStep.kind ? () => runNextStep(nextStep.kind as NextKind) : undefined}
          secondaryHref={goodsSent && stepIndex === 1 ? gatePassHref : undefined}
          secondaryLabel="Print gate pass"
        />
      )}

      {/* Messages: they stay in view at the top while scrolling, until closed */}
      {(actionSuccess || actionError) && (
        <div className="sticky top-0 z-20 space-y-2">
          {actionSuccess && (
            <div role="status" className="pl-4 pr-2 py-2 bg-emerald-50 border border-emerald-200 rounded-xl shadow-sm flex items-center justify-between gap-3 text-sm text-emerald-900">
              <div className="flex items-center gap-2">
                <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0" aria-hidden="true" />
                <span>{actionSuccess}</span>
              </div>
              {actionSuccess === GOODS_SENT_MESSAGE && goodsSent && (
                <a
                  href={gatePassHref}
                  target="_blank"
                  rel="noreferrer"
                  className="ml-auto shrink-0 inline-flex items-center gap-2 h-10 px-4 rounded-lg bg-blue-700 hover:bg-blue-800 text-white text-sm font-medium"
                >
                  <Printer className="w-4 h-4" aria-hidden="true" />
                  Print gate pass
                </a>
              )}
              <button
                type="button"
                onClick={() => setActionSuccess(null)}
                aria-label="Close message"
                className="h-9 w-9 shrink-0 inline-flex items-center justify-center rounded-lg text-emerald-700 hover:bg-emerald-100"
              >
                <X className="w-4 h-4" aria-hidden="true" />
              </button>
            </div>
          )}
          {actionError && (
            <div role="alert" className="pl-4 pr-2 py-2 bg-rose-50 border border-rose-200 rounded-xl shadow-sm flex items-center justify-between gap-3 text-sm text-rose-900">
              <div className="flex items-center gap-2">
                <XCircle className="w-5 h-5 text-rose-600 shrink-0" aria-hidden="true" />
                <span>{actionError}</span>
              </div>
              <button
                type="button"
                onClick={() => setActionError(null)}
                aria-label="Close message"
                className="h-9 w-9 shrink-0 inline-flex items-center justify-center rounded-lg text-rose-700 hover:bg-rose-100"
              >
                <X className="w-4 h-4" aria-hidden="true" />
              </button>
            </div>
          )}
        </div>
      )}

      {/* 1. Bill details */}
      <section id="details" className={cardCls}>
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3">
          <h2 className="text-base font-semibold text-slate-900 flex items-center gap-2">
            <Info className="w-5 h-5 text-blue-700" aria-hidden="true" />
            Bill details
          </h2>
          <div className="text-sm text-slate-600">
            Bill date: <span className="font-medium text-slate-900">{bill.billDate}</span>
            {!isLocked && <span className="hidden sm:inline text-slate-500"> · Changes are saved automatically.</span>}
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-4 text-sm">
          {/* Customer */}
          <div className="p-4 bg-slate-50 rounded-lg border border-slate-100 space-y-1">
            <div className="text-xs font-medium text-slate-500">Customer</div>
            <div className="text-base font-semibold text-slate-900">{bill.customerName}</div>
            {bill.customerPhone && (
              <div className="text-slate-700">
                Phone: <span className="font-medium text-slate-900">{bill.customerPhone}</span>
              </div>
            )}
            {bill.customerAddress && <div className="text-slate-600">{bill.customerAddress}</div>}
            {bill.customerGstin && <div className="text-xs text-slate-600 font-mono">GSTIN: {bill.customerGstin}</div>}
          </div>

          {/* Place and event (saved automatically) */}
          <div className="p-4 bg-slate-50 rounded-lg border border-slate-100 space-y-3 xl:col-span-2">
            <div>
              <label htmlFor="bill-place" className={labelCls}>Place of supply (hall, venue or address)</label>
              <input
                id="bill-place"
                type="text"
                value={deliveryLocation}
                disabled={isLocked}
                onChange={(e) => {
                  setDeliveryLocation(e.target.value);
                  stateRef.current.deliveryLocation = e.target.value;
                  triggerAutoSave(false);
                }}
                onBlur={() => triggerAutoSave(true)}
                placeholder="e.g. VIT College, Main Auditorium"
                className={`${inputCls} font-medium`}
              />
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label htmlFor="bill-event" className={labelCls}>Event name</label>
                <input
                  id="bill-event"
                  type="text"
                  value={eventName}
                  disabled={isLocked}
                  onChange={(e) => {
                    setEventName(e.target.value);
                    stateRef.current.eventName = e.target.value;
                    triggerAutoSave(false);
                  }}
                  onBlur={() => triggerAutoSave(true)}
                  placeholder="e.g. Riviera 2026"
                  className={inputCls}
                />
              </div>
              <div>
                <label htmlFor="bill-delivery-date" className={labelCls}>Delivery date</label>
                <input
                  id="bill-delivery-date"
                  type="date"
                  value={deliveryDate}
                  disabled={isLocked}
                  onChange={(e) => {
                    setDeliveryDate(e.target.value);
                    stateRef.current.deliveryDate = e.target.value;
                    triggerAutoSave(true);
                  }}
                  className={inputCls}
                />
              </div>
            </div>
          </div>

          {/* Dates and goods count */}
          <div className="p-4 bg-slate-50 rounded-lg border border-slate-100">
            <div className="text-xs font-medium text-slate-500 mb-1.5">Rental dates</div>
            <dl className="space-y-1.5">
              <div className="flex justify-between gap-3">
                <dt className="text-slate-600">From date</dt>
                <dd className="font-medium text-slate-900">{bill.rentalStartDate || "—"}</dd>
              </div>
              <div className="flex justify-between gap-3">
                <dt className="text-slate-600">To date</dt>
                <dd className="font-medium text-slate-900">{bill.expectedReturnDate || "—"}</dd>
              </div>
              <div className="flex justify-between gap-3">
                <dt className="text-slate-600">Days</dt>
                <dd className="font-medium text-slate-900">{dayCount(bill.rentalDays || 0)}</dd>
              </div>
              <div className="flex justify-between gap-3 pt-1.5 border-t border-slate-200">
                <dt className="text-slate-600">Goods sent</dt>
                <dd className="font-medium text-slate-900">{returnsRelevant ? `${totalDispatched} pieces` : "Not yet"}</dd>
              </div>
              {returnsRelevant && (
                <div className="flex justify-between gap-3">
                  <dt className="text-slate-600">Counted back</dt>
                  <dd className="font-medium text-emerald-700">{totalAccounted} pieces</dd>
                </div>
              )}
            </dl>
            {bill.isOverdue && (
              <div className="pt-2 text-sm text-rose-700 font-medium">Late by {dayCount(bill.overdueDays || 0)}</div>
            )}
          </div>
        </div>

        {(bill.placeOfSupply || bill.supplyState || bill.deliveryDate || bill.deliveryTime) && (
          <div className="flex flex-wrap gap-x-8 gap-y-2 text-sm pt-3 border-t border-slate-100">
            <div className="flex items-center gap-1.5">
              <MapPin className="w-4 h-4 text-slate-500" aria-hidden="true" />
              <span className="text-slate-600">Supply state (for GST):</span>
              <span className="font-medium text-slate-900">{bill.supplyState || "Same state as company"}</span>
            </div>
            {(bill.deliveryDate || bill.deliveryTime) && (
              <div className="flex items-center gap-1.5">
                <Calendar className="w-4 h-4 text-slate-500" aria-hidden="true" />
                <span className="text-slate-600">Delivery:</span>
                <span className="font-medium text-slate-900">
                  {bill.deliveryDate || "—"}
                  {bill.deliveryTime ? ` at ${formatTime12(bill.deliveryTime)}` : ""}
                </span>
              </div>
            )}
          </div>
        )}
      </section>

      {/* 2. Items */}
      <section id="items" className={cardCls}>
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 border-b border-slate-100 pb-3">
          <div>
            <h2 className="text-base font-semibold text-slate-900 flex items-center gap-2">
              <Layers className="w-5 h-5 text-blue-700" aria-hidden="true" />
              Items
            </h2>
            {!isLocked && (
              <p className="text-sm text-slate-600 mt-0.5">Add or remove items and notes here. Changes are saved automatically.</p>
            )}
          </div>

          <div className="flex items-center gap-2 flex-wrap">
            {uniqueLocations.length > 0 && (
              <label className="flex items-center gap-2 text-sm">
                <span className="font-medium text-slate-700">Place:</span>
                <select
                  value={selectedLocationFilter}
                  onChange={(e) => setSelectedLocationFilter(e.target.value)}
                  className="h-10 bg-white border border-slate-300 rounded-lg px-3 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-700/30 focus:border-blue-700"
                >
                  <option value="ALL">All places ({billLines.length} lines)</option>
                  {uniqueLocations.map((loc) => (
                    <option key={loc} value={loc}>
                      {loc}
                    </option>
                  ))}
                </select>
              </label>
            )}

            {!isLocked && (
              <>
                <button type="button" onClick={handleAddBillNote} className={smallBtnCls}>
                  <Plus className="w-4 h-4" aria-hidden="true" />
                  Add note
                </button>
              </>
            )}
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm border-collapse">
            <thead>
              <tr className="bg-slate-50 text-slate-600 border-b border-slate-200">
                <th className="py-2.5 px-3 font-medium min-w-[200px]">Item</th>
                <th className="py-2.5 px-3 font-medium text-right w-20">Qty</th>
                <th className="py-2.5 px-3 font-medium text-right w-28">Rate / day</th>
                <th className="py-2.5 px-3 font-medium min-w-[180px]">Pickup place</th>
                <th className="py-2.5 px-3 font-medium min-w-[200px]">Note</th>
                {!isLocked && (
                  <th className="py-2.5 px-2 w-14">
                    <span className="sr-only">Remove</span>
                  </th>
                )}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {displayedLines.length === 0 && (
                <tr>
                  <td colSpan={isLocked ? 5 : 6} className="py-6 text-center text-slate-500">
                    No items on this bill yet.
                  </td>
                </tr>
              )}
              {displayedLines.map((item) => {
                const state = rowStates[item.id] || {
                  returnedGood: 0,
                  damaged: 0,
                  missing: 0,
                  damageChargeDecision: "NO_CHARGE",
                  damageChargeAmount: 0,
                  missingChargeDecision: "NO_CHARGE",
                  missingChargeAmount: 0,
                  damageNotes: "",
                  missingNotes: "",
                  deliveryLocation: item.deliveryLocation || "",
                  pickupLocation: item.pickupLocation || item.deliveryLocation || "",
                  notes: item.notes || item.text || "",
                };

                // Note line
                if (item.entryType === "note") {
                  return (
                    <tr key={item.id} className="bg-amber-50/50">
                      <td colSpan={5} className="py-2 px-3">
                        <div className="flex items-center gap-2">
                          <span className="text-xs font-medium bg-amber-100 text-amber-900 px-2 py-1 rounded shrink-0">Note</span>
                          {!isLocked ? (
                            <input
                              type="text"
                              aria-label="Note text"
                              value={state.notes || item.text || item.itemName || ""}
                              onChange={(e) => updateRowState(item.id, { notes: e.target.value }, false)}
                              onBlur={() => triggerAutoSave(true)}
                              placeholder="e.g. Deliver before 8:00 AM"
                              className={`${inputCls} font-medium`}
                            />
                          ) : (
                            <span className="font-medium text-slate-900">{item.text || item.itemName}</span>
                          )}
                        </div>
                      </td>
                      {!isLocked && (
                        <td className="py-2 px-2 text-center">
                          <button
                            type="button"
                            onClick={() => handleRemoveBillLine(item.id)}
                            className="h-10 w-10 inline-flex items-center justify-center text-slate-500 hover:text-rose-600 hover:bg-rose-50 rounded-lg transition"
                            title="Remove note"
                            aria-label="Remove note"
                          >
                            <Trash2 className="w-4 h-4" aria-hidden="true" />
                          </button>
                        </td>
                      )}
                    </tr>
                  );
                }

                const itemLoc = state.deliveryLocation || item.deliveryLocation || "";

                return (
                  <tr key={item.id} className="hover:bg-slate-50/60 transition">
                    <td className="py-2.5 px-3">
                      <div className="font-medium text-slate-900">{item.itemName}</div>
                      {(item.sizeSpec || itemLoc) && (
                        <div className="flex items-center gap-2 mt-1 flex-wrap">
                          {item.sizeSpec && (
                            <span className="text-xs text-slate-600 bg-slate-100 px-1.5 py-0.5 rounded">{item.sizeSpec}</span>
                          )}
                          {itemLoc && (
                            <span className="inline-flex items-center gap-1 text-xs text-blue-800 bg-blue-50 border border-blue-200 px-1.5 py-0.5 rounded">
                              <MapPin className="w-3.5 h-3.5" aria-hidden="true" /> {itemLoc}
                            </span>
                          )}
                        </div>
                      )}
                    </td>
                    <td className="py-2.5 px-3 text-right font-medium text-slate-900 tabular-nums">{item.quantity}</td>
                    <td className="py-2.5 px-3 text-right text-slate-700 tabular-nums">{formatINR(item.unitPrice)}</td>
                    <td className="py-2.5 px-3">
                      <input
                        type="text"
                        aria-label={`Pickup place for ${item.itemName}`}
                        placeholder="e.g. Stage area"
                        value={state.pickupLocation || ""}
                        disabled={isLocked}
                        onChange={(e) => updateRowState(item.id, { pickupLocation: e.target.value }, false)}
                        onBlur={() => triggerAutoSave(true)}
                        className={inputCls}
                      />
                    </td>
                    <td className="py-2.5 px-3">
                      <input
                        type="text"
                        aria-label={`Note for ${item.itemName}`}
                        placeholder="e.g. 2 chairs scratched"
                        value={state.notes || ""}
                        disabled={isLocked}
                        onChange={(e) => updateRowState(item.id, { notes: e.target.value, damageNotes: e.target.value, missingNotes: e.target.value }, false)}
                        onBlur={() => triggerAutoSave(true)}
                        className={inputCls}
                      />
                    </td>
                    {!isLocked && <td className="py-2.5 px-2" aria-hidden="true" />}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>

      {/* 3. Goods returned (once goods have gone out) */}
      {returnsRelevant && (
        <section id="returns" className={`${cardCls} scroll-mt-4 transition-shadow ${flashCls("returns")}`}>
          <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-3 border-b border-slate-100 pb-3">
            <div>
              <h2 className="text-base font-semibold text-slate-900 flex items-center gap-2">
                <PackageCheck className="w-5 h-5 text-blue-700" aria-hidden="true" />
                Goods returned
              </h2>
              <p className="text-sm text-slate-600 mt-0.5">
                {!canRecordReturn
                  ? "What came back from the customer."
                  : stepIndex >= 2
                  ? "All goods are back. For any damaged or missing pieces, choose Charge customer or No charge."
                  : "When goods come back, type how many pieces are damaged or missing. The rest are counted as good. Then press Save returned goods."}
              </p>
              <div className="mt-2 flex flex-wrap gap-x-5 gap-y-1 text-sm text-slate-700">
                <span>Sent: <span className="font-semibold text-slate-900">{totalDispatched}</span></span>
                <span>Good: <span className="font-semibold text-emerald-700">{liveGood}</span></span>
                <span>Damaged: <span className="font-semibold text-slate-900">{liveDamaged}</span></span>
                <span>Missing: <span className="font-semibold text-slate-900">{liveMissing}</span></span>
              </div>
            </div>

            <div className="flex items-end gap-3 flex-wrap">
              <div>
                <label htmlFor="return-date" className={labelCls}>Date goods came back</label>
                <input
                  id="return-date"
                  type="date"
                  value={returnDate}
                  onChange={(e) => {
                    setReturnDate(e.target.value);
                    stateRef.current.returnDate = e.target.value;
                  }}
                  disabled={isLocked}
                  className={`${inputCls} w-44`}
                />
              </div>
              {canRecordReturn && (
                <button
                  type="button"
                  onClick={handleRecordReturn}
                  disabled={submitting}
                  className={stepIndex <= 1 ? primaryBtnCls : secondaryBtnCls}
                >
                  <CheckCircle2 className="w-5 h-5" aria-hidden="true" />
                  {submitting ? "Saving…" : "Save returned goods"}
                </button>
              )}
            </div>
          </div>

          {hasPendingDecisions && (
            <div className="p-3 bg-amber-50 border border-amber-200 rounded-lg text-sm text-amber-900 flex items-start gap-2">
              <AlertTriangle className="w-5 h-5 text-amber-600 shrink-0" aria-hidden="true" />
              <span>
                Damage charges not decided yet. For each damaged or missing item, choose Charge customer or No charge. The
                bill cannot be finished until then.
              </span>
            </div>
          )}

          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm border-collapse">
              <thead>
                <tr className="bg-slate-50 text-slate-600 border-b border-slate-200">
                  <th className="py-2.5 px-3 font-medium min-w-[180px]">Item</th>
                  <th className="py-2.5 px-3 font-medium text-right w-16">Sent</th>
                  <th className="py-2.5 px-3 font-medium text-right w-24">Came back good</th>
                  <th className="py-2.5 px-3 font-medium w-24">Damaged</th>
                  <th className="py-2.5 px-3 font-medium w-24">Missing</th>
                  <th className="py-2.5 px-3 font-medium min-w-[200px]">Damage charge</th>
                  <th className="py-2.5 px-3 font-medium min-w-[200px]">Missing charge</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {displayedLines
                  .filter((item) => item.entryType !== "note")
                  .map((item) => {
                    const state = rowStates[item.id] || {
                      returnedGood: 0,
                      damaged: 0,
                      missing: 0,
                      damageChargeDecision: "NO_CHARGE" as IncidentChargeStatus,
                      damageChargeAmount: 0,
                      missingChargeDecision: "NO_CHARGE" as IncidentChargeStatus,
                      missingChargeAmount: 0,
                    };

                    return (
                      <tr key={item.id} className="hover:bg-slate-50/60 transition align-top">
                        <td className="py-3 px-3">
                          <div className="font-medium text-slate-900">{item.itemName}</div>
                          {item.sizeSpec && <div className="text-xs text-slate-600 mt-0.5">{item.sizeSpec}</div>}
                        </td>
                        <td className="py-3 px-3 text-right font-medium text-slate-900 tabular-nums">{item.quantity}</td>
                        <td
                          className="py-3 px-3 text-right font-semibold text-emerald-700 tabular-nums"
                          title={`Good = sent (${item.quantity}) − damaged (${state.damaged}) − missing (${state.missing}) = ${state.returnedGood}`}
                        >
                          {state.returnedGood}
                        </td>

                        {/* Damaged pieces */}
                        <td className="py-2 px-3">
                          <input
                            type="number"
                            min="0"
                            max={Math.max(0, (item.quantity || 0) - (state.missing || 0))}
                            value={state.damaged}
                            placeholder="0"
                            disabled={isLocked}
                            aria-label={`Damaged pieces of ${item.itemName}`}
                            onChange={(e) => {
                              const rawVal = Math.max(0, Number(e.target.value) || 0);
                              const maxVal = Math.max(0, (item.quantity || 0) - (state.missing || 0));
                              const val = Math.min(rawVal, maxVal);
                              const updates: Partial<RowState> = { damaged: val };
                              if (val > 0 && state.damageChargeDecision === "NO_CHARGE") {
                                updates.damageChargeDecision = "PENDING_DECISION";
                              } else if (val === 0 && state.damageChargeDecision === "PENDING_DECISION") {
                                updates.damageChargeDecision = "NO_CHARGE";
                                updates.damageChargeAmount = 0;
                              }
                              updateRowState(item.id, updates, false);
                            }}
                            onBlur={() => triggerAutoSave(true)}
                            className={`${qtyInputCls} ${state.damaged > 0 ? "border-rose-300 text-rose-700" : "border-slate-300 text-slate-900"}`}
                          />
                        </td>

                        {/* Missing pieces */}
                        <td className="py-2 px-3">
                          <input
                            type="number"
                            min="0"
                            max={Math.max(0, (item.quantity || 0) - (state.damaged || 0))}
                            value={state.missing}
                            placeholder="0"
                            disabled={isLocked}
                            aria-label={`Missing pieces of ${item.itemName}`}
                            onChange={(e) => {
                              const rawVal = Math.max(0, Number(e.target.value) || 0);
                              const maxVal = Math.max(0, (item.quantity || 0) - (state.damaged || 0));
                              const val = Math.min(rawVal, maxVal);
                              const updates: Partial<RowState> = { missing: val };
                              if (val > 0 && state.missingChargeDecision === "NO_CHARGE") {
                                updates.missingChargeDecision = "PENDING_DECISION";
                              } else if (val === 0 && state.missingChargeDecision === "PENDING_DECISION") {
                                updates.missingChargeDecision = "NO_CHARGE";
                                updates.missingChargeAmount = 0;
                              }
                              updateRowState(item.id, updates, false);
                            }}
                            onBlur={() => triggerAutoSave(true)}
                            className={`${qtyInputCls} ${state.missing > 0 ? "border-rose-300 text-rose-700" : "border-slate-300 text-slate-900"}`}
                          />
                        </td>

                        {/* Damage charge decision and amount */}
                        <td className="py-2 px-3">
                          {state.damaged > 0 ? (
                            <div className="space-y-1.5">
                              <select
                                value={state.damageChargeDecision}
                                disabled={isLocked}
                                aria-label={`Damage charge for ${item.itemName}`}
                                onChange={(e) => {
                                  const dec = e.target.value as IncidentChargeStatus;
                                  updateRowState(item.id, { damageChargeDecision: dec }, true);
                                }}
                                className={`w-full h-10 rounded-lg px-2.5 text-sm font-medium border focus:outline-none focus:ring-2 focus:ring-blue-700/30 ${decisionCls(state.damageChargeDecision)}`}
                              >
                                <option value="PENDING_DECISION">Not decided yet</option>
                                <option value="ADD_CHARGE">Charge customer</option>
                                <option value="NO_CHARGE">No charge</option>
                              </select>

                              {state.damageChargeDecision === "ADD_CHARGE" && (
                                <div className="flex items-center gap-1.5">
                                  <span className="text-sm text-slate-600">₹</span>
                                  <input
                                    type="number"
                                    min="0"
                                    step="1"
                                    placeholder="Damage charge"
                                    aria-label={`Damage charge amount for ${item.itemName}`}
                                    value={state.damageChargeAmount || ""}
                                    disabled={isLocked}
                                    onChange={(e) =>
                                      updateRowState(
                                        item.id,
                                        { damageChargeAmount: Math.max(0, Number(e.target.value) || 0) },
                                        false
                                      )
                                    }
                                    onBlur={() => triggerAutoSave(true)}
                                    className={`${inputCls} font-medium`}
                                  />
                                </div>
                              )}
                              {state.damageChargeDecision === "ADD_CHARGE" && !(state.damageChargeAmount > 0) && (
                                <span className="text-xs text-amber-800 block">Type the amount. Until then this is not decided.</span>
                              )}

                              {state.damageChargeDecision === "PENDING_DECISION" && (
                                <span className="text-xs text-amber-800 block">Choose before finishing the bill</span>
                              )}
                            </div>
                          ) : (
                            <span className="text-slate-500">
                              —<span className="sr-only">No damaged pieces</span>
                            </span>
                          )}
                        </td>

                        {/* Missing charge decision and amount */}
                        <td className="py-2 px-3">
                          {state.missing > 0 ? (
                            <div className="space-y-1.5">
                              <select
                                value={state.missingChargeDecision}
                                disabled={isLocked}
                                aria-label={`Missing charge for ${item.itemName}`}
                                onChange={(e) => {
                                  const dec = e.target.value as IncidentChargeStatus;
                                  updateRowState(item.id, { missingChargeDecision: dec }, true);
                                }}
                                className={`w-full h-10 rounded-lg px-2.5 text-sm font-medium border focus:outline-none focus:ring-2 focus:ring-blue-700/30 ${decisionCls(state.missingChargeDecision)}`}
                              >
                                <option value="PENDING_DECISION">Not decided yet</option>
                                <option value="ADD_CHARGE">Charge customer</option>
                                <option value="NO_CHARGE">No charge</option>
                              </select>

                              {state.missingChargeDecision === "ADD_CHARGE" && (
                                <div className="flex items-center gap-1.5">
                                  <span className="text-sm text-slate-600">₹</span>
                                  <input
                                    type="number"
                                    min="0"
                                    step="1"
                                    placeholder="Replacement cost"
                                    aria-label={`Missing charge amount for ${item.itemName}`}
                                    value={state.missingChargeAmount || ""}
                                    disabled={isLocked}
                                    onChange={(e) =>
                                      updateRowState(
                                        item.id,
                                        { missingChargeAmount: Math.max(0, Number(e.target.value) || 0) },
                                        false
                                      )
                                    }
                                    onBlur={() => triggerAutoSave(true)}
                                    className={`${inputCls} font-medium`}
                                  />
                                </div>
                              )}
                              {state.missingChargeDecision === "ADD_CHARGE" && !(state.missingChargeAmount > 0) && (
                                <span className="text-xs text-amber-800 block">Type the amount. Until then this is not decided.</span>
                              )}

                              {state.missingChargeDecision === "PENDING_DECISION" && (
                                <span className="text-xs text-amber-800 block">Choose before finishing the bill</span>
                              )}
                            </div>
                          ) : (
                            <span className="text-slate-500">
                              —<span className="sr-only">No missing pieces</span>
                            </span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {/* Extra days and late charges */}
      {(bill.additionalRentalDays || 0) > 0 || (bill.additionalRentalCharges || 0) > 0 || bill.isOverdue ? (
        <section className={cardCls}>
          <div className="flex items-center justify-between gap-3 border-b border-slate-100 pb-3">
            <h2 className="text-base font-semibold text-slate-900 flex items-center gap-2">
              <Clock className="w-5 h-5 text-blue-700" aria-hidden="true" />
              Extra days and late charges
            </h2>
            <div className="text-base font-semibold text-slate-900 tabular-nums">+{formatINR(bill.additionalRentalCharges || 0)}</div>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-sm">
            <div className="p-3 bg-slate-50 rounded-lg border border-slate-100">
              <div className="text-slate-600">Extra days</div>
              <div className="text-base font-semibold text-slate-900 mt-0.5">{dayCount(bill.additionalRentalDays || 0)}</div>
            </div>
            <div className="p-3 bg-slate-50 rounded-lg border border-slate-100">
              <div className="text-slate-600">Return</div>
              <div className={`text-base font-semibold mt-0.5 ${bill.isOverdue ? "text-rose-700" : "text-slate-900"}`}>
                {bill.isOverdue ? `Late by ${dayCount(bill.overdueDays || 0)}` : "On time"}
              </div>
            </div>
            <div className="p-3 bg-slate-50 rounded-lg border border-slate-100">
              <div className="text-slate-600">Extra rent</div>
              <div className="text-base font-semibold text-slate-900 mt-0.5 tabular-nums">{formatINR(bill.additionalRentalCharges || 0)}</div>
            </div>
          </div>
          {bill.isOverdue && (
            <label className="flex items-center gap-3 text-sm text-slate-800 cursor-pointer pt-3 border-t border-slate-100">
              <input
                type="checkbox"
                checked={applyOverdueCharges}
                disabled={isLocked}
                onChange={(e) => {
                  setApplyOverdueCharges(e.target.checked);
                  stateRef.current.applyOverdueCharges = e.target.checked;
                  triggerAutoSave(true);
                }}
                className="w-5 h-5 rounded border-slate-300 text-blue-700 focus:ring-blue-700"
              />
              <span>Add late charges for {dayCount(bill.overdueDays || 0)}</span>
            </label>
          )}
        </section>
      ) : null}

      {/* 4. Payments */}
      <section id="payments" className={`${cardCls} scroll-mt-4 transition-shadow ${flashCls("payments")}`}>
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-100 pb-3">
          <div>
            <h2 className="text-base font-semibold text-slate-900 flex items-center gap-2">
              <CreditCard className="w-5 h-5 text-blue-700" aria-hidden="true" />
              Payments
            </h2>
            <p className="text-sm text-slate-600 mt-0.5">Money received for this bill. Security deposits are kept separately.</p>
          </div>

          <div className="flex flex-wrap gap-2">
            {depositHeld > 0 && !isCancelled && (
              <button
                type="button"
                onClick={() => {
                  setPaymentType("DEPOSIT_REFUND");
                  setPaymentAmount(depositHeld);
                  setShowPaymentPanel(true);
                }}
                className={smallBtnCls}
              >
                <Wallet className="w-4 h-4" aria-hidden="true" />
                Give deposit back
              </button>
            )}
            {!isLocked && (
              <button
                type="button"
                onClick={() => {
                  if (!showPaymentPanel && paymentType === "DEPOSIT_REFUND") setPaymentType("RENTAL_PAYMENT");
                  setShowPaymentPanel(!showPaymentPanel);
                }}
                className={smallBtnCls}
              >
                <PlusCircle className="w-4 h-4" aria-hidden="true" />
                {showPaymentPanel ? "Close payment form" : "Take payment"}
              </button>
            )}
          </div>
        </div>

        {depositHeld > 0 && (
          <div className="p-3 bg-amber-50 border border-amber-200 rounded-lg flex flex-wrap items-center justify-between gap-2 text-sm">
            <span className="text-amber-900">Security deposit held. Give it back when the goods come back in good condition.</span>
            <span className="font-semibold text-amber-900 tabular-nums">Deposit held: {formatINR(depositHeld)}</span>
          </div>
        )}

        {/* Money summary */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 text-sm">
          <div className="p-3 bg-slate-50 rounded-lg border border-slate-100">
            <div className="text-slate-600">Rent</div>
            <div className="text-base font-semibold text-slate-900 mt-0.5 tabular-nums">{formatINR(bill.subtotal)}</div>
            <div className="text-xs text-slate-500 mt-0.5">For {dayCount(bill.rentalDays || 0)}</div>
          </div>
          <div className="p-3 bg-slate-50 rounded-lg border border-slate-100">
            <div className="text-slate-600">Damaged / missing charges</div>
            <div className="text-base font-semibold text-slate-900 mt-0.5 tabular-nums">+{formatINR(incidentCharges)}</div>
          </div>
          <div className="p-3 bg-slate-50 rounded-lg border border-slate-100">
            <div className="text-slate-600">Transport, labour and other charges</div>
            <div className="text-base font-semibold text-slate-900 mt-0.5 tabular-nums">
              +{formatINR((bill.transportCharges || 0) + (bill.loadingCharges || 0) + (bill.laborCharges || 0) + (bill.otherCharges || 0))}
            </div>
            {/* Each charge on its own line */}
            <dl className="mt-1 space-y-0.5 text-xs text-slate-600">
              {[
                { label: "Transport", amount: bill.transportCharges || 0 },
                { label: "Loading", amount: bill.loadingCharges || 0 },
                { label: "Labour", amount: bill.laborCharges || 0 },
                ...otherChargeLines(bill),
              ]
                .filter((c) => c.amount > 0)
                .map((c, i) => (
                  <div key={`${c.label}-${i}`} className="flex justify-between gap-2">
                    <dt className="truncate">{c.label}</dt>
                    <dd className="tabular-nums">{formatINR(c.amount)}</dd>
                  </div>
                ))}
            </dl>
          </div>
          <div className="p-3 bg-slate-50 rounded-lg border border-slate-100">
            <div className="text-slate-600">Advance paid</div>
            <div className="text-base font-semibold text-slate-900 mt-0.5 tabular-nums">{formatINR(bill.advancePaid || 0)}</div>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-sm">
          <div className="p-4 bg-white rounded-lg border border-slate-200">
            <div className="text-slate-600">Total</div>
            <div className="text-xl font-semibold text-slate-900 mt-0.5 tabular-nums">{formatINR(bill.grandTotal)}</div>
            {/* So the tiles above add up to this total */}
            {(() => {
              const gst =
                Number(bill.totalTax || 0) +
                additionsGst(bill.additionalRentalCharges || 0, bill.lateFeeCharges || 0, billTaxRatePercent(bill));
              const discount = Number(bill.discountAmount || 0);
              const extra = Number(bill.additionalRentalCharges || 0) + Number(bill.lateFeeCharges || 0);
              const parts = [
                extra > 0 ? `extra days ${formatINR(extra)}` : null,
                gst > 0 ? `GST ${formatINR(gst)}` : null,
                discount > 0 ? `less discount ${formatINR(discount)}` : null,
              ].filter(Boolean);
              return parts.length > 0 ? <div className="text-xs text-slate-500 mt-0.5">Includes {parts.join(", ")}</div> : null;
            })()}
          </div>
          <div className="p-4 bg-white rounded-lg border border-slate-200">
            <div className="text-slate-600">Paid so far</div>
            <div className="text-xl font-semibold text-slate-900 mt-0.5 tabular-nums">{formatINR(totalPaidSoFar)}</div>
            <div className="text-xs text-slate-500 mt-0.5">Includes the advance</div>
          </div>
          <div
            className={`p-4 rounded-lg border ${
              bill.balanceDue === 0 ? "bg-emerald-50 border-emerald-200" : "bg-rose-50 border-rose-200"
            }`}
          >
            <div className={bill.balanceDue === 0 ? "text-emerald-800" : "text-rose-800"}>Balance to pay</div>
            <div className={`text-xl font-semibold mt-0.5 tabular-nums ${bill.balanceDue === 0 ? "text-emerald-700" : "text-rose-700"}`}>
              {formatINR(bill.balanceDue)}
            </div>
            <div className="text-xs text-slate-600 mt-0.5">{bill.balanceDue === 0 ? "Fully paid" : "Still to collect"}</div>
          </div>
        </div>

        {(bill.customerCredit || 0) > 0 && (
          <div className="p-3 bg-emerald-50 border border-emerald-200 rounded-lg flex flex-wrap items-center justify-between gap-2 text-sm">
            <div className="flex items-center gap-2 text-emerald-900">
              <CheckCircle2 className="w-5 h-5 text-emerald-600" aria-hidden="true" />
              <span>The customer paid more than the bill. Give the extra back or use it on the next bill.</span>
            </div>
            <div className="font-semibold text-emerald-800 tabular-nums">Extra paid: {formatINR(bill.customerCredit || 0)}</div>
          </div>
        )}

        {/* Take payment form */}
        {showPaymentPanel && (
          <div className="p-4 bg-slate-50 border border-slate-200 rounded-xl space-y-4">
            <div className="text-base font-semibold text-slate-900">{paymentType === "DEPOSIT_REFUND" ? "Give deposit back" : "Take payment"}</div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
              <div>
                <label htmlFor="pay-amount" className={labelCls}>Amount (₹)</label>
                <NumberInput
                  id="pay-amount"
                  min="1"
                  step="0.01"
                  value={paymentAmount || ""}
                  onChange={(e) => setPaymentAmount(Number(e.target.value) || 0)}
                  placeholder="0.00"
                  className={`${inputCls} font-medium`}
                />
              </div>

              <div>
                <label htmlFor="pay-type" className={labelCls}>Payment for</label>
                <select id="pay-type" value={paymentType} onChange={(e) => setPaymentType(e.target.value)} className={inputCls}>
                  {!isLocked && (
                    <>
                      <option value="RENTAL_PAYMENT">Rent</option>
                      <option value="ADVANCE">Advance</option>
                      <option value="SECURITY_DEPOSIT">Security deposit</option>
                      <option value="DAMAGE_SETTLEMENT">Damage charges</option>
                    </>
                  )}
                  {depositHeld > 0 && <option value="DEPOSIT_REFUND">Deposit given back</option>}
                </select>
              </div>

              <div>
                <label htmlFor="pay-method" className={labelCls}>Paid by</label>
                <select id="pay-method" value={paymentMethod} onChange={(e) => setPaymentMethod(e.target.value)} className={inputCls}>
                  <option value="CASH">Cash</option>
                  <option value="UPI">UPI</option>
                  <option value="BANK_TRANSFER">Bank transfer / NEFT</option>
                  <option value="CHEQUE">Cheque</option>
                </select>
              </div>

              <div>
                <label htmlFor="pay-date" className={labelCls}>Date</label>
                <input id="pay-date" type="date" value={paymentDate} onChange={(e) => setPaymentDate(e.target.value)} className={inputCls} />
              </div>

              <div>
                <label htmlFor="pay-ref" className={labelCls}>Reference no. (optional)</label>
                <input
                  id="pay-ref"
                  type="text"
                  placeholder="UPI or cheque number"
                  value={referenceNumber}
                  onChange={(e) => setReferenceNumber(e.target.value)}
                  className={inputCls}
                />
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-200">
              <button type="button" onClick={() => setShowPaymentPanel(false)} className={secondaryBtnCls}>
                Cancel
              </button>
              <button type="button" onClick={handleRecordPayment} disabled={submitting} className={primaryBtnCls}>
                {submitting ? "Saving…" : "Save payment"}
              </button>
            </div>
          </div>
        )}

        {/* Payments list */}
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead>
              <tr className="bg-slate-50 text-slate-600 border-b border-slate-200">
                <th className="py-2.5 px-3 font-medium">Date</th>
                <th className="py-2.5 px-3 font-medium">Receipt no.</th>
                <th className="py-2.5 px-3 font-medium">For</th>
                <th className="py-2.5 px-3 font-medium">Paid by</th>
                <th className="py-2.5 px-3 font-medium text-right">Amount</th>
                <th className="py-2.5 px-3 font-medium">Status</th>
                {canTakeBack && <th className="py-2.5 px-3 font-medium sr-only">Actions</th>}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {payments.length > 0 ? (
                payments.map((p) => {
                  const typeCode = p.type || p.paymentType || "";
                  const statusCode = p.status || "CONFIRMED";
                  return (
                    <tr key={p.id} className="hover:bg-slate-50/60">
                      <td className="py-2.5 px-3 tabular-nums">{p.paymentDate}</td>
                      <td className="py-2.5 px-3 text-slate-700">{p.receiptNumber || p.referenceNumber || "—"}</td>
                      <td className="py-2.5 px-3 text-slate-800">{PAYMENT_TYPE_LABELS[typeCode] || typeCode || "—"}</td>
                      <td className="py-2.5 px-3 text-slate-700">{PAYMENT_METHOD_LABELS[p.paymentMethod || ""] || p.paymentMethod || "—"}</td>
                      <td className="py-2.5 px-3 text-right font-semibold text-slate-900 tabular-nums">{formatINR(p.amount)}</td>
                      <td className="py-2.5 px-3">
                        <span className="text-xs bg-emerald-50 text-emerald-800 border border-emerald-200 px-2 py-0.5 rounded">
                          {PAYMENT_STATUS_LABELS[statusCode] || statusCode}
                        </span>
                      </td>
                      {canTakeBack && (
                        <td className="py-2.5 px-3 text-right">
                          {statusCode !== "REVERSED" && (
                            <button
                              type="button"
                              disabled={submitting}
                              onClick={() =>
                                handleReversePayment(p.id, `${formatINR(p.amount)} (${PAYMENT_TYPE_LABELS[typeCode] || "payment"})`)
                              }
                              className="text-xs text-rose-700 hover:underline disabled:opacity-50"
                            >
                              Take back
                            </button>
                          )}
                        </td>
                      )}
                    </tr>
                  );
                })
              ) : (
                <tr>
                  <td colSpan={canTakeBack ? 7 : 6} className="py-5 text-center text-slate-500">
                    No payments yet.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </section>

      {/* Finish bill (main flow once goods are back) */}
      {finishInMain && renderFinishBill(false)}

      {/* Photos and files (photos, signed copies, delivery proof) */}
      <AttachmentsPanel
        entityType="BILL"
        entityId={bill.id}
        entityLabel={bill.billNumber}
        canEdit={canEditAttachments}
        title="Photos and files"
      />

      {/* E-way bills raised against this bill */}
      <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-3 text-sm">
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <h2 className="text-base font-semibold text-slate-900 flex items-center gap-2">
            <FileSpreadsheet className="w-5 h-5 text-blue-700" aria-hidden="true" />
            E-way bills
            <span className="font-normal text-slate-500">({ewayBills.length})</span>
          </h2>
          {!isCancelled && !ewayError && (
            <Link href={`/eway-bills?billId=${bill.id}`} className={smallBtnCls}>
              <Plus className="w-4 h-4" aria-hidden="true" /> Add e-way bill
            </Link>
          )}
        </div>
        {ewayError ? (
          <div className="text-slate-600">{ewayError}</div>
        ) : ewayBills.length === 0 ? (
          <div className="py-2 text-slate-500">No e-way bill for this bill.</div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="text-slate-600 border-b border-slate-200">
                <tr>
                  <th className="py-2 pr-3 font-medium">E-way bill no.</th>
                  <th className="py-2 pr-3 font-medium">Date</th>
                  <th className="py-2 pr-3 font-medium">Valid until</th>
                  <th className="py-2 pr-3 font-medium">Vehicle</th>
                  <th className="py-2 pr-3 font-medium">Route</th>
                  <th className="py-2 pr-3 font-medium text-right">Value</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {ewayBills.map((e) => (
                  <tr key={e.id}>
                    <td className="py-2 pr-3 font-mono font-medium text-slate-900">{e.ewayBillNumber}</td>
                    <td className="py-2 pr-3 tabular-nums">{e.ewayDate}</td>
                    <td className="py-2 pr-3 tabular-nums">{e.validUntil || "—"}</td>
                    <td className="py-2 pr-3">{e.vehicleNumber || "—"}</td>
                    <td className="py-2 pr-3">{[e.fromPlace, e.toPlace].filter(Boolean).join(" → ") || "—"}</td>
                    <td className="py-2 pr-3 text-right tabular-nums">{formatINR(e.documentValue || 0)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* More options: rarely used actions, folded away */}
      <details id="more-options" className="group bg-white rounded-xl border border-slate-200 scroll-mt-4">
        <summary className="list-none [&::-webkit-details-marker]:hidden cursor-pointer select-none flex items-center justify-between gap-3 px-5 h-14 rounded-xl text-base font-medium text-slate-900 hover:bg-slate-50">
          <span>More options</span>
          <span className="flex items-center gap-2 text-sm font-normal text-slate-500">
            <span className="hidden sm:inline">
              {[
                "Change bill",
                !finishInMain && !isLocked && canFinishEarly ? "finish bill" : "",
                !isCancelled ? "checklist" : "",
                bill.status === "CLOSED" ? "open again" : "",
                canCancelBill ? "cancel bill" : "",
                "history",
              ]
                .filter(Boolean)
                .join(", ")}
            </span>
            <ChevronDown className="w-5 h-5 transition-transform group-open:rotate-180" aria-hidden="true" />
          </span>
        </summary>

        <div className="border-t border-slate-200 divide-y divide-slate-200">
          {/* Change bill */}
          <div className="p-5 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <h2 className="text-base font-semibold text-slate-900 flex items-center gap-2">
                  <FileText className="w-5 h-5 text-blue-700" aria-hidden="true" />
                  Change bill
                </h2>
                <p className="text-sm text-slate-600 mt-0.5">
                  {!isLocked
                    ? "Change the to date, add extra days or add extra charges."
                    : isCancelled
                    ? "A cancelled bill cannot be changed."
                    : "A finished bill cannot be changed."}
                </p>
              </div>
              {!isLocked && (
                <button type="button" onClick={() => setShowAmendPanel(!showAmendPanel)} className={smallBtnCls}>
                  {showAmendPanel ? "Close" : "Change bill"}
                </button>
              )}
            </div>

            {showAmendPanel && !isLocked && (
              <div className="p-4 bg-slate-50 border border-slate-200 rounded-xl space-y-4">
                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-3">
                  <div>
                    <label htmlFor="amend-reason" className={labelCls}>Why are you changing the bill?</label>
                    <input
                      id="amend-reason"
                      type="text"
                      placeholder="e.g. Customer wants 2 more days"
                      value={amendReason}
                      onChange={(e) => setAmendReason(e.target.value)}
                      className={inputCls}
                    />
                  </div>
                  <div>
                    <label htmlFor="amend-date" className={labelCls}>New to date</label>
                    <input
                      id="amend-date"
                      type="date"
                      value={amendReturnDate}
                      onChange={(e) => setAmendReturnDate(e.target.value)}
                      className={inputCls}
                    />
                  </div>
                  <div>
                    <label htmlFor="amend-days" className={labelCls}>Extra days</label>
                    <input
                      id="amend-days"
                      type="number"
                      min="0"
                      value={amendExtraDays || ""}
                      onChange={(e) => setAmendExtraDays(Number(e.target.value) || 0)}
                      placeholder="0"
                      className={inputCls}
                    />
                  </div>
                  <div>
                    <label htmlFor="amend-charges" className={labelCls}>Extra charges (₹)</label>
                    <input
                      id="amend-charges"
                      type="number"
                      min="0"
                      value={amendExtraCharges || ""}
                      onChange={(e) => setAmendExtraCharges(Number(e.target.value) || 0)}
                      placeholder="0.00"
                      className={inputCls}
                    />
                  </div>
                </div>
                <div>
                  <label htmlFor="amend-notes" className={labelCls}>Note (optional)</label>
                  <input
                    id="amend-notes"
                    type="text"
                    placeholder="Any special terms"
                    value={amendNotes}
                    onChange={(e) => setAmendNotes(e.target.value)}
                    className={inputCls}
                  />
                </div>
                <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-200">
                  <button type="button" onClick={() => setShowAmendPanel(false)} className={secondaryBtnCls}>
                    Cancel
                  </button>
                  <button type="button" onClick={handleAmendBill} disabled={submitting} className={primaryBtnCls}>
                    Save changes
                  </button>
                </div>
              </div>
            )}
          </div>

          {/* Finish bill early (before the goods are back) */}
          {!finishInMain && canFinishEarly && renderFinishBill(true)}

          {/* Ready to finish? checklist (not for a cancelled bill) */}
          {!isCancelled && (
            <div className="p-5 space-y-3">
              <div>
                <h2 className="text-base font-semibold text-slate-900 flex items-center gap-2">
                  <FileCheck className="w-5 h-5 text-emerald-600" aria-hidden="true" />
                  Ready to finish? (checklist)
                </h2>
                <p className="text-sm text-slate-600 mt-0.5">
                  {bill.status === "CLOSED" ? "This bill is finished." : "All three must be done before the bill can be finished."}
                </p>
              </div>

              <ul className="grid grid-cols-1 md:grid-cols-3 gap-3 text-sm">
                <li className={`p-3 rounded-lg border flex items-start gap-2.5 ${isUndispatched ? "bg-amber-50 border-amber-200" : "bg-emerald-50 border-emerald-200"}`}>
                  {isUndispatched ? (
                    <AlertTriangle className="w-5 h-5 text-amber-600 shrink-0" aria-hidden="true" />
                  ) : (
                    <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0" aria-hidden="true" />
                  )}
                  <div>
                    <div className="font-semibold text-slate-900">1. Goods counted</div>
                    <div className="text-slate-700 mt-0.5">
                      {isUndispatched
                        ? "Goods not sent yet. Send goods first. Returns are recorded after that."
                        : `${totalAccounted} of ${totalDispatched} pieces counted.`}
                    </div>
                    <div className="text-xs text-slate-600 mt-0.5">
                      Good: {liveGood} · Damaged: {liveDamaged} · Missing: {liveMissing}
                    </div>
                  </div>
                </li>

                <li className={`p-3 rounded-lg border flex items-start gap-2.5 ${!hasPendingDecisions ? "bg-emerald-50 border-emerald-200" : "bg-amber-50 border-amber-200"}`}>
                  {!hasPendingDecisions ? (
                    <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0" aria-hidden="true" />
                  ) : (
                    <AlertTriangle className="w-5 h-5 text-amber-600 shrink-0" aria-hidden="true" />
                  )}
                  <div>
                    <div className="font-semibold text-slate-900">2. Damage charges decided</div>
                    <div className="text-slate-700 mt-0.5">
                      {!hasPendingDecisions ? "No damage charges waiting." : "Some damage charges are not decided yet."}
                    </div>
                    <div className="text-xs text-slate-600 mt-0.5">
                      {!hasPendingDecisions ? "All charged or set to no charge." : "Choose Charge customer or No charge."}
                    </div>
                  </div>
                </li>

                <li
                  className={`p-3 rounded-lg border flex items-start gap-2.5 ${
                    bill.balanceDue === 0
                      ? "bg-emerald-50 border-emerald-200"
                      : closePaymentInFull
                      ? "bg-blue-50 border-blue-200"
                      : "bg-amber-50 border-amber-200"
                  }`}
                >
                  {bill.balanceDue === 0 ? (
                    <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0" aria-hidden="true" />
                  ) : closePaymentInFull ? (
                    <Clock className="w-5 h-5 text-blue-700 shrink-0" aria-hidden="true" />
                  ) : (
                    <AlertTriangle className="w-5 h-5 text-amber-600 shrink-0" aria-hidden="true" />
                  )}
                  <div>
                    <div className="font-semibold text-slate-900">3. Bill paid</div>
                    <div className="text-slate-700 mt-0.5">
                      Balance to pay: <span className="font-semibold text-slate-900">{formatINR(bill.balanceDue)}</span>
                    </div>
                    <div className="text-xs text-slate-600 mt-0.5">
                      {bill.balanceDue === 0
                        ? "Fully paid."
                        : closePaymentInFull
                        ? `Full payment of ${formatINR(closeAmountReceived)} will be saved when you finish the bill.`
                        : "Take the payment, or tick “Customer paid the full balance now” when finishing."}
                    </div>
                  </div>
                </li>
              </ul>
            </div>
          )}

          {/* Open again (finished bills) */}
          {bill.status === "CLOSED" && (
            <div className="p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <h2 className="text-base font-semibold text-slate-900 flex items-center gap-2">
                  <Lock className="w-5 h-5 text-emerald-600" aria-hidden="true" />
                  Open again
                </h2>
                <p className="text-sm text-slate-600 mt-0.5">This bill is finished and locked. Open it again only to correct a mistake.</p>
              </div>
              {canReopen && (
                <button type="button" onClick={handleReopenBill} disabled={submitting} className={smallBtnCls}>
                  <RotateCcw className="w-4 h-4" aria-hidden="true" />
                  Open again
                </button>
              )}
            </div>
          )}

          {/* Cancel bill */}
          {canCancelBill && (
            <div className="p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <h2 className="text-base font-semibold text-slate-900 flex items-center gap-2">
                  <Ban className="w-5 h-5 text-rose-600" aria-hidden="true" />
                  Cancel bill
                </h2>
                <p className="text-sm text-slate-600 mt-0.5">Only if no goods have gone out and no money has been received.</p>
              </div>
              <button
                type="button"
                onClick={() => {
                  setCancelError(null);
                  setShowCancelDialog(true);
                }}
                className="inline-flex items-center justify-center gap-1.5 h-10 px-4 rounded-lg bg-white hover:bg-rose-50 border border-rose-300 text-rose-700 text-sm font-medium transition-colors"
              >
                <Ban className="w-4 h-4" aria-hidden="true" />
                Cancel bill
              </button>
            </div>
          )}

          {/* History */}
          <div className="p-5">
            <DocumentActivityHistory
              entityType="BILL"
              entityId={bill.id}
              documentNumber={bill.billNumber}
              sourceQuotationId={bill.sourceQuotationId}
              isSuperAdmin={isSuperAdmin}
              refreshTrigger={historyRefreshKey}
            />
          </div>
        </div>
      </details>

      {/* Cancel bill dialog */}
      {showCancelDialog && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="cancel-bill-title"
          className="fixed inset-0 z-[60] bg-slate-900/50 flex items-center justify-center p-4"
          onClick={() => !cancelling && setShowCancelDialog(false)}
        >
          <div className="bg-white rounded-xl shadow-xl w-full max-w-md p-5 space-y-4 text-sm" onClick={(e) => e.stopPropagation()}>
            <h2 id="cancel-bill-title" className="text-lg font-semibold text-slate-900 flex items-center gap-2">
              <Ban className="w-5 h-5 text-rose-600" aria-hidden="true" /> Cancel bill {bill.billNumber}?
            </h2>
            <p className="text-slate-700">
              You can cancel a bill only if no goods have gone out and no money has been received. The bill stays in the
              records as cancelled, and its quotation can be used again.
            </p>
            <div>
              <label htmlFor="cancel-reason" className={labelCls}>Why is this bill being cancelled?</label>
              <textarea
                id="cancel-reason"
                autoFocus
                rows={3}
                value={cancelReasonText}
                onChange={(e) => setCancelReasonText(e.target.value)}
                placeholder="e.g. Customer called off the function"
                className="w-full bg-white border border-slate-300 rounded-lg px-3 py-2 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-rose-500/30 focus:border-rose-500"
              />
            </div>
            {cancelError && (
              <div role="alert" className="p-3 bg-rose-50 border border-rose-200 rounded-lg text-rose-900 flex items-start gap-2">
                <XCircle className="w-5 h-5 text-rose-600 shrink-0" aria-hidden="true" />
                <span>{cancelError}</span>
              </div>
            )}
            <div className="flex items-center justify-end gap-2 pt-1">
              <button type="button" disabled={cancelling} onClick={() => setShowCancelDialog(false)} className={secondaryBtnCls}>
                Keep bill
              </button>
              <button
                type="button"
                disabled={cancelling}
                onClick={handleCancelBill}
                className="inline-flex items-center justify-center gap-2 h-11 px-5 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-base font-medium transition-colors disabled:opacity-60"
              >
                {cancelling ? "Cancelling…" : "Cancel this bill"}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Autosave problem: small notice that does not block work */}
      {autoSaveError && (
        <div
          role="alert"
          className="fixed bottom-4 right-4 z-50 max-w-md flex items-center gap-2 pl-4 pr-2 py-2.5 bg-slate-900 text-slate-100 text-sm rounded-xl shadow-xl border border-slate-700"
        >
          <AlertTriangle className="w-5 h-5 text-amber-400 shrink-0" aria-hidden="true" />
          <span>Could not save your change: {autoSaveError}. Check the internet connection and try again.</span>
          <button
            type="button"
            onClick={() => setAutoSaveError(null)}
            className="h-9 w-9 shrink-0 inline-flex items-center justify-center rounded-lg text-slate-300 hover:text-white hover:bg-slate-800"
            aria-label="Close message"
            title="Close"
          >
            <X className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>
      )}
    </div>
  );
}
