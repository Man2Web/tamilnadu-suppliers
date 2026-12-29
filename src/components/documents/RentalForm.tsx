"use client";

import { keepSavedMessage } from "@/lib/utils/savedMessage";
import React, { useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { ArrowDown, ArrowUp, Loader2, Plus, StickyNote, Trash2, Undo2, X } from "lucide-react";
import NumberInput from "@/components/ui/NumberInput";
import SearchableSelect from "@/components/ui/SearchableSelect";
import AddItemDialog from "@/components/ui/AddItemDialog";
import CustomerNameInput from "@/components/ui/CustomerNameInput";
import GstPlaceChoice, { OTHER_STATE_PENDING } from "@/components/documents/GstPlaceChoice";
import { UnfinishedCopy, useTypedCopy } from "@/components/ui/UnfinishedCopy";
import { useAuth } from "@/lib/auth/AuthContext";
import {
  billTaxRatePercent,
  calculateDocumentFinancials,
  calculateFinalSettlement,
  formatINR,
  isGstRegistered,
  isInterStateSupply,
} from "@/lib/calculations/financial";
import { longestLineDays, quoteEndDate } from "@/lib/calculations/quoteDates";
import { extraChargesTotal, otherChargeLines } from "@/lib/extraCharges";
import {
  billDatesFromDays,
  billDatesNow,
  billYearOf,
  extraDaysRentAfterEdit,
  isRealDate,
  plainDate,
  sentCountsByProduct,
  sentPiecesToTakeOff,
} from "@/lib/billEdit";
import { enterMovesToNextField, focusAndSelect } from "@/lib/utils/formKeys";
import { FOOT_MAX_LETTERS, FOOT_MAX_LINES, footNotesOf, footTermsOf } from "@/lib/footNotes";
import { loadList } from "@/lib/utils/loadList";
import { phoneDigits } from "@/lib/utils/phone";
import { useLatest } from "@/lib/utils/useLatest";
import { generateUuid } from "@/lib/utils/uuid";
import { KeyHint } from "@/components/layout/KeysHelp";
import { useCompany, type CompanyChoice } from "@/components/company/CompanyContext";
import type { Bill, Company, Customer, GatePass, Product, Quotation } from "@/lib/types";

// ============================================================================
// The one form for a rental: new bill, edit bill, new quotation, edit quotation.
// Everything is on one sheet, in the order staff ask the customer: who, when and where, which items, how much.
// Keys: Tab goes to the next box. Enter in an item line goes to the same box of the next item; after the last
// item it opens the item list of the empty line, which is always there at the end.
// ============================================================================

type Row = {
  /** The line's id. A new line gets its own here, so the same save sent twice adds it once. */
  id: string;
  /** Already on the saved bill or quotation */
  saved: boolean;
  isNote: boolean;
  text: string;
  productId: string;
  itemName: string;
  sizeSpec: string;
  /** Only a place of its own (Stage, Entrance). Empty = at the hall typed above */
  place: string;
  note: string;
  quantity: string;
  unitPrice: string;
  days: string;
  removed: boolean;
  /** Note and Place boxes open under the item (also open when something is typed in them) */
  showNote?: boolean;
  showPlace?: boolean;
};

type ChargeRow = { key: string; label: string; amount: string };

type FormState = {
  companyId: string;
  customerId: string;
  customerName: string;
  customerPhone: string;
  customerAddress: string;
  customerGstin: string;
  shipToName: string;
  shipToAddress: string;
  sameShip: boolean;
  /** Bill or quotation number. New one: empty = the next number, given when it is saved */
  number: string;
  /** Notes at the bottom of the page, one on each line */
  foot: string;
  /** Terms and Conditions typed here; null = not touched, the usual ones are shown */
  terms: string | null;
  hall: string;
  eventName: string;
  /** The Date: first day of the rental */
  date: string;
  /** Empty = the same day as the Date */
  deliveryDate: string;
  deliveryTime: string;
  /** Bill date or quotation date */
  docDate: string;
  gstState: string;
  gstTouched: boolean;
  rows: Row[];
  transport: string;
  loading: string;
  labour: string;
  discount: string;
  others: ChargeRow[];
  /** New bill: advance paid now. Quotation: advance to ask for */
  advance: string;
  deposit: string;
  extraDays: string;
};

type SavedLine = {
  id: string;
  entryType?: string;
  text?: string | null;
  productId?: string | null;
  itemName?: string;
  sizeSpec?: string | null;
  deliveryLocation?: string | null;
  notes?: string | null;
  quantity?: number;
  unitPrice?: number;
  days?: number;
  amount?: number;
};

const FIRST_LINE = "line-1";
const todayInIndia = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date());
const num = (v: string) => (v.trim() === "" ? 0 : Number(v) || 0);
const round2 = (n: number) => Math.round(n * 100) / 100;
const day10 = (v: unknown) => String(v || "").slice(0, 10);
const amountText = (n: unknown) => (Number(n) > 0 ? String(n) : "");
const isBlank = (r: Row) => !r.isNote && !r.productId && !r.removed;

const blankRow = (id: string, days = "1"): Row => ({
  id, saved: false, isNote: false, text: "", productId: "", itemName: "", sizeSpec: "", place: "", note: "", quantity: "1", unitPrice: "", days, removed: false,
});

/** There is always one empty line at the end to add the next item. */
const withBlank = (rows: Row[]): Row[] =>
  rows.some(isBlank) ? rows : [...rows, blankRow(generateUuid(), String(longestLineDays(rows.map((r) => ({ entryType: r.isNote || r.removed ? "note" : "", days: r.days }))) || 1))];

const linesOf = (doc: Bill | Quotation): SavedLine[] => {
  const lines = (doc.documentLines || []) as SavedLine[];
  if (lines.length > 0) return lines;
  const branches = (doc.branches || []) as { items?: SavedLine[] }[];
  return branches.length > 0 ? branches.flatMap((b) => b.items || []) : ((doc as Quotation).items as SavedLine[]) || [];
};

function newState(companyId: string, kind: "bill" | "quotation"): FormState {
  const today = todayInIndia();
  return {
    companyId, customerId: "", customerName: "", customerPhone: "", customerAddress: "", customerGstin: "", shipToName: "", shipToAddress: "", sameShip: true, number: "", foot: "", terms: null,
    hall: "", eventName: "", date: today, deliveryDate: "", deliveryTime: "", docDate: today, gstState: "", gstTouched: false, rows: [blankRow(FIRST_LINE)],
    transport: "", loading: "", labour: "", discount: "", others: [], advance: "", deposit: "", extraDays: "",
  };
}

function savedState(doc: Bill | Quotation, isBill: boolean, lines: SavedLine[]): FormState {
  const bill = doc as Bill;
  const quote = doc as Quotation;
  const hall = String(doc.placeOfSupply || doc.deliveryLocation || "").trim();
  const billDays = isBill ? billDatesNow(bill).days : Math.max(1, Number(quote.rentalDays) || 1);
  const date = day10(doc.rentalStartDate);
  const delivery = day10(doc.deliveryDate);
  const home = String((doc.companySnapshot as { state?: string } | null)?.state || "Tamil Nadu");
  const wasIgst = Number(doc.igstRate || 0) > 0 || Number(doc.igstAmount || 0) > 0;
  return {
    companyId: String(doc.companyId || ""),
    customerId: String(doc.customerId || ""),
    customerName: doc.customerName || "",
    customerPhone: doc.customerPhone || "",
    customerAddress: doc.customerAddress || "",
    customerGstin: doc.customerGstin || "",
    shipToName: doc.shipToName || "",
    shipToAddress: doc.shipToAddress || "",
    sameShip: !doc.shipToName && !doc.shipToAddress,
    number: (isBill ? bill.billNumber : quote.quotationNumber) || "",
    foot: footNotesOf(doc),
    terms: null,
    hall,
    eventName: doc.eventName || "",
    date,
    deliveryDate: delivery === date ? "" : delivery,
    deliveryTime: String(doc.deliveryTime || "").slice(0, 5),
    docDate: day10(isBill ? bill.billDate : quote.quotationDate),
    gstState: doc.supplyState || (wasIgst ? OTHER_STATE_PENDING : home),
    gstTouched: false,
    rows: withBlank(
      lines.map((l) => {
        const isNote = l.entryType === "note";
        const place = String(l.deliveryLocation || "").trim();
        return {
          id: l.id,
          saved: true,
          isNote,
          text: isNote ? l.text || l.itemName || "" : "",
          productId: l.productId || "",
          itemName: l.itemName || "",
          sizeSpec: l.sizeSpec || "",
          place: place === hall ? "" : place,
          note: isNote ? "" : l.notes || "",
          quantity: String(l.quantity ?? ""),
          unitPrice: String(l.unitPrice ?? ""),
          days: String(Math.max(1, Number(l.days || billDays) || 1)),
          removed: false,
        };
      })
    ),
    transport: amountText(doc.transportCharges),
    loading: amountText(doc.loadingCharges),
    labour: amountText(doc.laborCharges),
    discount: amountText(doc.discountAmount),
    others: otherChargeLines(doc).map((c, i) => ({ key: `c-${i}`, label: c.label, amount: String(c.amount) })),
    advance: isBill ? "" : amountText(quote.advanceRequired),
    deposit: isBill ? "" : amountText(quote.securityDepositRequired),
    extraDays: isBill ? String(billDatesNow(bill).extraDays || "") : "",
  };
}

