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
  Pencil,
} from "lucide-react";
import { Bill, GatePass, IncidentChargeStatus } from "@/lib/types";
import ReturnsForm, { buildOutRows } from "@/components/makebill/ReturnsForm";
import { formatDate } from "@/components/makebill/shared";
import { ROUTE_PERMISSIONS } from "@/lib/auth/routePermissions";
import { isImportedBill, IMPORTED_BILL_NO_DISPATCH } from "@/lib/excel/importedBill";
import { otherChargeLines } from "@/lib/extraCharges";
import { additionsGst, billTaxRatePercent, formatINR } from "@/lib/calculations/financial";
import { useAuth } from "@/lib/auth/AuthContext";
import { DocumentActivityHistory } from "@/components/history/DocumentActivityHistory";
import AttachmentsPanel from "@/components/ui/AttachmentsPanel";
import type { EwayBill } from "@/lib/types/modules";
import BillStepBar, { getBillStepIndex } from "@/components/bill/BillStepBar";
import NextStepCard from "@/components/bill/NextStepCard";
import EditBillDialog from "@/components/bill/EditBillDialog";
import BillPartiesDialog from "@/components/bill/BillPartiesDialog";
import { invoiceStage, invoiceStageInfo } from "@/lib/books/invoiceStatus";

const todayInIndia = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date());

/** What staff can type on an item line of the bill page. Returned counts are saved only by "Goods coming back". */
interface RowState {
  deliveryLocation: string;
  pickupLocation: string;
  notes: string;
}

/**
 * The autosave body: bill boxes, each line's Note / Pickup place, note lines, and the damage charge decisions.
 * Items, quantities and rates are fixed; the server keeps them as saved.
 */
function buildSavePayload(cur: {
  rowStates: Record<string, RowState>;
  deliveryLocation: string;
  eventName: string;
  deliveryDate: string;
  billLines: any[];
  incidentDecisions: Record<string, DecisionState>;
}) {
  const lines = cur.billLines.map((it, idx) => {
    const state = cur.rowStates[it.id];
    const isNote = it.entryType === "note";
    const notes = state ? state.notes : it.notes || it.text || "";
    return {
      id: it.id,
      entryType: it.entryType || (it.productId ? "product" : "note"),
      position: idx + 1,
      productId: isNote ? undefined : it.productId,
      itemName: isNote ? notes || it.text || it.itemName : it.itemName,
      text: isNote ? notes || it.text || it.itemName : undefined,
      quantity: isNote ? 0 : it.quantity,
      days: isNote ? 0 : it.days,
      unitPrice: isNote ? 0 : it.unitPrice,
      amount: isNote ? 0 : it.amount,
      deliveryLocation: state?.deliveryLocation ?? it.deliveryLocation ?? "",
      pickupLocation: state?.pickupLocation ?? it.pickupLocation ?? "",
      notes: notes || "",
    };
  });
  const incidentDecisions = Object.entries(cur.incidentDecisions)
    .map(([id, d]) => ({ id, decision: d.decision, amount: Math.max(0, Math.round((Number(d.amount) || 0) * 100) / 100) }))
    .sort((a, b) => a.id.localeCompare(b.id));
  return {
    deliveryLocation: cur.deliveryLocation,
    eventName: cur.eventName,
    deliveryDate: cur.deliveryDate,
    documentLines: lines,
    incidentDecisions,
  };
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
  /** The receipt number the shop gives (RCPT-…) */
  paymentNumber?: string;
  receiptNumber?: string;
  /** The customer's UPI / cheque number */
  referenceNumber?: string | null;
  type?: string;
  paymentType?: string;
  paymentMethod?: string;
  amount: number;
  status?: string;
  isReversed?: boolean;
  reversalReason?: string | null;
};

/** Plain words for the stored payment codes (shown in the payments list only). */
const PAYMENT_TYPE_LABELS: Record<string, string> = {
  RENTAL_PAYMENT: "Rent",
  ADVANCE: "Advance",
  SECURITY_DEPOSIT: "Security deposit",
  DEPOSIT_REFUND: "Deposit given back",
  DAMAGE_SETTLEMENT: "Damage charges",
  REFUND: "Money given back",
  TDS: "TDS held by customer",
};
// The four ways money is taken. Older records may show another word.
const PAYMENT_METHOD_LABELS: Record<string, string> = {
  TDS: "TDS (no money)",
  CASH: "Cash",
  UPI: "UPI",
  BANK_TRANSFER: "Bank transfer",
  CHEQUE: "Cheque",
  ONLINE: "Online",
  CARD: "Card",
  OTHER: "Other",
};

/** Damage / missing decision typed on the bill page: amount kept as typed text until saved */
type DecisionState = { decision: IncidentChargeStatus; amount: string };

/** What the Change bill panel would add, worked out by the server before saving */
type AmendPreview = {
  extraDays: number;
  rentPerDay: number;
  extraRent: number;
  extraGst: number;
  newToDate: string | null;
  newGrandTotal: number;
  newBalanceDue: number;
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

  // Delivery Location, Event Name
  const [deliveryLocation, setDeliveryLocation] = useState("");
  const [eventName, setEventName] = useState("");
  const [deliveryDate, setDeliveryDate] = useState("");

  // Gate passes of this bill (each "Send goods" trip): what went out and what is still out
  const [gatePasses, setGatePasses] = useState<GatePass[]>([]);
  const [gatePassError, setGatePassError] = useState<string | null>(null);
  // Goes up on every reload, so the returns form starts fresh with the new numbers
  const [returnsVersion, setReturnsVersion] = useState(0);

  // Damage / missing charge decisions, one per damage record (saved by the autosave)
  const [incidentDecisions, setIncidentDecisions] = useState<Record<string, DecisionState>>({});

  // "Send goods" box: pieces to send now, per item
  const [showSendDialog, setShowSendDialog] = useState(false);
  const [sendQty, setSendQty] = useState<Record<string, string>>({});
  const [sendError, setSendError] = useState<string | null>(null);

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
    deliveryLocation,
    eventName,
    deliveryDate,
    billLines,
    incidentDecisions,
  });

  // True once goods have left on a gate pass. From then on physical return quantities can only be changed through the
  // formal return endpoint, so the autosave must not resend them (the server rejects it).
  const dispatchedRef = React.useRef(false);

  // Keep stateRef up to date
  React.useEffect(() => {
    stateRef.current = {
      rowStates,
      deliveryLocation,
      eventName,
      deliveryDate,
      billLines,
      incidentDecisions,
    };
  }, [rowStates, deliveryLocation, eventName, deliveryDate, billLines, incidentDecisions]);

  // Inline Amend Panel State ("Change bill": a later to-date or extra days; the server works out the extra days rent)
  const [showAmendPanel, setShowAmendPanel] = useState(false);
  const [amendReason, setAmendReason] = useState("");
  const [amendReturnDate, setAmendReturnDate] = useState("");
  const [amendExtraDays, setAmendExtraDays] = useState("");
  const [amendNotes, setAmendNotes] = useState("");
  const [amendPreview, setAmendPreview] = useState<AmendPreview | null>(null);
  const [amendPreviewError, setAmendPreviewError] = useState<string | null>(null);
  const [amendPreviewLoading, setAmendPreviewLoading] = useState(false);

  // Inline Payment Panel State
  const [showPaymentPanel, setShowPaymentPanel] = useState(false);
  const [paymentAmount, setPaymentAmount] = useState<number>(0);
  const [paymentType, setPaymentType] = useState("RENTAL_PAYMENT");
  const [paymentMethod, setPaymentMethod] = useState("CASH");
  const [paymentDate, setPaymentDate] = useState(todayInIndia());
  const [referenceNumber, setReferenceNumber] = useState("");
  const [paymentNotes, setPaymentNotes] = useState("");
  // TDS a company customer cut from this rent payment (optional)
  const [tdsAmount, setTdsAmount] = useState<number>(0);
  // TDS held as a % of the bill before GST ("" = typed as ₹ or none)
  const [tdsPercent, setTdsPercent] = useState<string>("");

  // Finish bill: only a closing note (money is taken in Payments, never here)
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

  // "Edit bill" box (items, rates, charges and discount; a finished bill too, for the owner or admin)
  const [showChangeItems, setShowChangeItems] = useState(false);
  // "Billed to" and "Shipped to" dialog
  const [showParties, setShowParties] = useState(false);

  // Section briefly outlined after the "Next step" button scrolls to it
  const [flashSection, setFlashSection] = useState<string | null>(null);

  const fetchBill = async () => {
    try {
      setLoading(true);
      const res = await fetchWithAuth(`/api/bills/${billId}`);
      if (!res.ok) throw new Error("Bill not found");
      const data: Bill = await res.json();
      dispatchedRef.current =
        (data.totalDispatched || 0) > 0 || !["ACTIVE", "ISSUED", "DRAFT"].includes(String(data.status));

      // Each "Send goods" trip: what went out and what is still out (the returns form and Send goods use this)
      setGatePassError(null);
      if (dispatchedRef.current) {
        try {
          const gpRes = await fetchWithAuth(`/api/operations/gate-passes?billId=${encodeURIComponent(data.id)}`);
          const gpData = await gpRes.json().catch(() => null);
          if (gpRes.status === 403) throw new Error("You do not have permission to see the goods sent for this bill.");
          if (!gpRes.ok) throw new Error(gpData?.error || "Could not load the goods sent for this bill.");
          setGatePasses((Array.isArray(gpData) ? gpData : gpData?.gatePasses || []).filter((g: GatePass) => g.billId === data.id));
        } catch (e: any) {
          setGatePasses([]);
          setGatePassError(e?.message || "Could not load the goods sent for this bill.");
        }
      } else {
        setGatePasses([]);
      }
      setReturnsVersion((v) => v + 1);

      // Damage / missing decisions as saved (amount shown only when charged)
      const decisions: Record<string, DecisionState> = {};
      for (const inc of data.incidents || []) {
        decisions[inc.id] = {
          decision: inc.chargeApprovalStatus || "PENDING_DECISION",
          amount:
            inc.chargeApprovalStatus === "ADD_CHARGE"
              ? String(inc.finalApprovedCharge || "")
              : inc.proposedCharge
              ? String(inc.proposedCharge)
              : "",
        };
      }
      setIncidentDecisions(decisions);
      stateRef.current.incidentDecisions = decisions;
      setBill(data);

      setAmendReturnDate(String(data.expectedReturnDate || data.rentalEndDate || "").slice(0, 10));
      setAmendExtraDays("");
      setAmendPreview(null);
      setAmendPreviewError(null);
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
      setPaymentAmount(data.balanceDue > 0 ? data.balanceDue : 0);

      // Populate bill lines preserving document notes and products
      const branchesList = data.branches || [];
      const flat = (data.documentLines && data.documentLines.length > 0)
        ? data.documentLines
        : branchesList.length > 0
        ? branchesList.flatMap((b: any) => b.items || [])
        : data.items || [];

      setBillLines(flat);

      // What can be typed on each line: Placed at and Note (returned counts come from "Goods coming back")
      const initialStates: Record<string, RowState> = {};
      flat.forEach((item: any) => {
        initialStates[item.id] = {
          deliveryLocation: item.deliveryLocation || item.pickupLocation || data.deliveryLocation || "",
          pickupLocation: item.pickupLocation || item.deliveryLocation || data.deliveryLocation || "",
          notes: item.notes || item.text || "",
        };
      });
      setRowStates(initialStates);
      stateRef.current.rowStates = initialStates;
      stateRef.current.billLines = flat;
      stateRef.current.deliveryLocation = data.placeOfSupply || data.deliveryLocation || "";
      stateRef.current.eventName = data.eventName || "";
      stateRef.current.deliveryDate = data.deliveryDate || "";

      // Baseline of what is saved, so loading the page does not save anything
      lastSavedPayloadRef.current = JSON.stringify(buildSavePayload(stateRef.current));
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
    // Other screens send staff here to take money: open the payment form straight away
    if (hash === "payments" && bill.status !== "CANCELLED") {
      const due = Number(bill.balanceDue || 0);
      const held = Number(bill.securityDepositHeld || 0);
      const extra = Number(bill.customerCredit || 0);
      if (bill.status !== "CLOSED" && due > 0) {
        setPaymentType("RENTAL_PAYMENT");
        setPaymentAmount(due);
        setShowPaymentPanel(true);
      } else if (extra > 0) {
        setPaymentType("REFUND");
        setPaymentAmount(extra);
        setShowPaymentPanel(true);
      } else if (held > 0) {
        setPaymentType("DEPOSIT_REFUND");
        setPaymentAmount(held);
        setShowPaymentPanel(true);
      }
    }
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

  // Change bill: ask the server what the new to-date / extra days would add (nothing is saved), shortly after typing
  useEffect(() => {
    if (!showAmendPanel || !bill) return;
    const currentTo = String(bill.expectedReturnDate || bill.rentalEndDate || "").slice(0, 10);
    const days = amendExtraDays.trim();
    const dateChanged = Boolean(amendReturnDate) && amendReturnDate !== currentTo;
    if (!dateChanged && (days === "" || Number(days) === 0)) {
      setAmendPreview(null);
      setAmendPreviewError(null);
      return;
    }
    let ignore = false;
    const t = window.setTimeout(async () => {
      setAmendPreviewLoading(true);
      try {
        const res = await fetchWithAuth(`/api/bills/${bill.id}/amend`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            preview: true,
            newExpectedReturnDate: dateChanged ? amendReturnDate : undefined,
            additionalRentalDays: days === "" ? undefined : days,
          }),
        });
        const data = await res.json().catch(() => ({}));
        if (ignore) return;
        if (!res.ok) throw new Error(data.error || "Could not work out the extra days rent.");
        setAmendPreview(data.preview as AmendPreview);
        setAmendPreviewError(null);
      } catch (e: any) {
        if (ignore) return;
        setAmendPreview(null);
        setAmendPreviewError(e?.message || "Could not work out the extra days rent.");
      } finally {
        if (!ignore) setAmendPreviewLoading(false);
      }
    }, 400);
    return () => {
      ignore = true;
      window.clearTimeout(t);
    };
  }, [showAmendPanel, amendReturnDate, amendExtraDays, bill?.id, bill?.expectedReturnDate]); // eslint-disable-line react-hooks/exhaustive-deps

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
  // A finished bill: only the owner or an admin can delete it (it moves to Cancelled bills, payments taken back)
  const isFinishedBill = ["CLOSED", "SETTLED", "PAID"].includes(String(bill.status));
  const canDeleteBill = isFinishedBill && (isSuperAdmin || isAdmin);
  const canEditAttachments =
    (isSuperAdmin || hasPermission("bills:amend") || hasPermission("bills:create") || hasPermission("dispatch:manage")) && !isCancelled;
  const canRecordReturn =
    ((bill.totalDispatched || 0) > 0 || !["ACTIVE", "ISSUED", "DRAFT"].includes(String(bill.status))) &&
    bill.status !== "CLOSED" &&
    bill.status !== "CANCELLED";
  // Same permissions the server asks for
  const canSaveReturns = isSuperAdmin || ROUTE_PERMISSIONS.returnsProcess.some((p) => hasPermission(p));
  // An old bill from Import old records never sends goods (the server refuses it too)
  const importedOldBill = isImportedBill(bill);
  // Edit bill: items, rates, charges and discount. A finished bill only by the owner or admin (the server checks the same,
  // keeps pieces already sent, and never lets the total drop below money already paid)
  // Billed to / Shipped to: like Edit bill, a finished bill only by the owner or admin
  const canChangeParties =
    !isCancelled && (bill.status === "CLOSED" ? isSuperAdmin || isAdmin : isSuperAdmin || hasPermission("bills:amend"));
  const canEditBill =
    !isCancelled &&
    !importedOldBill &&
    (bill.status === "CLOSED" ? isSuperAdmin || isAdmin : isSuperAdmin || hasPermission("bills:amend"));
  const canSendGoods = !importedOldBill && (isSuperAdmin || ROUTE_PERMISSIONS.dispatch.some((p) => hasPermission(p)));
  // A bill that has not been dispatched yet has nothing dispatched or returned, whatever the pre-filled return fields say
  // A cancelled bill was never dispatched (cancelling is refused once goods go out)
  const isUndispatched = !bill.totalDispatched && (bill.status === "ACTIVE" || bill.status === "ISSUED" || bill.status === "CANCELLED");
  const totalDispatched = isUndispatched ? 0 : Number(bill.totalDispatched || 0);

  // Counts as saved by "Goods coming back" (never worked out from what was sent)
  const liveGood = isUndispatched ? 0 : Number(bill.totalReturnedGood || 0);
  const liveDamaged = isUndispatched ? 0 : Number(bill.totalDamaged || 0);
  const liveMissing = isUndispatched ? 0 : Number(bill.totalMissing || 0);
  const totalAccounted = liveGood + liveDamaged + liveMissing;
  const stillOut = Math.max(0, totalDispatched - totalAccounted);

  // Gate pass lines that still have goods out (what the returns form shows)
  const { rows: outRows, sentLines } = buildOutRows(bill, gatePasses);

  // What each item still has to go out: on the bill − already sent on earlier trips
  const sentByProduct = new Map<string, number>();
  for (const gp of gatePasses) {
    for (const gi of gp.items || []) {
      if (gi.productId) sentByProduct.set(gi.productId, (sentByProduct.get(gi.productId) || 0) + Number(gi.quantityDispatched || 0));
    }
  }
  const toSendRows = (() => {
    const map = new Map<string, { productId: string; itemName: string; sizeSpec?: string; ordered: number; sent: number }>();
    for (const l of productLines) {
      if (!l.productId) continue;
      const cur = map.get(l.productId) || { productId: l.productId, itemName: l.itemName, sizeSpec: l.sizeSpec, ordered: 0, sent: 0 };
      cur.ordered += Math.max(0, Number(l.quantity) || 0);
      map.set(l.productId, cur);
    }
    for (const r of map.values()) r.sent = sentByProduct.get(r.productId) || 0;
    return Array.from(map.values()).map((r) => ({ ...r, left: Math.max(0, r.ordered - r.sent) }));
  })();
  const piecesLeftToSend = toSendRows.reduce((s, r) => s + r.left, 0);

  // Damage / missing records, each with its decision as typed on this page
  const incidents = (bill.incidents || []).filter((i) => Number(i.quantityAffected || 0) > 0);
  const decisionOf = (inc: { id: string; chargeApprovalStatus?: IncidentChargeStatus; finalApprovedCharge?: number }): DecisionState =>
    incidentDecisions[inc.id] || { decision: inc.chargeApprovalStatus || "PENDING_DECISION", amount: String(inc.finalApprovedCharge || "") };
  // "Charge customer" without an amount is not decided yet
  const isOpenDecision = (d: DecisionState) => d.decision === "PENDING_DECISION" || (d.decision === "ADD_CHARGE" && !(Number(d.amount) > 0));
  const hasPendingDecisions = incidents.some((inc) => isOpenDecision(decisionOf(inc)));
  const liveIncidentCharges = incidents.reduce((s, inc) => {
    const d = decisionOf(inc);
    return s + (d.decision === "ADD_CHARGE" ? Math.max(0, Number(d.amount) || 0) : 0);
  }, 0);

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
        return <span className={`${badgeCls} bg-orange-50 text-orange-800 border-orange-200`}><PackageCheck className="w-4 h-4" aria-hidden="true" /> Goods back</span>;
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

    // Line notes, pickup places, note lines and damage charge decisions. Returned counts are never sent from here.
    const payloadStr = JSON.stringify(buildSavePayload(stateRef.current));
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
                incidents: data.bill?.incidents ?? prev.incidents,
                paymentStatus: data.bill?.paymentStatus ?? prev.paymentStatus,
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

  // A line's Note or Pickup place was typed: keep it and save shortly after
  const updateRowState = (
    itemId: string,
    updates: Partial<RowState>,
    immediate = false
  ) => {
    const current = stateRef.current.rowStates[itemId] || { deliveryLocation: "", pickupLocation: "", notes: "" };
    const nextMap = { ...stateRef.current.rowStates, [itemId]: { ...current, ...updates } };
    stateRef.current.rowStates = nextMap;
    setRowStates(nextMap);
    triggerAutoSave(immediate);
  };

  // A damage charge decision or amount was changed: keep it and save (the bill total follows)
  const updateDecision = (incidentId: string, next: DecisionState, immediate = false) => {
    const map = { ...stateRef.current.incidentDecisions, [incidentId]: next };
    stateRef.current.incidentDecisions = map;
    setIncidentDecisions(map);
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
    const lines = [...stateRef.current.billLines, newNote];
    stateRef.current.billLines = lines;
    setBillLines(lines);
    updateRowState(newNote.id, { notes: "" }, true);
  };

  // Only note lines can be removed here (items stay on the bill)
  const handleRemoveBillLine = (lineId: string) => {
    if (!bill || isLocked) return;
    const lines = stateRef.current.billLines.filter((l: any) => l.id !== lineId || l.entryType !== "note");
    stateRef.current.billLines = lines;
    setBillLines(lines);
    triggerAutoSave(true);
  };

  // CHANGE BILL: a later to-date or extra days. The server adds the extra days rent (shown before saving).
  const handleAmendBill = async () => {
    if (!amendReason.trim()) {
      setActionError("Please write why you are changing this bill.");
      return;
    }
    const days = amendExtraDays.trim();
    if (days !== "" && !(Number.isInteger(Number(days)) && Number(days) >= 0)) {
      setActionError("Extra days must be a whole number, like 1 or 2.");
      return;
    }
    const currentTo = String(bill.expectedReturnDate || bill.rentalEndDate || "").slice(0, 10);
    const dateChanged = Boolean(amendReturnDate) && amendReturnDate !== currentTo;

    setActionError(null);
    setActionSuccess(null);
    setSubmitting(true);

    try {
      const res = await fetchWithAuth(`/api/bills/${bill.id}/amend`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          reason: amendReason,
          newExpectedReturnDate: dateChanged ? amendReturnDate : undefined,
          additionalRentalDays: days === "" ? undefined : days,
          notes: amendNotes,
        }),
      });

      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "The bill could not be changed.");

      setActionSuccess(
        amendPreview && amendPreview.extraRent > 0
          ? `Bill ${bill.billNumber} changed. Extra days rent ${formatINR(amendPreview.extraRent)} added.`
          : `Bill ${bill.billNumber} changed.`
      );
      setShowAmendPanel(false);
      setAmendReason("");
      setAmendExtraDays("");
      setAmendNotes("");
      setAmendPreview(null);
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
      setCancelError(isFinishedBill ? "Please write why this bill is being deleted." : "Please write why this bill is being cancelled.");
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
    const tds = paymentType === "RENTAL_PAYMENT" ? Math.max(0, Number(tdsAmount) || 0) : 0;
    // Only TDS (no money now): saved as a TDS line
    const tdsOnly = paymentType === "RENTAL_PAYMENT" && (!paymentAmount || paymentAmount <= 0) && tds > 0;
    if (!tdsOnly && (!paymentAmount || paymentAmount <= 0)) {
      setActionError(paymentType === "REFUND" || paymentType === "DEPOSIT_REFUND" ? "Please type the amount given back." : "Please type the amount received.");
      return;
    }
    // Rent, advance and damage charges (and TDS) cannot be more than what is left to pay (the server checks this too)
    if (
      ["RENTAL_PAYMENT", "ADVANCE", "DAMAGE_SETTLEMENT"].includes(paymentType) &&
      (Number(paymentAmount) || 0) + tds > Number(bill.balanceDue || 0) + 0.005
    ) {
      setActionError(
        tds > 0
          ? `The balance is only ${formatINR(Math.max(0, Number(bill.balanceDue || 0)))}. The amount and the TDS together must be that much or less.`
          : `The balance is only ${formatINR(Math.max(0, Number(bill.balanceDue || 0)))}. Type that much or less.`
      );
      return;
    }
    if (paymentType === "REFUND" && paymentAmount > Number(bill.customerCredit || 0) + 0.005) {
      setActionError(`The customer paid only ${formatINR(Number(bill.customerCredit || 0))} more than the bill. Give back that much or less.`);
      return;
    }
    if (paymentDate && paymentDate > todayInIndia()) {
      setActionError("The payment date cannot be in the future. Check the date.");
      return;
    }

    setActionError(null);
    setActionSuccess(null);
    setSubmitting(true);

    try {
      const res = await fetchWithAuth(`/api/bills/${bill.id}/payments`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(
          tdsOnly
            ? { amount: tds, paymentType: "TDS", paymentDate, referenceNumber, notes: paymentNotes || (Number(tdsPercent) > 0 ? `TDS ${Number(tdsPercent)}% held` : "") }
            : {
                amount: paymentAmount,
                paymentType,
                paymentMethod,
                paymentDate,
                referenceNumber,
                notes: paymentNotes,
                ...(tds > 0 ? { tdsAmount: tds, ...(Number(tdsPercent) > 0 ? { tdsPercent: Number(tdsPercent) } : {}) } : {}),
              }
        ),
      });

      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "The payment could not be saved.");

      setActionSuccess(
        tdsOnly
          ? `TDS of ${formatINR(tds)} noted. Saved.`
          : paymentType === "DEPOSIT_REFUND"
          ? `Deposit of ${formatINR(paymentAmount)} given back. Saved.`
          : paymentType === "REFUND"
          ? `${formatINR(paymentAmount)} given back to the customer. Saved as credit note ${data.payment?.paymentNumber || ""}.`
          : `Payment of ${formatINR(paymentAmount)} saved${tds > 0 ? `, with TDS of ${formatINR(tds)}` : ""}.`
      );
      if (paymentType === "DEPOSIT_REFUND" || paymentType === "REFUND") setPaymentType("RENTAL_PAYMENT");
      setShowPaymentPanel(false);
      setReferenceNumber("");
      setPaymentNotes("");
      setTdsAmount(0);
      setTdsPercent("");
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

  // FINISH BILL. Money is taken in Payments first; only the owner or admin may finish with money still due.
  const handleCloseBill = async (ownerOverride = false) => {
    setActionError(null);
    setActionSuccess(null);

    if (hasPendingDecisions) {
      setActionError("Decide the damage charges first. For each damaged or missing item, choose Charge customer or No charge.");
      return;
    }
    if (depositHeld > 0) {
      setActionError(`Give the deposit back first. ${formatINR(depositHeld)} security deposit is held (Payments → Give deposit back).`);
      return;
    }
    if (bill.balanceDue > 0 && !ownerOverride) {
      setActionError(`Take the payment first. ${formatINR(bill.balanceDue)} is still to pay (Payments → Take payment).`);
      return;
    }

    const question = ownerOverride
      ? `Finish bill ${bill.billNumber} with ${formatINR(bill.balanceDue)} still not paid? The balance stays unpaid and the bill is locked.`
      : `Finish bill ${bill.billNumber}? After this the bill is locked and cannot be changed.`;
    if (!confirm(question)) {
      return;
    }

    setSubmitting(true);

    try {
      const res = await fetchWithAuth(`/api/bills/${bill.id}/close`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          notes: closureNotes,
          ...(ownerOverride ? { allowOutstandingClose: true } : {}),
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "The bill could not be finished.");
      setActionSuccess(`Bill ${bill.billNumber} is finished.`);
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

  // SEND GOODS: opens a box asking how many of each item go now (filled with everything still to send)
  const openSendDialog = () => {
    setSendError(null);
    setSendQty(Object.fromEntries(toSendRows.map((r) => [r.productId, String(r.left)])));
    setShowSendDialog(true);
  };

  const handleDispatch = async () => {
    setSendError(null);
    const items: { productId: string; quantity: number }[] = [];
    for (const r of toSendRows) {
      const raw = String(sendQty[r.productId] ?? "").trim();
      const q = raw === "" ? 0 : Number(raw);
      if (!Number.isFinite(q) || !Number.isInteger(q) || q < 0) {
        setSendError(`"${r.itemName}": type a whole number of pieces (0, 1, 2 …).`);
        return;
      }
      if (q > r.left) {
        setSendError(`"${r.itemName}": only ${r.left} still to send.`);
        return;
      }
      if (q > 0) items.push({ productId: r.productId, quantity: q });
    }
    if (items.length === 0) {
      setSendError("Type how many pieces go now.");
      return;
    }
    setSubmitting(true);
    try {
      const res = await fetchWithAuth(`/api/bills/${bill.id}/dispatch`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ items }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.success) throw new Error(data.error || "The goods could not be sent.");
      setShowSendDialog(false);
      setActionSuccess(GOODS_SENT_MESSAGE);
      fetchBill();
      setHistoryRefreshKey((k) => k + 1);
    } catch (e: any) {
      setSendError(e.message || "The goods could not be sent.");
    } finally {
      setSubmitting(false);
    }
  };

  // After "Save returned goods" in the returns form: reload the bill, stock and what is still out
  const onReturnsSaved = async () => {
    setActionError(null);
    await fetchBill();
    setActionSuccess("Returned goods saved. Stock updated.");
    setHistoryRefreshKey((k) => k + 1);
  };

  // WhatsApp Share Action
  // A bill is a Draft until it is shared, printed, downloaded or marked as sent.
  // A bill changed after it was sent is sent again the same way (the server then clears the "changed" mark).
  const markSent = async () => {
    if (!bill || (bill.sentAt && !bill.changedAfterSentAt) || bill.status === "CANCELLED") return;
    try {
      const res = await fetch(`/api/bills/${bill.id}/sent`, { method: "POST", credentials: "include" });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.sentAt) setBill((prev) => (prev ? { ...prev, sentAt: data.sentAt, changedAfterSentAt: null } : prev));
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
        if (!bill.sentAt || bill.changedAfterSentAt) {
          setBill((prev) => (prev ? { ...prev, sentAt: new Date().toISOString(), changedAfterSentAt: null } : prev));
        }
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
      text: canEditBill
        ? "Nothing more to do. To fix a mistake on this bill, press Edit bill at the top."
        : "Nothing more to do. You can still print the bill or send it on WhatsApp.",
      done: true,
    };
  } else if (bill.status === "DRAFT") {
    nextStep = {
      title: "Draft bill",
      text: "This bill is still a draft. Goods can be sent once it is booked.",
    };
  } else if ((bill.status === "ISSUED" || bill.status === "ACTIVE") && importedOldBill) {
    nextStep = {
      title: "Old bill",
      text: IMPORTED_BILL_NO_DISPATCH,
    };
  } else if (bill.status === "ISSUED" || bill.status === "ACTIVE") {
    nextStep = {
      title: "Send goods",
      text: "The booking is ready. When the goods leave the godown, press Send goods. The stock count will go down.",
      kind: canSendGoods ? "send" : undefined,
    };
  } else if (stepIndex === 1 && canRecordReturn) {
    nextStep = {
      title: "Record returned goods",
      text:
        (bill.status === "PARTIALLY_RETURNED"
          ? "Some goods have come back. When the rest come back, record them under Goods coming back."
          : "Goods are with the customer. When they come back, record them under Goods coming back.") +
        (piecesLeftToSend > 0 ? ` ${piecesLeftToSend} pieces are not sent yet: press Send goods under Goods coming back.` : ""),
      kind: "returns",
    };
  } else if (stepIndex >= 2 && hasPendingDecisions) {
    nextStep = {
      title: "Decide damage charges",
      text: "Some goods came back damaged or missing. For each one, choose Charge customer or No charge.",
      kind: "decide",
    };
  } else if (stepIndex >= 2 && !isLocked && Number(bill.customerCredit || 0) > 0.005) {
    nextStep = {
      title: "Give money back",
      text: `The customer paid ${formatINR(Number(bill.customerCredit || 0))} more than the bill. Give it back, then finish the bill.`,
      kind: "pay",
    };
  } else if (stepIndex >= 2 && !isLocked && bill.balanceDue > 0) {
    nextStep = {
      title: "Take payment",
      text: `All goods are back. The customer still has to pay ${formatINR(bill.balanceDue)}.`,
      kind: "pay",
    };
  } else if (stepIndex >= 2 && !isLocked && depositHeld > 0) {
    nextStep = {
      title: "Give the deposit back",
      text: `The bill is paid. Give the ${formatINR(depositHeld)} security deposit back to the customer, then finish the bill.`,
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
    pay: {
      label:
        !isLocked && bill.balanceDue > 0
          ? "Take payment"
          : Number(bill.customerCredit || 0) > 0.005
          ? "Give money back"
          : "Give deposit back",
      icon: <Wallet className="w-5 h-5" aria-hidden="true" />,
      busyBlocks: false,
    },
    finish: { label: "Finish bill", icon: <CheckCircle2 className="w-5 h-5" aria-hidden="true" />, busyBlocks: true },
  };
  const nextAction = nextStep?.kind ? NEXT_ACTIONS[nextStep.kind] : undefined;

  // Opens the payment form: for the balance when money is due, otherwise to give the deposit back
  const openPaymentPanel = () => {
    if (!isLocked && bill.balanceDue > 0) {
      setPaymentType("RENTAL_PAYMENT");
      setPaymentAmount(bill.balanceDue);
    } else if (Number(bill.customerCredit || 0) > 0.005) {
      setPaymentType("REFUND");
      setPaymentAmount(Number(bill.customerCredit || 0));
    } else if (depositHeld > 0) {
      setPaymentType("DEPOSIT_REFUND");
      setPaymentAmount(depositHeld);
    }
    setShowPaymentPanel(true);
    goToSection("payments");
  };

  const runNextStep = (kind: NextKind) => {
    if (kind === "send") openSendDialog();
    else if (kind === "returns") goToSection("returns");
    else if (kind === "decide") goToSection("damage");
    else if (kind === "pay") openPaymentPanel();
    else if (kind === "finish") handleCloseBill();
  };

  // Every payment, taken-back ones too (shown struck through; they do not count in the totals)
  const payments: PaymentRow[] =
    (bill.payments as unknown as PaymentRow[] | undefined) ||
    (bill as unknown as { paymentRecords?: PaymentRow[] }).paymentRecords ||
    [];
  const livePayments = payments.filter((p) => !p.isReversed && p.status !== "REVERSED");

  // TDS held by the customer: a % of the bill before GST, less TDS already noted on this bill
  const billBeforeGst = Math.max(0, Math.round((Number(bill.grandTotal || 0) - Number(bill.totalTax || 0)) * 100) / 100);
  const tdsAlreadyNoted = livePayments.filter((p) => p.paymentType === "TDS").reduce((s, p) => s + Number(p.amount || 0), 0);
  // Set the TDS; the money received becomes the rest of the balance when it was the full balance (or is now too much)
  const setTdsAndAmount = (next: number) => {
    const bal = Math.max(0, Number(bill.balanceDue || 0));
    const prev = Number(tdsAmount) || 0;
    setTdsAmount(next);
    setPaymentAmount((amt) => {
      const a = Number(amt) || 0;
      if (Math.abs(a + prev - bal) < 0.01 || a + next > bal + 0.005) return Math.max(0, Math.round((bal - next) * 100) / 100);
      return a;
    });
  };
  const chooseTdsPercent = (pctText: string) => {
    setTdsPercent(pctText);
    const pct = Math.min(100, Number(pctText));
    if (!pctText || !Number.isFinite(pct) || pct <= 0) {
      setTdsAndAmount(0);
      return;
    }
    // TDS is rounded to whole rupees
    setTdsAndAmount(Math.max(0, Math.round((pct / 100) * billBeforeGst - tdsAlreadyNoted)));
  };
  const totalPaidSoFar = (bill.amountPaid || 0) + (bill.advancePaid || 0) + (bill.depositAdjustment || 0);
  const incidentCharges =
    (bill.approvedDamageCharges || 0) + (bill.approvedMissingCharges || 0) || liveIncidentCharges;

  const decisionCls = (decision: IncidentChargeStatus) =>
    decision === "ADD_CHARGE"
      ? "bg-rose-50 text-rose-800 border-rose-300"
      : decision === "PENDING_DECISION"
      ? "bg-amber-50 text-amber-900 border-amber-300"
      : "bg-white text-slate-800 border-slate-300";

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

        {/* Money is never taken here: the payment form is under Payments */}
        {hasPendingDecisions ? (
          <div className="p-4 bg-amber-50 border border-amber-200 rounded-xl flex flex-wrap items-center justify-between gap-3">
            <p className="text-sm text-amber-900">
              <span className="font-semibold">Decide the damage charges first.</span> For each damaged or missing item, choose Charge customer or No charge.
            </p>
            <button type="button" onClick={() => goToSection("damage")} className={secondaryBtnCls}>
              <Scale className="w-5 h-5" aria-hidden="true" /> Decide damage charges
            </button>
          </div>
        ) : bill.balanceDue > 0.005 ? (
          <div className="p-4 bg-rose-50 border border-rose-200 rounded-xl flex flex-wrap items-center justify-between gap-3">
            <p className="text-sm text-rose-900">
              <span className="font-semibold">Take the payment first.</span> {formatINR(bill.balanceDue)} is still to pay on this bill.
            </p>
            <button type="button" onClick={openPaymentPanel} className={primaryBtnCls}>
              <Wallet className="w-5 h-5" aria-hidden="true" /> Take payment
            </button>
          </div>
        ) : depositHeld > 0.005 ? (
          <div className="p-4 bg-amber-50 border border-amber-200 rounded-xl flex flex-wrap items-center justify-between gap-3">
            <p className="text-sm text-amber-900">
              <span className="font-semibold">Give the deposit back first.</span> {formatINR(depositHeld)} security deposit is held on this bill.
            </p>
            <button type="button" onClick={openPaymentPanel} className={primaryBtnCls}>
              <Wallet className="w-5 h-5" aria-hidden="true" /> Give deposit back
            </button>
          </div>
        ) : (
          <>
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
              <button type="button" onClick={() => handleCloseBill()} disabled={submitting} className={inMoreOptions ? secondaryBtnCls : primaryBtnCls}>
                <CheckCircle2 className="w-5 h-5" aria-hidden="true" />
                Finish bill
              </button>
            </div>
          </>
        )}

        {/* Owner / admin only: finish even though money is still due (the balance stays unpaid) */}
        {(isSuperAdmin || isAdmin) && !hasPendingDecisions && depositHeld <= 0.005 && bill.balanceDue > 0.005 && (
          <div className="pt-3 border-t border-slate-100 flex flex-wrap items-center justify-between gap-2">
            <p className="text-sm text-slate-600">Owner only: finish this bill without the payment. The balance stays unpaid.</p>
            <button type="button" onClick={() => handleCloseBill(true)} disabled={submitting} className={smallBtnCls}>
              Finish without payment
            </button>
          </div>
        )}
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
          {canEditBill && (
            <button
              type="button"
              onClick={() => {
                if (!isLocked) triggerAutoSave(true);
                setShowChangeItems(true);
              }}
              className="h-10 px-4 inline-flex items-center gap-2 text-sm font-semibold text-white bg-blue-700 rounded-lg hover:bg-blue-800 transition"
            >
              <Pencil className="w-4 h-4" aria-hidden="true" />
              Edit bill
            </button>
          )}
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

      {/* Changed after it was sent: send the new bill again */}
      {!isCancelled && bill.sentAt && bill.changedAfterSentAt && (
        <div className="p-4 bg-amber-50 border border-amber-300 rounded-xl flex flex-col md:flex-row md:items-center justify-between gap-3">
          <div className="flex items-start gap-3">
            <AlertTriangle className="w-5 h-5 text-amber-700 mt-0.5 shrink-0" aria-hidden="true" />
            <div>
              <p className="text-base font-semibold text-amber-950">This bill was changed after it was sent</p>
              <p className="text-sm text-amber-900 mt-0.5">
                The customer has the old bill. Send the new bill again on WhatsApp, or print it and give it.
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2 flex-wrap">
            <button
              type="button"
              onClick={() => setShowWhatsAppInput(true)}
              className="h-10 px-4 inline-flex items-center gap-2 text-sm font-semibold text-white bg-emerald-700 rounded-lg hover:bg-emerald-800"
            >
              <Share2 className="w-4 h-4" aria-hidden="true" />
              Send again on WhatsApp
            </button>
            <a href={`/api/documents/bill/${bill.id}/pdf`} target="_blank" rel="noreferrer" onClick={markSent} className={smallBtnCls}>
              <Printer className="w-4 h-4 text-blue-700" aria-hidden="true" />
              Print new bill
            </a>
            <button type="button" onClick={markSent} className={smallBtnCls} title="The new bill was given to the customer another way">
              <CheckCircle2 className="w-4 h-4 text-blue-700" aria-hidden="true" />
              Already sent
            </button>
          </div>
        </div>
      )}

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
            <div className="flex items-center justify-between gap-2">
              <div className="text-xs font-medium text-slate-500">Billed to</div>
              {canChangeParties && (
                <button type="button" onClick={() => setShowParties(true)} className="text-sm font-medium text-blue-700 hover:underline">
                  Change
                </button>
              )}
            </div>
            <div className="text-base font-semibold text-slate-900">{bill.customerName}</div>
            {bill.customerPhone && (
              <div className="text-slate-700">
                Phone: <span className="font-medium text-slate-900">{bill.customerPhone}</span>
              </div>
            )}
            {bill.customerAddress && <div className="text-slate-600 whitespace-pre-line">{bill.customerAddress}</div>}
            {bill.customerGstin && <div className="text-xs text-slate-600 font-mono">GSTIN: {bill.customerGstin}</div>}
            <div className="pt-2 mt-2 border-t border-slate-200">
              <div className="text-xs font-medium text-slate-500">Shipped to</div>
              {bill.shipToName || bill.shipToAddress ? (
                <>
                  {bill.shipToName && <div className="font-medium text-slate-900">{bill.shipToName}</div>}
                  {bill.shipToAddress && <div className="text-slate-600 whitespace-pre-line">{bill.shipToAddress}</div>}
                </>
              ) : (
                <div className="text-slate-600">Same as Billed to</div>
              )}
            </div>
            {bill.customerId && (isSuperAdmin || (hasPermission("customers:view") && hasPermission("bills:view"))) && (
              <Link
                href={`/customers/${bill.customerId}/statement`}
                className="inline-block pt-1 text-sm font-medium text-blue-700 hover:underline"
              >
                Statement of all bills
              </Link>
            )}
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

      {showParties && (
        <BillPartiesDialog
          bill={bill}
          onClose={() => setShowParties(false)}
          onSaved={async () => {
            setShowParties(false);
            setHistoryRefreshKey((k) => k + 1);
            setActionError(null);
            setActionSuccess(
              `Billed to / Shipped to saved. The bill prints the new details.${bill.sentAt ? " Send the new bill to the customer again (yellow box at the top)." : ""}`
            );
            await fetchBill();
          }}
        />
      )}

      {showChangeItems && (
        <EditBillDialog
          bill={bill}
          lines={productLines.map((l: any) => ({
            id: l.id,
            productId: l.productId,
            itemName: l.itemName,
            sizeSpec: l.sizeSpec,
            quantity: Number(l.quantity) || 0,
            unitPrice: Number(l.unitPrice) || 0,
            days: Number(l.days) || undefined,
          }))}
          sentByProduct={sentByProduct}
          onClose={() => setShowChangeItems(false)}
          onSaved={async (saved) => {
            setShowChangeItems(false);
            setHistoryRefreshKey((k) => k + 1);
            setActionError(null);
            if (saved) {
              const due = Number(saved.balanceDue || 0);
              const stillFinished = bill.status === "CLOSED" && due <= 0.005;
              const movedTo =
                saved.billNumber && saved.billNumber !== bill.billNumber
                  ? ` Now billed by ${(saved.companySnapshot as { name?: string } | null)?.name || "the new company"} as bill ${saved.billNumber}.`
                  : "";
              setActionSuccess(
                `Bill saved. New total ${formatINR(Number(saved.grandTotal || 0))}.` +
                  (bill.sentAt ? " Send the new bill to the customer again (yellow box at the top)." : "") +
                  movedTo +
                  (stillFinished && Number(saved.customerCredit || 0) <= 0.005
                    ? " It is still fully paid, so it stays finished."
                    : due > 0.005
                    ? ` ${formatINR(due)} is still to pay.${bill.status === "CLOSED" ? " The bill is open again: take the payment, then press Finish bill." : ""}`
                    : Number(saved.customerCredit || 0) > 0.005
                    ? ` The customer paid ${formatINR(Number(saved.customerCredit || 0))} more than this. Press Give money back under Payments${bill.status === "CLOSED" ? ", then Finish bill" : ""}.`
                    : "")
              );
            }
            await fetchBill();
          }}
        />
      )}

      {/* 2. Items */}
      <section id="items" className={cardCls}>
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 border-b border-slate-100 pb-3">
          <div>
            <h2 className="text-base font-semibold text-slate-900 flex items-center gap-2">
              <Layers className="w-5 h-5 text-blue-700" aria-hidden="true" />
              Items
            </h2>
            {!isLocked && (
              <p className="text-sm text-slate-600 mt-0.5">
                {canEditBill
                  ? "To add, remove or change an item (how many, days, rate), press Edit items. Places and notes are saved automatically."
                  : "Places and notes are saved automatically."}
              </p>
            )}
          </div>

          <div className="flex items-center gap-2 flex-wrap">
            {canEditBill && (
              <button
                type="button"
                onClick={() => {
                  if (!isLocked) triggerAutoSave(true);
                  setShowChangeItems(true);
                }}
                className="h-10 px-4 inline-flex items-center gap-2 text-sm font-semibold text-blue-700 bg-white border border-blue-300 rounded-lg hover:bg-blue-50"
              >
                <Pencil className="w-4 h-4" aria-hidden="true" />
                Edit items
              </button>
            )}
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
                <th className="py-2.5 px-3 font-medium min-w-[180px]">Placed at</th>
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
                const state: RowState = rowStates[item.id] || {
                  deliveryLocation: item.deliveryLocation || item.pickupLocation || "",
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

                return (
                  <tr key={item.id} className="hover:bg-slate-50/60 transition">
                    <td className="py-2.5 px-3">
                      <div className="font-medium text-slate-900">{item.itemName}</div>
                      {item.sizeSpec && (
                        <div className="flex items-center gap-2 mt-1 flex-wrap">
                          <span className="text-xs text-slate-600 bg-slate-100 px-1.5 py-0.5 rounded">{item.sizeSpec}</span>
                        </div>
                      )}
                    </td>
                    <td className="py-2.5 px-3 text-right font-medium text-slate-900 tabular-nums">{item.quantity}</td>
                    <td className="py-2.5 px-3 text-right text-slate-700 tabular-nums">{formatINR(item.unitPrice)}</td>
                    <td className="py-2.5 px-3">
                      <input
                        type="text"
                        aria-label={`Placed at, for ${item.itemName}`}
                        placeholder="e.g. Stage side"
                        value={state.deliveryLocation || ""}
                        disabled={isLocked}
                        onChange={(e) => updateRowState(item.id, { deliveryLocation: e.target.value, pickupLocation: e.target.value }, false)}
                        onBlur={() => triggerAutoSave(true)}
                        className={inputCls}
                      />
                    </td>
                    <td className="py-2.5 px-3">
                      <input
                        type="text"
                        aria-label={`Note for ${item.itemName}`}
                        placeholder="e.g. White colour, with bow"
                        value={state.notes || ""}
                        disabled={isLocked}
                        onChange={(e) => updateRowState(item.id, { notes: e.target.value }, false)}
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

      {/* 3. Goods coming back (once goods have gone out): the same returns form as Make bill */}
      {returnsRelevant && (
        <section id="returns" className={`${cardCls} scroll-mt-4 transition-shadow ${flashCls("returns")}`}>
          <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-3 border-b border-slate-100 pb-3">
            <div>
              <h2 className="text-base font-semibold text-slate-900 flex items-center gap-2">
                <PackageCheck className="w-5 h-5 text-blue-700" aria-hidden="true" />
                Goods coming back
              </h2>
              <p className="text-sm text-slate-600 mt-0.5">
                {!canRecordReturn
                  ? "What came back from the customer."
                  : stillOut > 0
                  ? "When goods come back, type how many came back OK, damaged or missing. Then press Save returned goods."
                  : "All goods sent are back."}
              </p>
              <div className="mt-2 flex flex-wrap gap-x-5 gap-y-1 text-sm text-slate-700">
                <span>Sent: <span className="font-semibold text-slate-900">{totalDispatched}</span></span>
                <span>Good: <span className="font-semibold text-emerald-700">{liveGood}</span></span>
                <span>Damaged: <span className="font-semibold text-slate-900">{liveDamaged}</span></span>
                <span>Missing: <span className="font-semibold text-slate-900">{liveMissing}</span></span>
                {stillOut > 0 && <span>Still out: <span className="font-semibold text-amber-800">{stillOut}</span></span>}
              </div>
            </div>

            {/* Goods sent in more than one trip: the rest can be sent from here */}
            {!isLocked && canSendGoods && piecesLeftToSend > 0 && (
              <button type="button" onClick={openSendDialog} disabled={submitting} className={secondaryBtnCls}>
                <Truck className="w-5 h-5" aria-hidden="true" />
                Send goods ({piecesLeftToSend} not sent yet)
              </button>
            )}
          </div>

          {gatePassError ? (
            <p role="alert" className="p-3 rounded-lg border border-rose-200 bg-rose-50 text-sm text-rose-800">
              {gatePassError}
            </p>
          ) : canRecordReturn && outRows.length > 0 ? (
            <ReturnsForm key={`returns-${returnsVersion}`} bill={bill} rows={outRows} canSave={canSaveReturns} onSaved={onReturnsSaved} />
          ) : canRecordReturn && stillOut > 0 && sentLines === 0 ? (
            <p className="text-sm text-slate-600">No goods sent are on record for this bill yet.</p>
          ) : null}
        </section>
      )}

      {/* 3b. Damage charges: one row for each time goods came back damaged or missing */}
      {incidents.length > 0 && (
        <section id="damage" className={`${cardCls} scroll-mt-4 transition-shadow ${flashCls("damage")}`}>
          <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3 border-b border-slate-100 pb-3">
            <div>
              <h2 className="text-base font-semibold text-slate-900 flex items-center gap-2">
                <Scale className="w-5 h-5 text-blue-700" aria-hidden="true" />
                Damage charges
              </h2>
              <p className="text-sm text-slate-600 mt-0.5">
                For each damaged or missing item, choose Charge customer (and type the amount) or No charge. It saves by itself.
              </p>
            </div>
            <div className="text-sm text-slate-700">
              Charged: <span className="text-base font-semibold text-slate-900 tabular-nums">{formatINR(liveIncidentCharges)}</span>
            </div>
          </div>

          {hasPendingDecisions && !isLocked && (
            <div className="p-3 bg-amber-50 border border-amber-200 rounded-lg text-sm text-amber-900 flex items-start gap-2">
              <AlertTriangle className="w-5 h-5 text-amber-600 shrink-0" aria-hidden="true" />
              <span>Damage charges not decided yet. The bill cannot be finished until each one is decided.</span>
            </div>
          )}

          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm border-collapse">
              <thead>
                <tr className="bg-slate-50 text-slate-600 border-b border-slate-200">
                  <th className="py-2.5 px-3 font-medium min-w-[180px]">Item</th>
                  <th className="py-2.5 px-3 font-medium w-28">What happened</th>
                  <th className="py-2.5 px-3 font-medium text-right w-20">Pieces</th>
                  <th className="py-2.5 px-3 font-medium w-28">Came back on</th>
                  <th className="py-2.5 px-3 font-medium min-w-[160px]">Note</th>
                  <th className="py-2.5 px-3 font-medium min-w-[220px]">Charge</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {incidents.map((inc) => {
                  const d = decisionOf(inc);
                  const isMissing = inc.type === "MISSING";
                  return (
                    <tr key={inc.id} className="align-top">
                      <td className="py-3 px-3 font-medium text-slate-900">{inc.productName || "Item"}</td>
                      <td className="py-3 px-3">
                        <span className={`inline-flex px-2 py-0.5 rounded border text-xs font-medium ${isMissing ? "bg-rose-50 text-rose-800 border-rose-200" : "bg-orange-50 text-orange-800 border-orange-200"}`}>
                          {isMissing ? "Missing" : "Damaged"}
                        </span>
                      </td>
                      <td className="py-3 px-3 text-right font-medium text-slate-900 tabular-nums">{inc.quantityAffected}</td>
                      <td className="py-3 px-3 text-slate-700">{inc.inspectionDate ? formatDate(inc.inspectionDate) : "—"}</td>
                      <td className="py-3 px-3 text-slate-700">{inc.description || "—"}</td>
                      <td className="py-2 px-3">
                        <div className="space-y-1.5">
                          <select
                            value={d.decision}
                            disabled={isLocked}
                            aria-label={`Charge for ${isMissing ? "missing" : "damaged"} ${inc.productName || "item"}`}
                            onChange={(e) => updateDecision(inc.id, { ...d, decision: e.target.value as IncidentChargeStatus }, true)}
                            className={`w-full h-10 rounded-lg px-2.5 text-sm font-medium border focus:outline-none focus:ring-2 focus:ring-blue-700/30 ${decisionCls(d.decision)}`}
                          >
                            <option value="PENDING_DECISION">Not decided yet</option>
                            <option value="ADD_CHARGE">Charge customer</option>
                            <option value="NO_CHARGE">No charge</option>
                          </select>
                          {d.decision === "ADD_CHARGE" && (
                            <div className="flex items-center gap-1.5">
                              <span className="text-sm text-slate-600">₹</span>
                              <input
                                type="number"
                                min="0"
                                step="1"
                                inputMode="decimal"
                                placeholder={isMissing ? "Replacement cost" : "Damage charge"}
                                aria-label={`Charge amount for ${inc.productName || "item"}`}
                                value={d.amount}
                                disabled={isLocked}
                                onChange={(e) => updateDecision(inc.id, { ...d, amount: e.target.value }, false)}
                                onBlur={() => triggerAutoSave(true)}
                                className={`${inputCls} font-medium`}
                              />
                            </div>
                          )}
                          {d.decision === "ADD_CHARGE" && !(Number(d.amount) > 0) && (
                            <span className="text-xs text-amber-800 block">Type the amount. Until then this is not decided.</span>
                          )}
                          {d.decision === "PENDING_DECISION" && !isLocked && (
                            <span className="text-xs text-amber-800 block">Choose before finishing the bill</span>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {/* Extra days rent (from Change bill) and late return */}
      {(bill.additionalRentalDays || 0) > 0 || (bill.additionalRentalCharges || 0) > 0 || bill.isOverdue ? (
        <section className={cardCls}>
          <div className="flex items-center justify-between gap-3 border-b border-slate-100 pb-3">
            <h2 className="text-base font-semibold text-slate-900 flex items-center gap-2">
              <Clock className="w-5 h-5 text-blue-700" aria-hidden="true" />
              Extra days rent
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
              <div className="text-slate-600">Extra days rent</div>
              <div className="text-base font-semibold text-slate-900 mt-0.5 tabular-nums">{formatINR(bill.additionalRentalCharges || 0)}</div>
            </div>
          </div>
          {bill.isOverdue && !isLocked && (
            <p className="text-sm text-slate-700 pt-3 border-t border-slate-100">
              The goods are late. To charge rent for the extra days, open More options, press Extra days and choose the new to-date.
            </p>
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
            {Number(bill.customerCredit || 0) > 0.005 && !isCancelled && (
              <button
                type="button"
                onClick={() => {
                  setPaymentType("REFUND");
                  setPaymentAmount(Number(bill.customerCredit || 0));
                  setShowPaymentPanel(true);
                }}
                className={smallBtnCls}
              >
                <Wallet className="w-4 h-4" aria-hidden="true" />
                Give money back
              </button>
            )}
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
                  if (!showPaymentPanel) {
                    setPaymentType("RENTAL_PAYMENT");
                    setPaymentAmount(bill.balanceDue > 0 ? bill.balanceDue : 0);
                  }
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
              <span>The customer paid more than the bill. Press Give money back to return the extra.</span>
            </div>
            <div className="font-semibold text-emerald-800 tabular-nums">Extra paid: {formatINR(bill.customerCredit || 0)}</div>
          </div>
        )}

        {/* Take payment form */}
        {showPaymentPanel && (
          <div className="p-4 bg-slate-50 border border-slate-200 rounded-xl space-y-4">
            <div className="text-base font-semibold text-slate-900">
              {paymentType === "DEPOSIT_REFUND" ? "Give deposit back" : paymentType === "REFUND" ? "Give money back" : "Take payment"}
            </div>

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
                {paymentType === "DEPOSIT_REFUND" ? (
                  // Opened with "Give deposit back": nothing to choose
                  <div id="pay-type" className={`${inputCls} flex items-center bg-slate-100`}>Deposit given back</div>
                ) : paymentType === "REFUND" ? (
                  <div id="pay-type" className={`${inputCls} flex items-center bg-slate-100`}>Extra paid, given back</div>
                ) : (
                  <select id="pay-type" value={paymentType} onChange={(e) => setPaymentType(e.target.value)} className={inputCls}>
                    <option value="RENTAL_PAYMENT">Rent</option>
                    <option value="ADVANCE">Advance</option>
                    <option value="SECURITY_DEPOSIT">Security deposit</option>
                    <option value="DAMAGE_SETTLEMENT">Damage charges</option>
                  </select>
                )}
                {paymentType !== "SECURITY_DEPOSIT" && paymentType !== "DEPOSIT_REFUND" && (
                  <p className="text-xs text-slate-500 mt-1">Balance: {formatINR(Math.max(0, bill.balanceDue))}</p>
                )}
                {paymentType === "DEPOSIT_REFUND" && (
                  <p className="text-xs text-slate-500 mt-1">Deposit held: {formatINR(depositHeld)}</p>
                )}
                {paymentType === "REFUND" && (
                  <p className="text-xs text-slate-500 mt-1">Extra paid: {formatINR(Number(bill.customerCredit || 0))}</p>
                )}
              </div>

              <div>
                <label htmlFor="pay-method" className={labelCls}>{paymentType === "DEPOSIT_REFUND" || paymentType === "REFUND" ? "Given by" : "Paid by"}</label>
                <select id="pay-method" value={paymentMethod} onChange={(e) => setPaymentMethod(e.target.value)} className={inputCls}>
                  <option value="CASH">Cash</option>
                  <option value="UPI">UPI</option>
                  <option value="BANK_TRANSFER">Bank transfer</option>
                  <option value="CHEQUE">Cheque</option>
                </select>
              </div>

              <div>
                <label htmlFor="pay-date" className={labelCls}>Date</label>
                <input
                  id="pay-date"
                  type="date"
                  min="2020-01-01"
                  max={todayInIndia()}
                  value={paymentDate}
                  onChange={(e) => setPaymentDate(e.target.value)}
                  className={inputCls}
                />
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

            {paymentType === "RENTAL_PAYMENT" && (
              <fieldset className="pt-3 border-t border-slate-200">
                <legend className="text-sm font-medium text-slate-700">TDS held by customer</legend>
                <p className="text-xs text-slate-500 mb-2">Only if a company paid less after holding TDS. Choose the %, the amount is worked out.</p>
                <div className="flex flex-wrap items-end gap-2">
                  {["", "1", "2", "10"].map((p) => {
                    const on = p === "" ? !tdsAmount : tdsPercent === p;
                    return (
                      <button
                        key={p || "none"}
                        type="button"
                        aria-pressed={on}
                        onClick={() => chooseTdsPercent(p)}
                        className={`h-11 min-w-16 px-3 rounded-lg border-2 text-base font-medium ${
                          on ? "border-blue-700 bg-blue-50 text-blue-900" : "border-slate-300 bg-white text-slate-700 hover:bg-slate-50"
                        }`}
                      >
                        {p ? `${p}%` : "No TDS"}
                      </button>
                    );
                  })}
                  <div>
                    <label htmlFor="pay-tds-pct" className="block text-xs text-slate-600 mb-0.5">Other %</label>
                    <NumberInput
                      id="pay-tds-pct"
                      min="0"
                      step="0.01"
                      value={tdsPercent}
                      onChange={(e) => chooseTdsPercent(e.target.value)}
                      placeholder="%"
                      className="w-24 h-11 bg-white border border-slate-300 rounded-lg px-3 text-base tabular-nums text-slate-900 focus:outline-none focus:border-blue-600 focus:ring-4 focus:ring-blue-100"
                    />
                  </div>
                  <div>
                    <label htmlFor="pay-tds" className="block text-xs text-slate-600 mb-0.5">TDS amount (₹)</label>
                    <NumberInput
                      id="pay-tds"
                      min="0"
                      step="0.01"
                      value={tdsAmount || ""}
                      onChange={(e) => {
                        setTdsPercent("");
                        setTdsAndAmount(Math.max(0, Number(e.target.value) || 0));
                      }}
                      placeholder="0"
                      className="w-36 h-11 bg-white border border-slate-300 rounded-lg px-3 text-base tabular-nums text-slate-900 focus:outline-none focus:border-blue-600 focus:ring-4 focus:ring-blue-100"
                    />
                  </div>
                </div>
                {tdsAmount > 0 && (
                  <p className="text-sm text-slate-700 mt-2">
                    {Number(tdsPercent) > 0
                      ? `${tdsPercent}% of ${formatINR(billBeforeGst)} (bill before GST)${tdsAlreadyNoted > 0 ? `, less ${formatINR(tdsAlreadyNoted)} TDS already noted` : ""} = ${formatINR(tdsAmount)}. `
                      : `TDS ${formatINR(tdsAmount)}. `}
                    Money received: {formatINR(paymentAmount || 0)}.
                  </p>
                )}
              </fieldset>
            )}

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
                  // A taken-back payment stays in the list, struck through, and does not count in the totals
                  const takenBack = Boolean(p.isReversed) || p.status === "REVERSED";
                  const receiptNo = p.paymentNumber || p.receiptNumber || "";
                  const strike = takenBack ? "line-through text-slate-400" : "";
                  return (
                    <tr key={p.id} className={takenBack ? "bg-slate-50/60" : "hover:bg-slate-50/60"}>
                      <td className={`py-2.5 px-3 tabular-nums ${strike}`}>{p.paymentDate ? formatDate(p.paymentDate) : "—"}</td>
                      <td className="py-2.5 px-3 text-slate-700">
                        <div className={strike}>{receiptNo || "—"}</div>
                        {p.referenceNumber && <div className="text-xs text-slate-500">Ref: {p.referenceNumber}</div>}
                      </td>
                      <td className={`py-2.5 px-3 text-slate-800 ${strike}`}>{PAYMENT_TYPE_LABELS[typeCode] || typeCode || "—"}</td>
                      <td className={`py-2.5 px-3 text-slate-700 ${strike}`}>{PAYMENT_METHOD_LABELS[p.paymentMethod || ""] || p.paymentMethod || "—"}</td>
                      <td className={`py-2.5 px-3 text-right font-semibold tabular-nums ${takenBack ? "line-through text-slate-400" : "text-slate-900"}`}>
                        {formatINR(p.amount)}
                      </td>
                      <td className="py-2.5 px-3">
                        {takenBack ? (
                          <span
                            className="text-xs bg-slate-100 text-slate-700 border border-slate-300 px-2 py-0.5 rounded"
                            title={p.reversalReason ? `Why: ${p.reversalReason}` : undefined}
                          >
                            Taken back
                          </span>
                        ) : (
                          <span className="text-xs bg-emerald-50 text-emerald-800 border border-emerald-200 px-2 py-0.5 rounded">
                            {typeCode === "DEPOSIT_REFUND" || typeCode === "REFUND" ? "Given back" : typeCode === "TDS" ? "Noted" : "Received"}
                          </span>
                        )}
                        {takenBack && p.reversalReason && <div className="text-xs text-slate-500 mt-0.5">{p.reversalReason}</div>}
                      </td>
                      {canTakeBack && (
                        <td className="py-2.5 px-3 text-right">
                          {!takenBack && (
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
                "extra days",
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
          {/* Extra days (was "Change bill") */}
          <div className="p-5 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <h2 className="text-base font-semibold text-slate-900 flex items-center gap-2">
                  <FileText className="w-5 h-5 text-blue-700" aria-hidden="true" />
                  Extra days
                </h2>
                <p className="text-sm text-slate-600 mt-0.5">
                  {!isLocked
                    ? "Customer keeps the goods longer? Choose the new to-date or type the extra days. The extra days rent is added for you."
                    : isCancelled
                    ? "A cancelled bill cannot be changed."
                    : "A finished bill cannot get extra days. To fix a mistake, press Edit bill at the top."}
                </p>
              </div>
              {!isLocked && (
                <button type="button" onClick={() => setShowAmendPanel(!showAmendPanel)} className={smallBtnCls}>
                  {showAmendPanel ? "Close" : "Add extra days"}
                </button>
              )}
            </div>

            {showAmendPanel && !isLocked && (
              <div className="p-4 bg-slate-50 border border-slate-200 rounded-xl space-y-4">
                <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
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
                    <label htmlFor="amend-date" className={labelCls}>New to-date</label>
                    <input
                      id="amend-date"
                      type="date"
                      min={String(bill.expectedReturnDate || bill.rentalEndDate || "").slice(0, 10) || undefined}
                      value={amendReturnDate}
                      onChange={(e) => {
                        setAmendReturnDate(e.target.value);
                        setAmendExtraDays("");
                      }}
                      className={inputCls}
                    />
                    <p className="text-xs text-slate-500 mt-1">
                      Now: {formatDate(String(bill.expectedReturnDate || bill.rentalEndDate || "").slice(0, 10)) || "not set"}
                    </p>
                  </div>
                  <div>
                    <label htmlFor="amend-days" className={labelCls}>Or extra days</label>
                    <input
                      id="amend-days"
                      type="number"
                      min="0"
                      step="1"
                      inputMode="numeric"
                      value={amendExtraDays}
                      onChange={(e) => {
                        setAmendExtraDays(e.target.value);
                        // The to-date follows the extra days (the server works out the same date)
                        setAmendReturnDate(String(bill.expectedReturnDate || bill.rentalEndDate || "").slice(0, 10));
                      }}
                      placeholder="0"
                      className={inputCls}
                    />
                  </div>
                </div>

                {/* What will be added, worked out by the server before saving */}
                <div aria-live="polite" className="text-sm">
                  {amendPreviewLoading ? (
                    <p className="text-slate-600">Working out the extra days rent…</p>
                  ) : amendPreviewError ? (
                    <p role="alert" className="p-3 rounded-lg border border-rose-200 bg-rose-50 text-rose-800">{amendPreviewError}</p>
                  ) : amendPreview ? (
                    <div className="p-3 rounded-lg border border-blue-200 bg-blue-50 text-slate-900 space-y-1">
                      <div>
                        <span className="font-semibold">Extra days rent: {formatINR(amendPreview.extraRent)}</span>{" "}
                        <span className="text-slate-700">
                          ({dayCount(amendPreview.extraDays)} × {formatINR(amendPreview.rentPerDay)} a day)
                        </span>
                        {amendPreview.extraGst > 0 && <span className="text-slate-700"> + GST {formatINR(amendPreview.extraGst)}</span>}
                      </div>
                      {amendPreview.newToDate && <div className="text-slate-700">New to-date: {formatDate(amendPreview.newToDate)}</div>}
                      <div className="text-slate-700">
                        New total: <span className="font-semibold text-slate-900">{formatINR(amendPreview.newGrandTotal)}</span> · Balance to pay:{" "}
                        <span className="font-semibold text-slate-900">{formatINR(amendPreview.newBalanceDue)}</span>
                      </div>
                    </div>
                  ) : (
                    <p className="text-slate-600">Choose a new to-date or type the extra days to see the extra days rent.</p>
                  )}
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
                  <button
                    type="button"
                    onClick={handleAmendBill}
                    disabled={submitting || amendPreviewLoading || !amendPreview || Boolean(amendPreviewError)}
                    className={primaryBtnCls}
                  >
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
                  {bill.status === "CLOSED" ? "This bill is finished." : "All four must be done before the bill can be finished."}
                </p>
              </div>

              <ul className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-3 text-sm">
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
                    bill.balanceDue <= 0.005 ? "bg-emerald-50 border-emerald-200" : "bg-amber-50 border-amber-200"
                  }`}
                >
                  {bill.balanceDue <= 0.005 ? (
                    <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0" aria-hidden="true" />
                  ) : (
                    <AlertTriangle className="w-5 h-5 text-amber-600 shrink-0" aria-hidden="true" />
                  )}
                  <div>
                    <div className="font-semibold text-slate-900">3. Bill paid</div>
                    <div className="text-slate-700 mt-0.5">
                      Balance to pay: <span className="font-semibold text-slate-900">{formatINR(Math.max(0, bill.balanceDue))}</span>
                    </div>
                    <div className="text-xs text-slate-600 mt-0.5">
                      {bill.balanceDue <= 0.005 ? "Fully paid." : "Take the payment under Payments (Take payment)."}
                    </div>
                  </div>
                </li>

                <li
                  className={`p-3 rounded-lg border flex items-start gap-2.5 ${
                    depositHeld <= 0.005 ? "bg-emerald-50 border-emerald-200" : "bg-amber-50 border-amber-200"
                  }`}
                >
                  {depositHeld <= 0.005 ? (
                    <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0" aria-hidden="true" />
                  ) : (
                    <AlertTriangle className="w-5 h-5 text-amber-600 shrink-0" aria-hidden="true" />
                  )}
                  <div>
                    <div className="font-semibold text-slate-900">4. Deposit given back</div>
                    <div className="text-slate-700 mt-0.5">
                      Deposit held: <span className="font-semibold text-slate-900">{formatINR(depositHeld)}</span>
                    </div>
                    <div className="text-xs text-slate-600 mt-0.5">
                      {depositHeld <= 0.005 ? "No deposit held." : "Give it back under Payments (Give deposit back)."}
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

          {/* Delete a finished bill (owner / admin) */}
          {canDeleteBill && (
            <div className="p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <h2 className="text-base font-semibold text-slate-900 flex items-center gap-2">
                  <Trash2 className="w-5 h-5 text-rose-600" aria-hidden="true" />
                  Delete bill
                </h2>
                <p className="text-sm text-slate-600 mt-0.5">Only for a bill made by mistake. It moves to Cancelled bills.</p>
              </div>
              <button
                type="button"
                onClick={() => {
                  setCancelError(null);
                  setShowCancelDialog(true);
                }}
                className="inline-flex items-center justify-center gap-1.5 h-10 px-4 rounded-lg bg-white hover:bg-rose-50 border border-rose-300 text-rose-700 text-sm font-medium transition-colors"
              >
                <Trash2 className="w-4 h-4" aria-hidden="true" />
                Delete bill
              </button>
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

      {/* Send goods: how many of each item go now (the rest can go on a later trip) */}
      {showSendDialog && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="send-goods-title"
          className="fixed inset-0 z-[60] bg-slate-900/50 flex items-center justify-center p-4"
          onClick={() => !submitting && setShowSendDialog(false)}
        >
          <div className="bg-white rounded-xl shadow-xl w-full max-w-lg p-5 space-y-4 text-sm max-h-[90vh] overflow-y-auto" onClick={(e) => e.stopPropagation()}>
            <h2 id="send-goods-title" className="text-lg font-semibold text-slate-900 flex items-center gap-2">
              <Truck className="w-5 h-5 text-blue-700" aria-hidden="true" /> Send goods
            </h2>
            <p className="text-slate-700">
              Type how many pieces of each item go now. Anything not sent now can be sent later with Send goods. The stock count goes down.
            </p>
            <table className="w-full text-left">
              <thead>
                <tr className="text-slate-600 border-b border-slate-200">
                  <th className="py-2 pr-2 font-medium">Item</th>
                  <th className="py-2 px-2 font-medium text-right">Still to send</th>
                  <th className="py-2 pl-2 font-medium text-right">Send now</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {toSendRows.map((r) => (
                  <tr key={r.productId}>
                    <td className="py-2 pr-2">
                      <div className="font-medium text-slate-900">{r.itemName}</div>
                      {r.sent > 0 && <div className="text-xs text-slate-500">{r.sent} of {r.ordered} already sent</div>}
                    </td>
                    <td className="py-2 px-2 text-right tabular-nums">{r.left}</td>
                    <td className="py-2 pl-2 text-right">
                      <input
                        type="number"
                        min="0"
                        max={r.left}
                        step="1"
                        inputMode="numeric"
                        aria-label={`Pieces of ${r.itemName} to send now`}
                        value={sendQty[r.productId] ?? ""}
                        disabled={r.left === 0 || submitting}
                        onChange={(e) => setSendQty((prev) => ({ ...prev, [r.productId]: e.target.value }))}
                        className="w-24 h-10 text-right bg-white border border-slate-300 rounded-lg px-2 text-sm font-medium focus:outline-none focus:ring-2 focus:ring-blue-700/30 focus:border-blue-700 disabled:bg-slate-50"
                      />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            {sendError && (
              <p role="alert" className="p-3 rounded-lg border border-rose-200 bg-rose-50 text-rose-800">{sendError}</p>
            )}
            <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-100">
              <button type="button" onClick={() => setShowSendDialog(false)} disabled={submitting} className={secondaryBtnCls}>
                Close
              </button>
              <button type="button" onClick={handleDispatch} disabled={submitting} className={primaryBtnCls}>
                <Truck className="w-5 h-5" aria-hidden="true" />
                {submitting ? "Sending…" : "Send goods"}
              </button>
            </div>
          </div>
        </div>
      )}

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
              <Ban className="w-5 h-5 text-rose-600" aria-hidden="true" /> {isFinishedBill ? "Delete" : "Cancel"} bill {bill.billNumber}?
            </h2>
            {isFinishedBill ? (
              <div className="text-slate-700 space-y-2">
                <p>The bill moves to Cancelled bills. Its number is not used again.</p>
                {livePayments.length > 0 && (
                  <p>
                    All {livePayments.length} payment entr{livePayments.length === 1 ? "y" : "ies"} on this bill will be taken back, so they no
                    longer count as money received. If the customer really paid, enter that money on the right bill.
                  </p>
                )}
                <p>Stock does not change: the goods went out and came back.</p>
              </div>
            ) : (
              <p className="text-slate-700">
                You can cancel a bill only if no goods have gone out and no money has been received. The bill stays in the
                records as cancelled, and its quotation can be used again.
              </p>
            )}
            <div>
              <label htmlFor="cancel-reason" className={labelCls}>{isFinishedBill ? "Why is this bill being deleted?" : "Why is this bill being cancelled?"}</label>
              <textarea
                id="cancel-reason"
                autoFocus
                rows={3}
                value={cancelReasonText}
                onChange={(e) => setCancelReasonText(e.target.value)}
                placeholder={isFinishedBill ? "e.g. Same bill made twice" : "e.g. Customer called off the function"}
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
                {cancelling ? (isFinishedBill ? "Deleting…" : "Cancelling…") : isFinishedBill ? "Delete this bill" : "Cancel this bill"}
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