const boxCls =
  "w-full h-11 lg:h-10 bg-white border border-slate-300 rounded-lg px-3 text-base text-slate-900 focus:outline-none focus:border-blue-600 focus:ring-4 focus:ring-blue-100";
const numCls = `${boxCls} text-right tabular-nums`;
const linkCls = "inline-flex items-center gap-1 min-h-8 text-sm font-medium text-blue-700 hover:underline no-touch-size";
const iconCls = "h-9 w-8 inline-flex items-center justify-center rounded-md text-slate-400 hover:text-slate-800 hover:bg-slate-100 disabled:opacity-30 no-touch-size";
const smallCls = "xl:hidden block text-xs text-slate-600 mb-0.5";
const LINE_GRID = "grid grid-cols-12 gap-x-2 gap-y-1.5 xl:grid-cols-[1.5rem_minmax(0,1fr)_7rem_5rem_4.25rem_7rem_7.5rem_6.5rem] xl:items-center";

/** A row of the form: the words on the left, the box on the right. On a phone the words go above, so the box gets the full width */
function Field({ label, htmlFor, children, top }: { label: string; htmlFor?: string; children: React.ReactNode; top?: boolean }) {
  return (
    <div className={`grid grid-cols-1 gap-y-1 sm:grid-cols-[7.25rem_minmax(0,1fr)] gap-x-3 ${top ? "items-start" : "items-center"}`}>
      <label htmlFor={htmlFor} className={`text-base text-slate-700 ${top ? "sm:pt-2" : ""}`}>{label}</label>
      <div className="min-w-0">{children}</div>
    </div>
  );
}

/** An amount that is worked out, and can be typed too: the rate (or the discount) then follows. Taken over on Enter or on leaving the box. */
function AmountBox({ id, label, value, onType, skipTab, className = "" }: { id?: string; /** Tab goes from the rate straight to the next item */ skipTab?: boolean; label: string; value: number; onType: (v: number) => void; className?: string }) {
  const [typed, setTyped] = useState<string | null>(null);
  return (
    <input
      id={id}
      type="text"
      inputMode="decimal"
      autoComplete="off"
      tabIndex={skipTab ? -1 : undefined}
      aria-label={label}
      value={typed ?? value.toFixed(2)}
      onFocus={(e) => e.target.select()}
      onChange={(e) => /^\d*\.?\d{0,2}$/.test(e.target.value) && setTyped(e.target.value)}
      onBlur={() => {
        if (typed !== null && typed !== "" && Math.abs(Number(typed) - value) > 0.004) onType(Number(typed));
        setTyped(null);
      }}
      className={`${numCls} ${className}`}
    />
  );
}

function MoneyRow({ id, label, value, onChange, minus }: { id: string; label: string; value: string; onChange: (v: string) => void; minus?: boolean }) {
  return (
    <div className="flex items-center justify-between gap-3">
      <label htmlFor={id} className="text-base text-slate-700">{label}{minus && <span className="text-slate-500"> (−)</span>}</label>
      <NumberInput id={id} min="0" step="0.01" placeholder="0" value={value} onChange={(e) => onChange(e.target.value)} className={`${numCls} max-w-36`} />
    </div>
  );
}

interface RentalFormProps {
  kind: "bill" | "quotation";
  bill?: Bill;
  quotation?: Quotation;
  gatePasses?: GatePass[];
}

/** A new bill or quotation is from the company being worked in, so the form opens once that is known. */
export default function RentalForm(props: RentalFormProps) {
  const { current } = useCompany();
  if (props.bill || props.quotation) return <FormBody {...props} company={null} />;
  if (!current) return <p role="status" className="py-16 text-center text-base text-slate-600">Loading…</p>;
  return <FormBody {...props} company={current} />;
}

function FormBody({ kind, bill, quotation, gatePasses = [], company }: RentalFormProps & { company: CompanyChoice | null }) {
  const router = useRouter();
  const { fetchWithAuth } = useAuth();
  const { companies: allCompanies, switchTo } = useCompany();
  const manyCompanies = allCompanies.length > 1;
  const isBill = kind === "bill";
  const doc = (isBill ? bill : quotation) || null;
  const isNew = !doc;
  const word = isBill ? "bill" : "quotation";
  const listHref = isBill ? "/bills" : "/quotations";
  const number = isBill ? bill?.billNumber : quotation?.quotationNumber;
  const backHref = doc ? `${listHref}/${doc.id}` : listHref;

  const savedLines = useMemo(() => (doc ? linesOf(doc) : []), [doc]);
  const before = useMemo(() => new Map(savedLines.map((l) => [String(l.id), l])), [savedLines]);
  const [f, setF] = useState<FormState>(() => (doc ? savedState(doc, isBill, savedLines) : newState(company?.id || "", kind)));
  const [atStart] = useState(f);
  const [startText] = useState(() => JSON.stringify(f));
  const firstLineId = useRef(generateUuid());

  const [companies, setCompanies] = useState<Company[]>([]);
  const [products, setProducts] = useState<Product[]>([]);
  const [productsHere, setProductsHere] = useState(false);
  const [customers, setCustomers] = useState<Customer[]>([]);
  // Rates agreed with this customer (item -> rate)
  const [rates, setRates] = useState<Record<string, number>>({});
  const [addNew, setAddNew] = useState<{ rowId: string; name: string } | null>(null);
  const [itemNotice, setItemNotice] = useState<string | null>(null);
  const [openList, setOpenList] = useState<{ id: string; n: number } | null>(null);
  const [showMore, setShowMore] = useState(() => !!f.deliveryDate || !!f.deliveryTime || (!!doc && isBill && f.docDate !== f.date));
  // Pieces that would go back to stock, asked once before saving
  const [askPutBack, setAskPutBack] = useState<{ name: string; toStock: number }[] | null>(null);
  // New one: the number it will get is shown, and can be typed over
  const [nextNumber, setNextNumber] = useState("");
  const [numberOpen, setNumberOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const savingNow = useRef(false);
  const [error, setError] = useState<string | null>(null);

  const changed = JSON.stringify(f) !== startText;
  const pickedCount = f.rows.filter((r) => !r.removed && r.productId).length;
  const copy = useTypedCopy<{ form: FormState; basedOn: string }>({
    // Every company has its own unfinished bill
    name: doc ? `${kind}_${doc.id}` : !company || company.isMain ? kind : `${kind}_${company.id}`,
    data: { form: f, basedOn: String(doc?.updatedAt || "") },
    about: `${f.customerName.trim() || "No customer name yet"}, ${pickedCount} ${pickedCount === 1 ? "item" : "items"}`,
    worthKeeping: doc ? changed : f.customerName.trim().length > 0 || pickedCount > 0,
  });
  // A copy of an older form, or of a bill that was changed since, is of no use
  const usable = copy.found?.data?.form?.rows && copy.found.data.basedOn === String(doc?.updatedAt || "") ? copy.found : null;

  const set = (patch: Partial<FormState>) => {
    setAskPutBack(null);
    setF((prev) => ({ ...prev, ...patch }));
  };
  const setRows = (fn: (rows: Row[]) => Row[]) => {
    setAskPutBack(null);
    setF((prev) => ({ ...prev, rows: withBlank(fn(prev.rows)) }));
  };
  const update = (id: string, patch: Partial<Row>) => setRows((rows) => rows.map((r) => (r.id === id ? { ...r, ...patch } : r)));

  // ------------------------------------------------------------------ Lists
  const askRates = useLatest();
  const loadRates = (customerId: string, reprice: boolean) => {
    const isLatest = askRates();
    fetchWithAuth(`/api/customer-rates?customerId=${encodeURIComponent(customerId)}`)
      .then((r) => (r.ok ? r.json() : []))
      .then((d) => {
        if (!isLatest()) return;
        const next: Record<string, number> = {};
        if (Array.isArray(d)) for (const x of d) next[x.productId] = Number(x.rate) || 0;
        if (reprice) applyRates(next);
        setRates(next);
      })
      .catch(() => isLatest() && setRates({}));
  };
  /** New lines take the customer's rates. A rate typed by hand, and a line saved before, stay as they are. */
  const applyRates = (next: Record<string, number>) =>
    setRows((rows) =>
      rows.map((r) => {
        const p = products.find((x) => x.id === r.productId);
        if (r.saved || !p || num(r.unitPrice) !== Number(rates[p.id] ?? p.defaultRentalRate ?? 0)) return r;
        return { ...r, unitPrice: String(next[p.id] ?? p.defaultRentalRate ?? 0) };
      })
    );

  useEffect(() => {
    // These keep trying while the internet is weak
    const stop = [
      loadList<Company>("/api/companies", setCompanies),
      loadList<Product>("/api/products", (data) => {
        setProducts(data);
        setProductsHere(true);
      }),
      loadList<Customer>("/api/customers", setCustomers),
    ];
    if (doc?.customerId) loadRates(doc.customerId, false);
    // On a computer the first box is ready to type in; on a phone that would open the keyboard at once
    if (isNew && window.matchMedia("(pointer: fine)").matches) document.querySelector<HTMLInputElement>("#form-customer input")?.focus();
    return () => stop.forEach((s) => s());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const typeCustomer = (name: string) => {
    const linked = customers.find((c) => c.id === f.customerId);
    if (isNew && f.customerId && linked?.name !== name) {
      set({ customerName: name, customerId: "" });
      askRates();
      applyRates({});
      setRates({});
    } else set({ customerName: name });
  };
  const pickCustomer = (c: Customer) => {
    set({
      customerId: c.id,
      customerName: c.name,
      customerPhone: c.mobile || "",
      customerAddress: c.billingAddress || "",
      customerGstin: c.gstin || "",
      ...(c.state && c.state !== gstState ? { gstState: c.state, gstTouched: true } : {}),
    });
    loadRates(c.id, true);
  };

  const inUse = useMemo(() => products.filter((p) => p.isActive !== false), [products]);
  const itemOptions = useMemo(
    () =>
      inUse.map((p) => ({
        value: p.id,
        label: p.name,
        searchText: p.sizeSpec || "",
        hint: [p.sizeSpec, `₹${rates[p.id] ?? p.defaultRentalRate}`, `${Number(p.availableQuantity || 0)} in godown`].filter(Boolean).join(" · "),
      })),
    [inUse, rates]
  );
  const optionsFor = (r: Row) =>
    r.productId && !inUse.some((p) => p.id === r.productId) ? [{ value: r.productId, label: r.itemName }, ...itemOptions] : itemOptions;

  // ------------------------------------------------------------------ Item lines
  const active = f.rows.filter((r) => !r.removed && !isBlank(r));
  const itemRows = active.filter((r) => !r.isNote);
  const blankId = f.rows.find(isBlank)?.id || "";

  /** Moves to a box that is just being drawn. If somebody is already typing in another box by then, they stay there. */
  const goTo = (id: string) => {
    const from = document.activeElement;
    window.setTimeout(() => {
      const now = document.activeElement;
      if (now !== from && now instanceof HTMLElement && now.matches("input, textarea, select")) return;
      focusAndSelect(document.getElementById(id));
    }, 30);
  };
  const openBlank = () => setOpenList((was) => ({ id: blankId, n: (was?.n || 0) + 1 }));

  /** An item for a line: its size and rate come with it; how many, days and note stay */
  const pickItem = (rowId: string, productId: string, given?: Product) => {
    const p = given || products.find((x) => x.id === productId);
    if (!p || f.rows.find((r) => r.id === rowId)?.productId === p.id) return;
    update(rowId, { productId: p.id, itemName: p.name, sizeSpec: p.sizeSpec || "", unitPrice: String(rates[p.id] ?? p.defaultRentalRate ?? 0) });
  };
  const removeRow = (r: Row) =>
    // A saved line stays on the screen, crossed out, so it can be put back
    setRows((rows) => (r.saved ? rows.map((x) => (x.id === r.id ? { ...x, removed: true } : x)) : rows.filter((x) => x.id !== r.id)));
  const move = (id: string, step: -1 | 1) =>
    setRows((rows) => {
      const i = rows.findIndex((r) => r.id === id);
      let j = i + step;
      while (rows[j]?.removed) j += step;
      if (i < 0 || !rows[j] || isBlank(rows[j])) return rows;
      const next = [...rows];
      [next[i], next[j]] = [next[j], next[i]];
      return next;
    });
  const addNoteLine = () => {
    const id = generateUuid();
    setRows((rows) => {
      const note: Row = { ...blankRow(id), isNote: true, quantity: "0", unitPrice: "0" };
      const at = rows.findIndex(isBlank);
      return at < 0 ? [...rows, note] : [...rows.slice(0, at), note, ...rows.slice(at)];
    });
    goTo(`note-line-${id}`);
  };
  /** The same item in one more place: a new line right under it */
  const addSamePlace = (r: Row) => {
    const id = generateUuid();
    setRows((rows) => {
      const at = rows.findIndex((x) => x.id === r.id);
      return [...rows.slice(0, at + 1), { ...r, id, saved: false, quantity: "1", place: "", note: "", showPlace: true, showNote: false }, ...rows.slice(at + 1)];
    });
    goTo(`place-${id}`);
  };
  /** Up and Down: the same box of the item above or below. Ctrl + D: remove this item. */
  const lineKeys = (r: Row) => (e: React.KeyboardEvent<HTMLElement>) => {
    if (e.defaultPrevented || e.altKey || e.shiftKey) return;
    const ctrl = e.ctrlKey || e.metaKey;
    const step = { ArrowDown: 1, ArrowUp: -1 }[e.key];
    const box = e.target instanceof HTMLInputElement ? e.target : null;
    if (ctrl && e.key.toLowerCase() === "d") {
      e.preventDefault(); // not the browser's bookmark
      if (e.repeat || isBlank(r) || r.removed) return;
      const i = active.indexOf(r);
      const next = active[i + 1] || active[i - 1];
      removeRow(r);
      if (next) goTo(next.isNote ? `note-line-${next.id}` : `qty-${next.id}`);
      else openBlank();
    } else if (!ctrl && step && box?.dataset.box && !box.list) {
      e.preventDefault();
      const other = itemRows[itemRows.findIndex((x) => x.id === r.id) + step];
      const line = document.querySelector(`[data-line="${other?.id || (step > 0 ? blankId : "")}"]`);
      focusAndSelect(line?.querySelector<HTMLElement>(`[data-box="${box.dataset.box}"]`) || line?.querySelector<HTMLElement>('[data-box="quantity"], [role="combobox"]'));
    } else enterGoesToNextItem(r.id)(e);
  };
  const enterGoesToNextItem = (id: string) => (e: React.KeyboardEvent<HTMLElement>) => {
    if (e.key !== "Enter" || e.defaultPrevented || e.nativeEvent.isComposing || !(e.target instanceof HTMLInputElement)) return;
    e.preventDefault();
    const next = itemRows[itemRows.findIndex((r) => r.id === id) + 1];
    if (!next) return openBlank();
    const line = document.querySelector(`[data-line="${next.id}"]`);
    focusAndSelect(line?.querySelector<HTMLElement>(`[data-box="${e.target.dataset.box}"]`) || line?.querySelector<HTMLElement>('[data-box="quantity"]'));
  };

  // Pieces already sent that this change takes off the bill, and the line each one is explained under
  const sentCounts = useMemo(() => sentCountsByProduct(gatePasses), [gatePasses]);
  const takenOff = [...sentCounts].flatMap(([productId, counts]) => {
    const now = itemRows.filter((r) => r.productId === productId);
    // An empty box is still being typed in: count it as it was
    const onBill = now.reduce((s, r) => s + (r.quantity.trim() === "" ? Number(before.get(r.id)?.quantity) || 0 : num(r.quantity)), 0);
    const t = sentPiecesToTakeOff(counts, onBill);
    if (t.toStock + t.alreadyBack === 0) return [];
    const was = (r: Row) => before.get(r.id)?.productId === productId;
    const under =
      f.rows.find((r) => r.removed && was(r)) ||
      itemRows.find((r) => was(r) && r.productId !== productId) ||
      now.find((r) => num(r.quantity) < Number(before.get(r.id)?.quantity || 0)) ||
      now[now.length - 1];
    const text =
      `${counts.sent} ${counts.name} were sent.` +
      (t.toStock > 0 ? ` Saving puts ${t.toStock} back in stock.` : "") +
      (t.alreadyBack > 0 ? ` ${t.alreadyBack} came back already, stock has them.` : "") +
      (t.lostStay > 0 ? ` ${t.lostStay} damaged or missing stay on the damage list.` : "");
    return [{ productId, name: counts.name, toStock: t.toStock, under: under?.id || "", text }];
  });
  const putBack = takenOff.filter((t) => t.toStock > 0);

  // ------------------------------------------------------------------ Dates
  const daysOf = (l: { entryType?: string; days?: unknown }) => ({ entryType: l.entryType, days: l.days });
  const longest = longestLineDays(itemRows.map(daysOf));
  const datesBefore = isBill && bill ? billDatesNow(bill) : null;
  const docDays = datesBefore?.days || Number(quotation?.rentalDays) || 1;
  const longestBefore = longestLineDays(savedLines.map((l) => ({ entryType: l.entryType, days: l.days || docDays })));
  const extraDays = Math.round(num(f.extraDays));
  const dates = (() => {
    if (isBill && bill) return billDatesFromDays(bill, { from: f.date || undefined, longestBefore, longestNow: longest, extraDays });
    const days = longest || 1;
    // A quotation made before there was one Date keeps its last day until its Date or Days change
    const same = quotation && f.date === day10(quotation.rentalStartDate) && days === longestBefore;
    return { from: f.date, days, extraDays: 0, to: same ? day10(quotation.rentalEndDate) : quoteEndDate(f.date, days), changed: !same };
  })();

  // ------------------------------------------------------------------ Money, worked out the same way as the server
  const companyChoices = companies.filter((c) => c.isActive !== false || c.id === doc?.companyId);
  const chosen = companies.find((c) => c.id === f.companyId) || null;
  const companyChanged = !!doc && !!chosen && f.companyId !== doc.companyId;

  useEffect(() => {
    if (!isNew || !f.companyId) return;
    let gone = false;
    fetch(`/api/company/next-number?kind=${kind}&companyId=${encodeURIComponent(f.companyId)}&date=${f.docDate}`, { credentials: "include" })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => !gone && d?.number && setNextNumber(d.number))
      .catch(() => undefined);
    return () => {
      gone = true;
    };
  }, [isNew, kind, f.companyId, f.docDate]);
  /** What is printed as Terms and Conditions until somebody types their own here */
  const usualTerms = footTermsOf(isNew || companyChanged ? { footTerms: doc?.footTerms, companySnapshot: chosen } : doc, kind);
  const taxType = (isNew || companyChanged ? chosen?.gstType : doc?.taxType) || "NON_GST";
  const isGst = isGstRegistered(taxType);
  const homeState = (isNew || companyChanged ? chosen?.state : (doc?.companySnapshot as { state?: string } | null)?.state) || (isNew ? "" : "Tamil Nadu");
  const gstState = f.gstState || homeState;
  const wasIgst = Number(doc?.igstRate || 0) > 0 || Number(doc?.igstAmount || 0) > 0;
  const interState = isNew || companyChanged || f.gstTouched ? isInterStateSupply(homeState, gstState) : wasIgst;

  const amountOf = (r: Row) => {
    const was = before.get(r.id);
    // A line whose numbers did not change keeps its saved amount
    if (was?.amount !== undefined && was.amount !== null && num(r.quantity) === Number(was.quantity) && num(r.unitPrice) === Number(was.unitPrice) && num(r.days) === Number(was.days || docDays) && r.productId === (was.productId || "")) {
      return Number(was.amount) || 0;
    }
    return round2(num(r.quantity) * num(r.unitPrice) * Math.max(1, num(r.days)));
  };
  const itemsTotal = round2(itemRows.reduce((s, r) => s + amountOf(r), 0));
  const othersTotal = round2(f.others.reduce((s, c) => s + num(c.amount), 0));
  const fin = calculateDocumentFinancials({
    taxType: taxType as Company["gstType"],
    itemsSubtotal: itemsTotal,
    transportCharges: num(f.transport),
    loadingCharges: num(f.loading),
    laborCharges: num(f.labour),
    otherCharges: othersTotal,
    discountAmount: num(f.discount),
    isInterState: interState,
  });
  // A saved bill can also have extra days rent and damage charges
  const extraRent =
    bill && datesBefore
      ? extraDaysRentAfterEdit({
          charge: Number(bill.additionalRentalCharges || 0),
          extraDaysBefore: datesBefore.extraDays,
          extraDaysAfter: dates.extraDays,
          rentPerDayBefore: savedLines.filter((l) => l.entryType !== "note").reduce((s, l) => s + (Number(l.quantity) || 0) * (Number(l.unitPrice) || 0), 0),
          rentPerDayAfter: itemRows.reduce((s, r) => s + num(r.quantity) * num(r.unitPrice), 0),
        })
      : 0;
  const total = bill
    ? calculateFinalSettlement({
        originalGrandTotal: fin.grandTotal,
        additionalRentalCharges: extraRent,
        approvedDamageCharges: Number(bill.approvedDamageCharges || 0),
        approvedMissingCharges: Number(bill.approvedMissingCharges || 0),
        lateFeeCharges: Number(bill.lateFeeCharges || 0),
        taxRatePercent: billTaxRatePercent(companyChanged ? fin : bill),
        discountAmount: Number((bill as { settlementDiscountAmount?: number }).settlementDiscountAmount || 0),
      }).revisedGrandTotal
    : fin.grandTotal;
  const extrasOnTop = round2(total - fin.grandTotal);
  const paid = bill ? round2(Number(bill.amountPaid || 0) + Number(bill.advancePaid || 0) + Number(bill.depositAdjustment || 0)) : isBill ? num(f.advance) : 0;
  const toPay = round2(total - paid);
  const finished = !!bill && ["CLOSED", "SETTLED", "PAID"].includes(String(bill.status));

  // ------------------------------------------------------------------ Save
  const fail = (message: string, boxId?: string) => {
    setError(message);
    if (boxId) goTo(boxId);
  };

  const save = async (saidYes = false) => {
    if (savingNow.current) return;
    setError(null);
    if (company && !company.isActive) return fail(`${company.name} is switched off. Press the company name at the top and choose another company.`);
    if (!f.customerName.trim()) {
      document.querySelector<HTMLInputElement>("#form-customer input")?.focus();
      return fail("Type the customer name.");
    }
    // The phone can be left empty, but a newly typed one must be a real 10-digit number
    if (f.customerPhone.trim() && f.customerPhone.trim() !== atStart.customerPhone.trim() && phoneDigits(f.customerPhone).length !== 10) {
      return fail("Type a 10-digit phone number, or leave the phone empty.", "form-phone");
    }
    if (!f.sameShip && !f.shipToName.trim() && !f.shipToAddress.trim()) return fail("Type the Shipped to name or address, or tick Same as Billed to.", "form-ship-name");
    if (!isRealDate(f.date) && (isNew || f.date !== atStart.date)) return fail("Choose the date.", "form-date");
    if (!isRealDate(f.docDate)) return fail(`Choose the ${word} date.`);
    const tooLong = (t: string) => t.trim().length > FOOT_MAX_LETTERS || t.split("\n").filter((l) => l.trim()).length > FOOT_MAX_LINES;
    if (tooLong(f.foot)) return fail(`The notes are too long for the page: ${FOOT_MAX_LINES} lines at most.`, "form-foot");
    if (f.terms !== null && f.terms.trim() !== usualTerms && tooLong(f.terms)) return fail(`The terms and conditions are too long for the page: ${FOOT_MAX_LINES} lines at most.`, "form-terms");
    if (doc && !f.number.trim()) return fail(`Type the ${word} number.`, "form-number");
    if (bill && f.docDate !== atStart.docDate && isRealDate(atStart.docDate)) {
      const year = billYearOf(atStart.docDate);
      if (f.docDate < year.start || f.docDate > year.end) {
        return fail(`Bill number ${bill.billNumber} is for the year ${year.label}, so the bill date must be from ${plainDate(year.start)} to ${plainDate(year.end)}.`);
      }
    }
    if (itemRows.length === 0) return fail(doc ? `A ${word} needs at least one item.` : "Add at least one item and its quantity.");
    for (const r of itemRows) {
      const q = Number(r.quantity);
      if (!Number.isInteger(q) || q < 1) return fail(`Type how many of ${r.itemName || "this item"}, or remove that line.`, `qty-${r.id}`);
      const d = Number(r.days);
      if (!Number.isInteger(d) || d < 1 || d > 365) return fail(`Type the days for ${r.itemName} as a whole number from 1 to 365.`, `days-${r.id}`);
    }
    for (const c of f.others) {
      if (c.label.trim() && num(c.amount) <= 0) return fail(`Type the amount for "${c.label.trim()}", or remove that charge.`);
      if (!c.label.trim() && num(c.amount) > 0) return fail("Type a name for every other charge (for example Generator rent).");
    }
    if (isNew && isBill && Math.round(num(f.advance) * 100) > Math.round(total * 100)) {
      return fail(`The advance cannot be more than the bill total ${formatINR(total)}.`, "form-advance");
    }
    if (isGst && (isNew || f.gstTouched) && f.gstState === OTHER_STATE_PENDING) return fail("You chose Other state (IGST). Choose the customer's state under GST.", "form-igst-state");
    // Free items are allowed, but never by mistake
    const free = itemRows.filter((r) => num(r.unitPrice) <= 0 && !(before.has(r.id) && Number(before.get(r.id)?.unitPrice || 0) === 0 && r.productId === (before.get(r.id)?.productId || "")));
    if (free.length > 0 && !window.confirm(`No rate typed for ${free.map((r) => r.itemName).join(", ")}.\n\nSave ${free.length === 1 ? "it" : "them"} as free (₹0)?`)) {
      return fail(`Type the rate for ${free[0].itemName}.`, `rate-${free[0].id}`);
    }
    // Pieces that are still out go back to stock: asked once, here
    if (putBack.length > 0 && !saidYes) return setAskPutBack(putBack);

    savingNow.current = true;
    setSaving(true);
    copy.sending(true);
    try {
      const request = bill ? editBillRequest(bill, saidYes) : wholeRequest();
      const res = await fetchWithAuth(request.url, { method: request.method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(request.body) });
      const data = await res.json().catch(() => ({}));
      if (res.status < 500) copy.sending(false);
      // Goods were sent after this page was opened: the server asks the same question
      if (res.status === 409 && data.code === "SENT_ITEMS" && Array.isArray(data.sentItems)) {
        setAskPutBack(data.sentItems);
        return stopSaving();
      }
      const id = doc?.id || data?.id;
      if (!res.ok || !id) throw new Error(data.error || `Could not save the ${word}. Please try again.`);
      copy.done();
      keepSavedMessage(id, savedWords(data));
      // The bill went to another company: this phone or computer goes there with it, and the bill opens
      if (companyChanged) return void (await switchTo(f.companyId, `${listHref}/${id}`));
      if (doc) router.replace(`${listHref}/${id}`);
      else router.push(`${listHref}/${id}`);
    } catch (e) {
      setError((e as Error)?.message || "Could not save. Check the internet connection and try again.");
      stopSaving();
    }
  };
  /** What to say on the page that opens next: the new total, and what is still to do because of the change. */
  const savedWords = (data: { bill?: Bill; quotation?: Quotation }): string => {
    if (!doc) return `${isBill ? "Bill" : "Quotation"} saved. Send it to the customer or print it.`;
    if (!bill) {
      const q = data.quotation;
      return `Quotation saved. New total ${formatINR(Number(q?.grandTotal ?? total))}.${quotation?.sentAt || quotation?.status === "ACCEPTED" ? " Send the new quotation to the customer again." : ""}`;
    }
    const now = data.bill;
    if (!now) return "Bill saved.";
    const due = Number(now.balanceDue || 0);
    const over = Number(now.customerCredit || 0);
    const wasClosed = bill.status === "CLOSED";
    const words = [`Bill saved. New total ${formatINR(Number(now.grandTotal || 0))}.`];
    if (bill.sentAt) words.push("Send the new bill to the customer again.");
    if (now.billNumber && now.billNumber !== bill.billNumber) words.push(`Now billed by ${now.companySnapshot?.name || "the new company"} as bill ${now.billNumber}.`);
    if (due > 0.005) words.push(`${formatINR(due)} is still to pay.${wasClosed ? " The bill is open again: take the payment, then press Finish bill." : ""}`);
    else if (over > 0.005) words.push(`The customer paid ${formatINR(over)} more than this. Press Give money back under Payments${wasClosed ? ", then Finish bill" : ""}.`);
    else if (wasClosed) words.push("It is still fully paid, so it stays finished.");
    return words.join(" ");
  };
  const stopSaving = () => {
    savingNow.current = false;
    setSaving(false);
  };

  const chargesBody = () => {
    const extraCharges = f.others.filter((c) => num(c.amount) > 0).map((c, i) => ({ id: `charge-${i + 1}`, label: c.label.trim(), amount: num(c.amount) }));
    return { transportCharges: num(f.transport), loadingCharges: num(f.loading), laborCharges: num(f.labour), discountAmount: num(f.discount), extraCharges };
  };
  const deliveryDate = f.deliveryDate || (isNew || doc?.deliveryDate ? f.date : "");

  /** The notes and terms at the bottom, when they were changed */
  const footBody = {
    ...(f.foot.trim() !== atStart.foot.trim() ? { footNotes: f.foot.trim() } : {}),
    ...(f.terms !== null && f.terms.trim() !== usualTerms ? { footTerms: f.terms.trim() } : {}),
  };
  /** A new one: a number typed over the one shown */
  const handNumber = isNew && f.number.trim() && f.number.trim() !== nextNumber ? { handNumber: f.number.trim() } : {};

  /** A new bill or quotation, and the changed quotation: everything on the form */
  const wholeRequest = () => {
    const hall = f.hall.trim();
    const lines = active
      .filter((r) => !r.isNote || r.text.trim())
      .map((r, i) => ({
        id: r.id === FIRST_LINE ? firstLineId.current : r.id,
        entryType: r.isNote ? "note" : "product",
        position: i + 1,
        productId: r.isNote ? undefined : r.productId || undefined,
        itemName: r.isNote ? r.text.trim() : r.itemName,
        text: r.isNote ? r.text.trim() : undefined,
        sizeSpec: r.sizeSpec.trim(),
        quantity: r.isNote ? 0 : Number(r.quantity),
        days: r.isNote ? 0 : Number(r.days),
        unitPrice: r.isNote ? 0 : num(r.unitPrice),
        amount: r.isNote ? 0 : amountOf(r),
        deliveryLocation: r.place.trim() || hall || null,
        notes: r.note.trim() || null,
      }));
    const notesList = lines.flatMap((l) => (l.text ? [l.text] : []));
    const charges = chargesBody();
    const common = {
      customerName: f.customerName.trim(),
      customerPhone: f.customerPhone.trim(),
      customerAddress: f.customerAddress.trim(),
      customerGstin: isGst ? f.customerGstin.trim() || null : doc?.customerGstin || null,
      shipToName: f.sameShip ? "" : f.shipToName.trim(),
      shipToAddress: f.sameShip ? "" : f.shipToAddress.trim(),
      deliveryLocation: hall || null,
      placeOfSupply: hall || null,
      eventName: f.eventName.trim() || null,
      deliveryDate: deliveryDate || null,
      deliveryTime: f.deliveryTime || null,
      ...footBody,
      items: lines,
      documentLines: lines,
      notesList,
      notes: notesList.join("\n"),
      ...charges,
      otherCharges: extraChargesTotal(charges.extraCharges),
    };
    const quoteMoney = { advanceRequired: num(f.advance), securityDepositRequired: num(f.deposit) };
    if (quotation) {
      return {
        url: `/api/quotations/${quotation.id}`,
        method: "PUT",
        body: {
          action: "update",
          ...common,
          ...quoteMoney,
          quotationDate: f.docDate,
          ...(f.number.trim() !== atStart.number ? { quotationNumber: f.number.trim() } : {}),
          ...(f.customerId && f.customerId !== atStart.customerId ? { customerId: f.customerId } : {}),
          ...(dates.changed ? { rentalStartDate: dates.from, rentalEndDate: dates.to, rentalDays: dates.days, expectedReturnDate: dates.to } : {}),
          // Sent only once chosen, so an older quotation keeps its GST until somebody picks a state
          ...(f.gstTouched && f.gstState !== OTHER_STATE_PENDING ? { supplyState: f.gstState } : {}),
        },
      };
    }
    const fresh = { ...handNumber, companyId: f.companyId, customerId: f.customerId || undefined, ...common, rentalStartDate: f.date, rentalDays: dates.days, supplyState: gstState && gstState !== OTHER_STATE_PENDING ? gstState : null };
    return isBill
      ? {
          url: "/api/bills",
          method: "POST",
          body: {
            ...fresh,
            billDate: f.docDate,
            rentalEndDate: dates.to,
            advancePaid: num(f.advance),
          },
        }
      : { url: "/api/quotations", method: "POST", body: { ...fresh, ...quoteMoney, quotationDate: f.docDate } };
  };

  /** A saved bill: only what was changed, so nothing else is touched */
  const editBillRequest = (b: Bill, saidYes: boolean) => {
    const party = {
      customerName: f.customerName, customerPhone: f.customerPhone, customerAddress: f.customerAddress, customerGstin: f.customerGstin,
      shipToName: f.sameShip ? "" : f.shipToName, shipToAddress: f.sameShip ? "" : f.shipToAddress,
    };
    const otherCustomer = !!f.customerId && f.customerId !== atStart.customerId;
    const partyChanged = otherCustomer || (Object.keys(party) as (keyof typeof party)[]).some((k) => party[k].trim() !== atStart[k].trim());
    const event = {
      ...(f.hall.trim() !== atStart.hall ? { place: f.hall.trim() } : {}),
      ...(f.eventName.trim() !== atStart.eventName.trim() ? { eventName: f.eventName.trim() } : {}),
      ...(deliveryDate !== day10(b.deliveryDate) ? { deliveryDate } : {}),
      ...(f.deliveryTime !== atStart.deliveryTime ? { deliveryTime: f.deliveryTime } : {}),
    };
    return {
      url: `/api/bills/${b.id}/items`,
      method: "POST",
      body: {
        fullList: true,
        lines: active.map((r) => {
          if (r.isNote) return { id: r.id, entryType: "note", text: r.text.trim() };
          const was = before.get(r.id);
          const start = atStart.rows.find((x) => x.id === r.id);
          const other = !was || r.productId !== (was.productId || "");
          return {
            id: r.id,
            productId: r.productId || undefined,
            ...(other || r.sizeSpec.trim() !== String(was.sizeSpec || "").trim() ? { sizeSpec: r.sizeSpec.trim() } : {}),
            ...(other || r.note.trim() !== String(was.notes || "").trim() ? { notes: r.note.trim() } : {}),
            ...(r.place.trim() !== (start?.place || "") ? { deliveryLocation: r.place.trim() || f.hall.trim() } : {}),
            quantity: Number(r.quantity),
            unitPrice: num(r.unitPrice),
            days: Number(r.days),
          };
        }),
        dates: {
          ...(f.docDate !== atStart.docDate ? { billDate: f.docDate } : {}),
          ...(f.date !== atStart.date ? { fromDate: f.date } : {}),
          ...(datesBefore && extraDays !== datesBefore.extraDays ? { extraDays } : {}),
        },
        ...(saidYes ? { putSentBack: true } : {}),
        ...(partyChanged ? { parties: { ...party, ...(otherCustomer ? { customerId: f.customerId } : {}) } } : {}),
        ...(Object.keys(event).length > 0 ? { event } : {}),
        ...(companyChanged ? { companyId: f.companyId } : f.number.trim() !== atStart.number ? { billNumber: f.number.trim() } : {}),
        ...(f.gstTouched && f.gstState !== OTHER_STATE_PENDING ? { supplyState: f.gstState } : {}),
        ...footBody,
        charges: chargesBody(),
      },
    };
  };

  const cancel = () => {
    if (doc) {
      if (changed && !window.confirm(`Close without saving? Your changes to this ${word} will be lost.`)) return;
      copy.done();
      return router.replace(backHref);
    }
    // A new one keeps its copy: Cancel may be a wrong press
    if (window.history.length > 1) router.back();
    else router.push(listHref);
  };

  // ------------------------------------------------------------------ Screen
  const title = doc ? `Edit ${word} ${number}` : `New ${word}`;
  const canChooseCompany = companyChoices.length > 1 && !!bill;
  let lineNo = 0;

  const moveButtons = (r: Row) => {
    const at = active.indexOf(r);
    return (
      <>
        <button type="button" tabIndex={-1} disabled={at === 0} onClick={() => move(r.id, -1)} className={iconCls} aria-label="Move up" title="Move up">
          <ArrowUp className="w-4 h-4" />
        </button>
        <button type="button" tabIndex={-1} disabled={at === active.length - 1} onClick={() => move(r.id, 1)} className={iconCls} aria-label="Move down" title="Move down">
          <ArrowDown className="w-4 h-4" />
        </button>
      </>
    );
  };
  /** The amount of a line typed by hand: the rate follows. */
  const typeAmount = (r: Row, amount: number) => update(r.id, { unitPrice: String(round2(amount / (Math.max(1, num(r.quantity)) * Math.max(1, num(r.days))))) });
  /** The total typed by hand: the discount follows, GST included. */
  const typeTotal = (wanted: number) => {
    const rate = fin.taxableAmount > 0 ? Math.round((fin.totalTax / fin.taxableAmount) * 100) : 0;
    const before = round2(fin.taxableAmount + num(f.discount));
    const discount = round2(before - Math.max(0, wanted - extrasOnTop) / (1 + rate / 100));
    if (discount < 0) setError("The total can be made smaller here. To charge more, change a rate or add a charge.");
    else setError(null);
    set({ discount: discount > 0 ? String(discount) : "" });
  };
  const bin = (r: Row) => (
    <button type="button" tabIndex={-1} onClick={() => removeRow(r)} className={`${iconCls} text-slate-500 hover:!text-rose-700 hover:!bg-rose-50`} aria-label="Remove line" title="Remove">
      <Trash2 className="w-[18px] h-[18px]" />
    </button>
  );

  const docDateField = (
    <Field label={isBill ? "Bill date" : "Quotation date"} htmlFor="form-doc-date">
      <input id="form-doc-date" type="date" value={f.docDate} onChange={(e) => set({ docDate: e.target.value })} className={boxCls} />
    </Field>
  );

  return (
    <div className="max-w-[1200px] mx-auto pb-36">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-x-6 gap-y-3">
        <h1 className="text-2xl font-semibold text-slate-900">{title}</h1>
        {canChooseCompany && (
          <label className="flex items-center gap-3 w-full sm:w-auto min-w-0 text-base text-slate-700">
            <span className="shrink-0">Bill from</span>
            <select id="form-company" value={f.companyId} onChange={(e) => set({ companyId: e.target.value })} className={`${boxCls} sm:w-auto min-w-0`}>
              {companyChoices.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.displayName || c.name} {isGstRegistered(c.gstType) ? "(GST)" : "(no GST)"}
                </option>
              ))}
            </select>
          </label>
        )}
        {company && manyCompanies && (
          <p className="text-base text-slate-700">
            From <span className="font-semibold text-slate-900">{company.name}</span>
          </p>
        )}
      </div>

      <UnfinishedCopy
        word={doc ? `change to this ${word}` : word}
        listHref={backHref}
        found={usable}
        onContinue={() => {
          const kept = copy.take();
          if (!kept?.form) return;
          setF({ ...f, ...kept.form });
          if (kept.form.customerId) loadRates(kept.form.customerId, false);
        }}
        onThrowAway={copy.forget}
      />
      {finished && (
        <p className="mb-4 rounded-lg bg-amber-50 border border-amber-200 px-4 py-2.5 text-base text-amber-900">
          This bill is finished. If the customer has to pay more after your change, or get money back, the bill opens again for that.
        </p>
      )}

      <form
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          save();
        }}
        onKeyDown={enterMovesToNextField}
        className="bg-white border border-slate-200 rounded-xl"
      >
        {/* Who, when and where */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-x-10 gap-y-2 p-4 sm:p-5">
          <section aria-label="Billed to" className="space-y-2">
            <h2 className="text-base font-semibold text-slate-900">Billed to</h2>
            <Field label="Customer">
              <div id="form-customer">
                <CustomerNameInput customers={customers} value={f.customerName} onChange={typeCustomer} onPick={pickCustomer} pickedCustomerId={f.customerId} placeholder="Start typing the name" required />
              </div>
              {Object.keys(rates).length > 0 && <p className="mt-1 text-sm text-blue-800">This customer&rsquo;s own rates are used for {Object.keys(rates).length} item(s).</p>}
            </Field>
            <Field label="Phone" htmlFor="form-phone">
              <input id="form-phone" type="tel" inputMode="numeric" autoComplete="off" value={f.customerPhone} onChange={(e) => set({ customerPhone: e.target.value })} placeholder="10-digit mobile" className={`${boxCls} tabular-nums`} />
            </Field>
            <Field label="Address" htmlFor="form-address" top>
              <textarea id="form-address" rows={1} value={f.customerAddress} onChange={(e) => set({ customerAddress: e.target.value })} placeholder="If any" className={`${boxCls} !h-auto min-h-11 lg:min-h-10 py-2 leading-snug [field-sizing:content] resize-none`} />
            </Field>
            {(isGst || f.customerGstin) && (
              <Field label="GST no." htmlFor="form-gstin">
                <input id="form-gstin" type="text" autoComplete="off" value={f.customerGstin} onChange={(e) => set({ customerGstin: e.target.value.toUpperCase() })} placeholder="If any" className={boxCls} />
              </Field>
            )}
            <Field label="Shipped to">
              <label className="inline-flex items-center gap-2 min-h-10 text-base text-slate-800 cursor-pointer">
                <input type="checkbox" className="w-5 h-5 accent-blue-700" checked={f.sameShip} onChange={(e) => set({ sameShip: e.target.checked })} />
                Same as Billed to
              </label>
            </Field>
            {!f.sameShip && (
              <>
                <Field label="Name" htmlFor="form-ship-name">
                  <input id="form-ship-name" type="text" autoComplete="off" value={f.shipToName} onChange={(e) => set({ shipToName: e.target.value })} className={boxCls} />
                </Field>
                <Field label="Address" htmlFor="form-ship-address" top>
                  <textarea id="form-ship-address" rows={1} value={f.shipToAddress} onChange={(e) => set({ shipToAddress: e.target.value })} className={`${boxCls} !h-auto min-h-11 lg:min-h-10 py-2 leading-snug [field-sizing:content] resize-none`} />
                </Field>
              </>
            )}
          </section>

          <section aria-label="Function" className="space-y-2 max-lg:pt-3">
            <h2 className="text-base font-semibold text-slate-900">Function</h2>
            <Field label={isBill ? "Bill no." : "Quotation no."} htmlFor="form-number">
              <input
                id="form-number"
                type="text"
                autoComplete="off"
                maxLength={40}
                disabled={companyChanged}
                value={companyChanged ? "New number" : isNew && !f.number && !numberOpen ? nextNumber : f.number}
                onChange={(e) => {
                  setNumberOpen(true);
                  set({ number: e.target.value });
                }}
                // Left empty: the next number comes back
                onBlur={() => setNumberOpen(false)}
                className={boxCls}
              />
            </Field>
            {!!doc && !isBill && docDateField}
            <Field label="Date" htmlFor="form-date">
              <input id="form-date" type="date" value={f.date} onChange={(e) => set({ date: e.target.value })} className={boxCls} />
            </Field>
            <Field label="Hall / place" htmlFor="form-hall">
              <input id="form-hall" type="text" autoComplete="off" value={f.hall} onChange={(e) => set({ hall: e.target.value })} placeholder="e.g. VIT Auditorium, Vellore" className={boxCls} />
            </Field>
            <Field label="Function" htmlFor="form-event">
              <input id="form-event" type="text" autoComplete="off" value={f.eventName} onChange={(e) => set({ eventName: e.target.value })} placeholder="e.g. Wedding, Convocation" className={boxCls} />
            </Field>
            {showMore ? (
              <>
                <Field label="Delivery" htmlFor="form-delivery">
                  <div className="grid grid-cols-2 gap-2">
                    <input id="form-delivery" type="date" value={f.deliveryDate || f.date} onChange={(e) => set({ deliveryDate: e.target.value === f.date ? "" : e.target.value })} className={boxCls} />
                    <input id="form-time" type="time" aria-label="Delivery time" value={f.deliveryTime} onChange={(e) => set({ deliveryTime: e.target.value })} className={boxCls} />
                  </div>
                </Field>
                {(isNew || isBill) && docDateField}
              </>
            ) : (
              <button type="button" onClick={() => setShowMore(true)} className={linkCls}>
                <Plus className="w-4 h-4" aria-hidden="true" /> Delivery time and {word} date
              </button>
            )}
            {!!datesBefore?.extraDays && (
              <Field label="Extra days" htmlFor="form-extra-days">
                <NumberInput id="form-extra-days" min="0" value={f.extraDays} onChange={(e) => set({ extraDays: e.target.value })} className={`${numCls} max-w-24`} />
              </Field>
            )}
            {(dates.days > 1 || dates.extraDays > 0) && isRealDate(dates.to) && (
              <p className="text-base text-slate-600">
                Rent for <span className="font-semibold text-slate-900">{dates.days} {dates.days === 1 ? "day" : "days"}</span>
                {dates.extraDays > 0 ? ` and ${dates.extraDays} extra ${dates.extraDays === 1 ? "day" : "days"}` : ""}, till <span className="font-semibold text-slate-900">{plainDate(dates.to)}</span>
              </p>
            )}
          </section>
        </div>

        {/* Items */}
        <section aria-label="Items" className="border-t border-slate-200 px-4 sm:px-5 pt-4 pb-4">
          <h2 className="xl:sr-only mb-2 text-base font-semibold text-slate-900">Items ({itemRows.length})</h2>
          <div aria-hidden="true" className={`${LINE_GRID} max-xl:hidden pb-2 text-sm font-medium text-slate-600 border-b border-slate-200`}>
            <span className="text-center">#</span>
            <span>Item ({itemRows.length})</span>
            <span>Size</span>
            <span className="text-right pr-3">Qty</span>
            <span className="text-right pr-3">Days</span>
            <span className="text-right pr-3">Rate (₹)</span>
            <span className="text-right">Amount</span>
            <span />
          </div>

          <div className="divide-y divide-slate-100">
            {f.rows.map((r) => {
              const sentNote = takenOff.filter((t) => t.under === r.id).map((t) => (
                <p key={t.productId} className="mt-1 text-sm text-amber-800 xl:pl-8">{t.text}</p>
              ));
              if (r.removed) {
                return (
                  <div key={r.id} className="py-2">
                    <div className="flex items-center gap-3 text-base text-slate-500">
                      <span className="flex-1 min-w-0 line-through truncate xl:pl-8">{r.isNote ? r.text : `${r.itemName} × ${before.get(r.id)?.quantity ?? r.quantity}`}</span>
                      <button type="button" onClick={() => update(r.id, { removed: false })} className="h-9 px-3 inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white text-sm text-slate-700">
                        <Undo2 className="w-4 h-4" aria-hidden="true" /> Put back
                      </button>
                    </div>
                    {sentNote}
                  </div>
                );
              }
              const n = ++lineNo;
              if (r.isNote) {
                return (
                  <div key={r.id} className="py-1.5 flex items-center gap-2">
                    <span className="w-6 shrink-0 text-center text-sm text-slate-500 tabular-nums">{n}</span>
                    <StickyNote className="w-4 h-4 shrink-0 text-amber-700" aria-hidden="true" />
                    <input id={`note-line-${r.id}`} type="text" aria-label="Note line" value={r.text} onChange={(e) => update(r.id, { text: e.target.value })} placeholder={`Note printed on the ${word}, e.g. Deliver before 8 am`} className={`${boxCls} flex-1`} />
                    <span className="flex shrink-0">{moveButtons(r)}{bin(r)}</span>
                  </div>
                );
              }
              const blank = isBlank(r);
              const noteOpen = r.showNote || !!r.note;
              const placeOpen = r.showPlace || !!r.place;
              return (
                <div key={r.id} data-line={r.id} onKeyDown={lineKeys(r)} className="py-2 xl:py-1.5">
                  <div className={LINE_GRID}>
                    <span className="order-1 col-span-1 self-center text-center text-sm text-slate-500 tabular-nums">{n}</span>
                    <div className={`order-2 xl:col-span-1 min-w-0 ${blank ? "col-span-11" : "col-span-9"}`}>
                      <SearchableSelect
                        ariaLabel="Item"
                        value={r.productId}
                        openSignal={openList?.id === r.id ? openList.n : 0}
                        onChosen={() => goTo(`qty-${r.id}`)}
                        onNothing={blank ? () => goTo("form-transport") : undefined}
                        onChange={(v) => pickItem(r.id, v)}
                        onCreate={(typed) => setAddNew({ rowId: r.id, name: typed })}
                        placeholder="Add item: type its name"
                        searchPlaceholder="Type item name or size"
                        emptyText="No item with that name"
                        loading={!productsHere}
                        options={optionsFor(r)}
                      />
                    </div>
                    {!blank && (
                      <>
                        <span className="order-3 xl:order-9 col-span-2 xl:col-span-1 flex justify-end">
                          <span className="hidden xl:flex">{moveButtons(r)}</span>
                          {bin(r)}
                        </span>
                        <div className="order-4 col-span-3 xl:col-span-1">
                          <span aria-hidden="true" className={smallCls}>Size</span>
                          <input data-box="size" type="text" autoComplete="off" value={r.sizeSpec} onChange={(e) => update(r.id, { sizeSpec: e.target.value })} className={boxCls} aria-label="Size" />
                        </div>
                        <div className="order-5 col-span-3 xl:col-span-1">
                          <span aria-hidden="true" className={smallCls}>Qty</span>
                          <NumberInput id={`qty-${r.id}`} data-box="quantity" min="1" value={r.quantity} onChange={(e) => update(r.id, { quantity: e.target.value })} className={numCls} aria-label="Quantity" />
                        </div>
                        <div className="order-6 col-span-2 xl:col-span-1">
                          <span aria-hidden="true" className={smallCls}>Days</span>
                          <NumberInput id={`days-${r.id}`} data-box="days" min="1" value={r.days} onChange={(e) => update(r.id, { days: e.target.value })} className={`${numCls} max-xl:px-2`} aria-label="Days" />
                        </div>
                        <div className="order-7 col-span-4 xl:col-span-1">
                          <span aria-hidden="true" className={smallCls}>Rate (₹)</span>
                          <NumberInput id={`rate-${r.id}`} data-box="rate" min="0" step="0.01" value={r.unitPrice} onChange={(e) => update(r.id, { unitPrice: e.target.value })} className={numCls} aria-label="Rate" placeholder="0" />
                        </div>
                        <span className="order-8 hidden xl:block">
                          <AmountBox skipTab label="Amount" value={amountOf(r)} onType={(v) => typeAmount(r, v)} />
                        </span>
                      </>
                    )}
                  </div>
                  {!blank && (
                    <div className="xl:pl-8 mt-1 xl:mt-0 flex flex-wrap items-center gap-x-4 gap-y-1">
                      {noteOpen ? (
                        <label className="flex items-center gap-2 basis-full sm:basis-64 grow min-w-0">
                          <span className="text-sm text-slate-600">Note</span>
                          <input id={`note-${r.id}`} data-box="note" type="text" autoComplete="off" value={r.note} onChange={(e) => update(r.id, { note: e.target.value })} placeholder="e.g. White colour, with bow" className={`${boxCls} !h-9`} />
                        </label>
                      ) : (
                        <button type="button" tabIndex={-1} onClick={() => { update(r.id, { showNote: true }); goTo(`note-${r.id}`); }} className={linkCls}>
                          <Plus className="w-3.5 h-3.5" aria-hidden="true" /> Note
                        </button>
                      )}
                      {placeOpen ? (
                        <span className="flex items-center gap-2 basis-full sm:basis-64 grow min-w-0">
                          <label htmlFor={`place-${r.id}`} className="text-sm text-slate-600">Place</label>
                          <input id={`place-${r.id}`} data-box="place" type="text" list="form-places" autoComplete="off" value={r.place} onChange={(e) => update(r.id, { place: e.target.value })} placeholder="e.g. Stage, Entrance, Side hall" className={`${boxCls} !h-9`} />
                          <button type="button" tabIndex={-1} onClick={() => addSamePlace(r)} className={`${linkCls} shrink-0`}>Same item, another place</button>
                        </span>
                      ) : (
                        <button type="button" tabIndex={-1} onClick={() => { update(r.id, { showPlace: true }); goTo(`place-${r.id}`); }} className={linkCls}>
                          <Plus className="w-3.5 h-3.5" aria-hidden="true" /> Place in the hall
                        </button>
                      )}
                      <span className="xl:hidden ml-auto flex items-center gap-1">
                        {moveButtons(r)}
                        <span className="pl-1 text-base text-slate-600">₹</span>
                        <AmountBox skipTab label="Amount" value={amountOf(r)} onType={(v) => typeAmount(r, v)} className="!w-28" />
                      </span>
                    </div>
                  )}
                  {sentNote}
                </div>
              );
            })}
          </div>
          <datalist id="form-places">
            {[...new Set(itemRows.map((r) => r.place.trim()).filter(Boolean))].map((p) => (
              <option key={p} value={p} />
            ))}
          </datalist>

          <div className="mt-2 flex flex-wrap items-center gap-x-5 gap-y-1">
            <button type="button" onClick={openBlank} className="h-10 px-4 inline-flex items-center gap-2 rounded-lg bg-blue-50 text-blue-800 hover:bg-blue-100 text-base font-semibold">
              <Plus className="w-5 h-5" aria-hidden="true" /> Add item
            </button>
            <button type="button" onClick={addNoteLine} className={linkCls}>
              <Plus className="w-4 h-4" aria-hidden="true" /> Note line
            </button>
            <span className="hidden lg:pointer-fine:inline text-sm text-slate-500">Enter: next item. Enter with no item: charges. Ctrl + D: remove.</span>
          </div>
          {itemNotice && (
            <div className="mt-3 flex items-start gap-2 p-3 rounded-lg bg-amber-50 border border-amber-300 text-amber-900 text-base" role="status">
              <span className="flex-1">{itemNotice}</span>
              <button type="button" onClick={() => setItemNotice(null)} aria-label="Close message" className="p-1">
                <X className="w-4 h-4" />
              </button>
            </div>
          )}
        </section>

        {/* Money */}
        <section aria-label="Total" className="border-t border-slate-200 p-4 sm:p-5 grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_25rem] gap-x-10 gap-y-5">
          {/* The amounts come first for the Tab and Enter keys, and stand on the right on a wide screen */}
          <div className="space-y-2 lg:order-2">
            <div className="flex justify-between text-base text-slate-700">
              <span>Items</span>
              <span className="tabular-nums pr-3">{formatINR(itemsTotal)}</span>
            </div>
            <MoneyRow id="form-transport" label="To and Fro Transport Charges" value={f.transport} onChange={(v) => set({ transport: v })} />
            <MoneyRow id="form-loading" label="Loading and Unloading Charges" value={f.loading} onChange={(v) => set({ loading: v })} />
            {/* No labour charge on new ones; an old bill that has one keeps it until it is cleared here */}
            {(num(atStart.labour) > 0 || num(f.labour) > 0) && <MoneyRow id="form-labour" label="Labour" value={f.labour} onChange={(v) => set({ labour: v })} />}
            {f.others.map((c, i) => {
              const patch = (p: Partial<ChargeRow>) => set({ others: f.others.map((x) => (x.key === c.key ? { ...x, ...p } : x)) });
              return (
                <div key={c.key} className="flex items-center gap-2">
                  <input id={`form-charge-${c.key}`} type="text" aria-label="Charge name" maxLength={80} autoComplete="off" value={c.label} onChange={(e) => patch({ label: e.target.value })} placeholder="e.g. Generator rent" className={`${boxCls} flex-1 min-w-0`} />
                  <button type="button" tabIndex={-1} onClick={() => set({ others: f.others.filter((x) => x.key !== c.key) })} className={iconCls} aria-label={`Remove ${c.label || "this charge"}`}>
                    <X className="w-4 h-4" />
                  </button>
                  <NumberInput id={`form-charge-amount-${i}`} aria-label="Charge amount" min="0" step="0.01" placeholder="0" value={c.amount} onChange={(e) => patch({ amount: e.target.value })} className={`${numCls} max-w-36`} />
                </div>
              );
            })}
            <button
              type="button"
              onClick={() => {
                const key = generateUuid();
                set({ others: [...f.others, { key, label: "", amount: "" }] });
                goTo(`form-charge-${key}`);
              }}
              className={linkCls}
            >
              <Plus className="w-4 h-4" aria-hidden="true" /> Other charge
            </button>
            <MoneyRow id="form-discount" label="Discount" minus value={f.discount} onChange={(v) => set({ discount: v })} />
            {isGst && (
              <div className="flex justify-between text-base text-slate-700">
                <span>{interState ? "IGST 18%" : "GST 18%"}</span>
                <span className="tabular-nums pr-3">{formatINR(fin.totalTax)}</span>
              </div>
            )}
            {Math.abs(extrasOnTop) > 0.004 && (
              <div className="flex justify-between gap-3 text-base text-slate-700">
                <span>Extra days rent and damage</span>
                <span className="tabular-nums pr-3">{formatINR(extrasOnTop)}</span>
              </div>
            )}
            <div className="flex justify-between pt-2 border-t border-slate-200 text-lg font-semibold text-slate-900">
              <label htmlFor="form-total" className="self-center">Total</label>
              <AmountBox id="form-total" label="Total" value={total} onType={typeTotal} className="max-w-36 font-semibold" />
            </div>
            {isBill && isNew && <MoneyRow id="form-advance" label="Advance paid now" value={f.advance} onChange={(v) => set({ advance: v })} />}
            {!isNew && paid > 0 && (
              <div className="flex justify-between text-base text-slate-700">
                <span>Paid so far</span>
                <span className="tabular-nums pr-3">{formatINR(paid)}</span>
              </div>
            )}
            {isBill && paid > 0 && (
              <div className={`flex justify-between text-base font-semibold ${toPay > 0.005 ? "text-rose-700" : "text-emerald-700"}`}>
                <span>{toPay < -0.005 ? "To give back" : "Balance to pay"}</span>
                <span className="tabular-nums pr-3">{formatINR(Math.abs(toPay))}</span>
              </div>
            )}
          </div>
          <div className="space-y-4">
            {isGst && (
              <div className="max-w-sm">
                <GstPlaceChoice idPrefix="form" companyState={homeState} value={gstState} onChange={(v) => set({ gstState: v, gstTouched: true })} />
              </div>
            )}
            {!isBill && (
              <div className="max-w-sm space-y-2">
                <MoneyRow id="form-advance" label="Advance to ask for" value={f.advance} onChange={(v) => set({ advance: v })} />
                <MoneyRow id="form-deposit" label="Deposit, given back later" value={f.deposit} onChange={(v) => set({ deposit: v })} />
              </div>
            )}
            {([
              ["form-foot", "Notes", f.foot, (v: string) => set({ foot: v }), "Printed at the bottom, only if you type something"],
              ["form-terms", "Terms and conditions", f.terms ?? usualTerms, (v: string) => set({ terms: v }), "Nothing is printed"],
            ] as const).map(([id, label, value, onType, hint]) => (
              <div key={id} className="max-w-xl">
                <label htmlFor={id} className="block text-base text-slate-700 mb-1">{label}</label>
                <textarea
                  id={id}
                  rows={Math.min(8, Math.max(2, value.split("\n").length))}
                  value={value}
                  onChange={(e) => onType(e.target.value)}
                  placeholder={hint}
                  className="w-full bg-white border border-slate-300 rounded-lg px-3 py-2 text-base text-slate-900 focus:outline-none focus:border-blue-600 focus:ring-4 focus:ring-blue-100"
                />
              </div>
            ))}
          </div>
        </section>

        {/* Save bar: always at the bottom of the screen */}
        <div className="fixed bottom-0 right-0 left-[var(--menu-width,0px)] z-30 material-bar bottom-bar border-t border-[var(--hairline)]">
          <div className="max-w-[1200px] mx-auto px-4 sm:px-6 py-2.5">
            {askPutBack ? (
              <div role="alert" className="rounded-lg border border-amber-300 bg-amber-50 p-3">
                <p className="text-base font-semibold text-amber-900">These go back to stock: {askPutBack.map((t) => `${t.toStock} ${t.name}`).join(", ")}.</p>
                <p className="text-base text-amber-900">Say yes only if they are in the godown, not with the customer.</p>
                <div className="mt-2 flex flex-wrap gap-2">
                  <button type="button" onClick={() => save(true)} disabled={saving} className="min-h-11 px-6 inline-flex items-center gap-2 text-base font-semibold text-white bg-blue-700 rounded-lg hover:bg-blue-800 disabled:opacity-60">
                    {saving && <Loader2 className="w-4 h-4 animate-spin" />}
                    Yes, put them back in stock
                  </button>
                  <button type="button" onClick={() => setAskPutBack(null)} disabled={saving} className="min-h-11 px-5 text-base font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50">
                    No, go back
                  </button>
                </div>
              </div>
            ) : (
              <div className="flex flex-wrap items-center gap-2 sm:gap-3">
                {error ? (
                  <div className="flex-1 basis-full sm:basis-64 flex items-center gap-2 px-3 py-2 rounded-lg bg-rose-50 border border-rose-200 text-rose-800 text-base" role="alert">
                    <span className="flex-1">{error}</span>
                    <button type="button" onClick={() => setError(null)} aria-label="Close message" className="p-1">
                      <X className="w-4 h-4" />
                    </button>
                  </div>
                ) : (
                  <div className="flex-1 min-w-0 max-sm:basis-full max-sm:flex max-sm:items-baseline max-sm:justify-between text-slate-600">
                    <span className="block text-base sm:text-sm leading-tight">Total</span>
                    <span className="text-xl leading-tight font-semibold text-slate-900 tabular-nums">{formatINR(total)}</span>
                  </div>
                )}
                <button type="button" data-key="back" onClick={cancel} disabled={saving} className="h-12 lg:h-11 px-5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 text-base">
                  Cancel
                </button>
                <button type="submit" data-key="save" disabled={saving} className="max-sm:flex-1 inline-flex items-center justify-center gap-2 h-12 lg:h-11 px-6 sm:px-10 rounded-lg bg-blue-700 hover:bg-blue-800 text-white text-lg font-semibold disabled:opacity-60 transition-colors">
                  {saving && <Loader2 className="w-5 h-5 animate-spin" />}
                  {saving ? "Saving…" : doc ? "Save changes" : `Save ${word}`}
                  <KeyHint>Ctrl+S</KeyHint>
                </button>
              </div>
            )}
          </div>
        </div>
      </form>

      {addNew && (
        <AddItemDialog
          initialName={addNew.name}
          onClose={() => setAddNew(null)}
          onAdded={(product, alreadyExisted) => {
            setProducts((prev) => (prev.some((x) => x.id === product.id) ? prev : [...prev, product]));
            pickItem(addNew.rowId, product.id, product);
            goTo(`qty-${addNew.rowId}`);
            setAddNew(null);
            // An item with this name was already saved: it is picked, and the number typed is not added to its stock
            setItemNotice(
              alreadyExisted
                ? `This item already exists, so it was picked from the list. Its rate is ${formatINR(rates[product.id] ?? product.defaultRentalRate ?? 0)}. The number you typed was not added to stock. Use Stock count or Stock entry.`
                : null
            );
          }}
        />
      )}
    </div>
  );
}
