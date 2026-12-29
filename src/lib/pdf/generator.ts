// ============================================================================
// PDF GENERATION ENGINE
// Bills and quotations follow the owner's print format ("7 Kostal")
// Supports Multi-Branch Sections, INR Amount in Words, Bank Details
// ============================================================================

import { jsPDF } from "jspdf";
import autoTable, { type CellHookData, type RowInput } from "jspdf-autotable";
import type { Bill, Company, DocumentLine, GatePass, Quotation } from "../types";
import { numberToIndianWords, isGstRegistered, additionsGst, billTaxRatePercent } from "../calculations/financial";
import { otherChargeLines } from "../extraCharges";
import { footNotesOf } from "../footNotes";
import type { Paper } from "./paper";
import { quoteDateSummary } from "../calculations/quoteDates";

const MARGIN = 12;
/** Lowest point any footer text may reach; the page number sits below it. */
const pageBottom = (doc: jsPDF) => doc.internal.pageSize.getHeight() - MARGIN - 4;
type RGB = [number, number, number];

const round2 = (n: number) => Math.round((Number(n) + Number.EPSILON) * 100) / 100;

/**
 * Amounts in the PDF. The built-in PDF font has no rupee sign (it prints a wrong character), so amount columns carry
 * "(Rs.)" in their heading and amounts in sentences are written "Rs. 1,234.00".
 */
const money = (n: unknown) =>
  (Number(n) || 0).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const rupees = (n: unknown) => `Rs. ${money(n)}`;

/** Text typed by staff, made safe for the built-in PDF font (it has no rupee glyph). */
function pdfText(value: unknown): string {
  return String(value ?? "")
    .replace(/₹\s*/g, "Rs. ")
    .trim();
}

/** Compares names and notes the way a person would: case, extra spaces and a leading bullet do not matter. */
const textKey = (value: unknown) =>
  String(value ?? "")
    .replace(/^[\s•*-]+/, "")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();

/** Amount in words for the printed total, worked out here so it always matches the figure (paise included). */
function amountWords(total: number): string {
  const value = round2(Math.abs(Number(total) || 0));
  const words = numberToIndianWords(value);
  const paise = Math.round((value - Math.floor(value)) * 100);
  if (paise <= 0) return words;
  const paiseWords = numberToIndianWords(paise).replace(/^Rupees\s+/, "").replace(/\s+Only$/, "");
  return Math.floor(value) === 0
    ? `${paiseWords} Paise Only`
    : words.replace(/\s+Only$/, ` and ${paiseWords} Paise Only`);
}

/** Last row of the most recent table. */
const lastTableY = (doc: jsPDF, fallback: number) =>
  (doc as unknown as { lastAutoTable?: { finalY?: number } }).lastAutoTable?.finalY || fallback;

// ---------------------------------------------------------------------------
// Lines of a bill or quotation, in printed order
// ---------------------------------------------------------------------------

/** Fields shared by document lines (the bill page's saved lines) and the stored item rows. */
interface LineSource {
  id?: string | null;
  entryType?: string | null;
  position?: number | null;
  productId?: string | null;
  itemName?: string | null;
  text?: string | null;
  sizeSpec?: string | null;
  quantity?: number | null;
  days?: number | null;
  unitPrice?: number | null;
  amount?: number | null;
  deliveryLocation?: string | null;
  /** Note for this item */
  notes?: string | null;
}

interface PrintDoc {
  documentLines?: DocumentLine[] | null;
  items?: LineSource[] | null;
  branches?: { items?: LineSource[] | null }[] | null;
  placeOfSupply?: string | null;
  deliveryLocation?: string | null;
  notes?: string | null;
  notesList?: string[] | null;
}

interface PrintLine {
  kind: "note" | "product";
  /** Note text, or the item name */
  text: string;
  productId: string;
  /** Where the item is placed: hall / room / spot ("" when it is just the place of supply) */
  hall: string;
  /** Note for this item ("" when none) */
  note: string;
  sizeSpec: string;
  quantity: number;
  days: number;
  unitPrice: number;
  amount: number;
}

const isNoteLine = (l: LineSource) =>
  l.entryType === "note" ||
  (l.entryType !== "product" && !l.productId && Boolean(l.text || (l.itemName && !l.quantity)));

/** Stored item rows (bill_items / quotation_items), whichever form the document was loaded in. */
const storedItems = (d: PrintDoc): LineSource[] =>
  d.items && d.items.length > 0 ? d.items : (d.branches || []).flatMap((b) => b.items || []);

/** The hall / room of an item, left out when it only repeats the place of supply printed in the header. */
function hallOf(d: PrintDoc, ...values: (string | null | undefined)[]): string {
  const hall = pdfText(values.find((v) => String(v ?? "").trim()) ?? "");
  if (!hall) return "";
  const key = textKey(hall);
  return key === textKey(d.placeOfSupply) || key === textKey(d.deliveryLocation) ? "" : hall;
}

function noteText(l: LineSource): string {
  const text = pdfText(l.text || l.itemName || "");
  // A note added on the bill page and never typed into is saved with the placeholder "Note": nothing to print.
  return textKey(text) === "note" ? "" : text;
}

/**
 * Lines to print. The bill / quotation page keeps line order, notes and the item's hall in `documentLines`; the stored
 * item rows only follow product lines. So when there are document lines they decide what is printed and in which
 * order, and each product line takes its quantity, rate and amount from its stored item row when one matches.
 */
function printLines(d: PrintDoc): { lines: PrintLine[]; fromDocumentLines: boolean } {
  const stored = storedItems(d);
  const docLines = (d.documentLines || []) as LineSource[];

  const toProduct = (l: LineSource, item?: LineSource): PrintLine => ({
    kind: "product",
    text: pdfText(l.itemName || item?.itemName || "Item"),
    productId: String(l.productId || item?.productId || ""),
    hall: hallOf(d, l.deliveryLocation, item?.deliveryLocation),
    note: pdfText(String(l.notes || item?.notes || "").trim()),
    sizeSpec: pdfText(l.sizeSpec || item?.sizeSpec || ""),
    quantity: Number(item?.quantity ?? l.quantity) || 0,
    days: Number(item?.days ?? l.days) || 1,
    unitPrice: Number(item?.unitPrice ?? l.unitPrice) || 0,
    amount: Number(item?.amount ?? l.amount) || 0,
  });
  const toNote = (l: LineSource): PrintLine | null => {
    const text = noteText(l);
    return text
      ? { kind: "note", text, productId: "", hall: "", note: "", sizeSpec: "", quantity: 0, days: 0, unitPrice: 0, amount: 0 }
      : null;
  };

  if (docLines.length === 0) {
    const lines = stored
      .map((l) => (isNoteLine(l) ? toNote(l) : toProduct(l)))
      .filter((l): l is PrintLine => l !== null);
    return { lines, fromDocumentLines: false };
  }

  const ordered = docLines
    .map((l, i) => ({ l, i, pos: Number(l.position) }))
    .sort((a, b) => (Number.isFinite(a.pos) && Number.isFinite(b.pos) ? a.pos - b.pos : 0) || a.i - b.i)
    .map((x) => x.l);

  // Match each product line to its stored row: by line id first, then by product for lines whose id is not stored
  const storedProducts = stored.filter((s) => !isNoteLine(s));
  const used = new Set<LineSource>();
  const matched = new Map<LineSource, LineSource>();
  const matchBy = (same: (l: LineSource, s: LineSource) => boolean) => {
    for (const l of ordered) {
      if (isNoteLine(l) || matched.has(l)) continue;
      const s = storedProducts.find((p) => !used.has(p) && same(l, p));
      if (s) {
        used.add(s);
        matched.set(l, s);
      }
    }
  };
  matchBy((l, s) => Boolean(l.id) && s.id === l.id);
  matchBy((l, s) => Boolean(l.productId) && s.productId === l.productId);

  const lines: PrintLine[] = [];
  for (const l of ordered) {
    const line = isNoteLine(l) ? toNote(l) : toProduct(l, matched.get(l));
    if (line) lines.push(line);
  }
  // A stored product row that no document line points to is still on the bill (its amount is in the total)
  for (const s of storedProducts) if (!used.has(s)) lines.push(toProduct(s));
  return { lines, fromDocumentLines: true };
}

/** Notes at the foot of the page: what staff typed, or the usual line (src/lib/footNotes.ts). */
const footerNotes = (d: Bill | Quotation, kind: "bill" | "quotation"): NoteText[] =>
  footNotesOf(d, kind).split("\n").map(pdfText).filter(Boolean).map((text) => ({ text }));

// ---------------------------------------------------------------------------
// Totals
// ---------------------------------------------------------------------------

/** A row under the items: label in the wide cell, signed amount in the Amount column. */
interface SummaryRow {
  label: string;
  amount: number;
  bold?: boolean;
  color?: RGB;
  fontSize?: number;
}

/** Total minus everything printed above it (item amounts and summary rows, as printed). */
function printedGap(total: number, lines: PrintLine[], rows: SummaryRow[]): number {
  const printed =
    lines.reduce((sum, l) => sum + (l.kind === "product" ? round2(l.amount) : 0), 0) +
    rows.reduce((sum, r) => sum + round2(r.amount), 0);
  return round2(round2(Number(total) || 0) - printed);
}

/** "Round off" row that makes the printed rows add up to the total (only when they do not already). */
function roundOffRow(total: number, lines: PrintLine[], rows: SummaryRow[]): SummaryRow | null {
  const diff = printedGap(total, lines, rows);
  if (Math.abs(diff) < 0.005) return null;
  // Rounding to the rupee never moves the total by a rupee or more; a bigger gap is shown for what it is
  const what = Math.abs(diff) < 1 ? "Round off" : "Adjustment";
  return { label: `${diff > 0 ? "Add" : "Less"} : ${what}`, amount: diff };
}

/**
 * Company details exactly as saved on the document. A blank field stays blank: nothing is filled in from another
 * company (a second company with no bank details must never print the first one's account).
 */
function companyDetails(comp: Partial<Company> | null | undefined) {
  const field = (v: unknown) => String(v ?? "").trim();
  const c = comp || {};
  const bankNameLine = [field(c.bankName), field(c.bankBranch)].filter(Boolean).join(", ");
  return {
    name: (field(c.name) || field(c.displayName)).toUpperCase(),
    address: field(c.address),
    phone: field(c.phone),
    gstin: field(c.gstin),
    signatoryTitle: field(c.authorizedSignatoryTitle) || "Authorised Signatory",
    /** Bank lines that have a value; empty when the company has no bank details */
    bankLines: [
      field(c.bankAccountNo) ? `A/c. No.    : ${field(c.bankAccountNo)}` : "",
      bankNameLine ? `Bank Name: ${bankNameLine}` : "",
      field(c.bankIfsc) ? `IFSC Code  : ${field(c.bankIfsc)}` : "",
    ].filter(Boolean),
  };
}

/**
 * Place of Supply as printed in the header: the place (hall / venue / town) plus its state when the state is not
 * already part of the text. The heading cuts it to one line so it never runs into the next row.
 */
function placeOfSupplyLine(d: { placeOfSupply?: string | null; deliveryLocation?: string | null; supplyState?: string | null }): string {
  const place = (d.placeOfSupply || d.deliveryLocation || "").trim();
  const state = (d.supplyState || "").trim();
  return !place ? state || "-" : state && !place.toLowerCase().includes(state.toLowerCase()) ? `${place}, ${state}` : place;
}

// ---------------------------------------------------------------------------
// Bill and quotation page, in the owner's format ("7 Kostal"): one bordered box on every page with the heading
// (GSTIN, title, company), number and dates, Billed to / Shipped to, the items table with column lines only,
// then Before GST, the tax and Grand Total beside the HSN / SAC table, the amount in words, and the
// Note / signatory box at the foot of every page.
// ---------------------------------------------------------------------------

/** Paper: margin (mm), letter size, and column widths (mm) of the items table; Description of Goods takes the rest. */
const PAPER = {
  a4: { margin: MARGIN, text: 8.5, col: { sno: 12, size: 18, qty: 16, days: 12, price: 20, amount: 27 } },
  a5: { margin: 8, text: 8, col: { sno: 8, size: 15, qty: 12, days: 9, price: 15, amount: 22 } },
} as const;
const LINE_COLOR: RGB = [40, 40, 40];

interface Party {
  label: string;
  name: string;
  /** Address and other lines, as typed (wrapped to the box when printed) */
  lines: string[];
}

/** One row of the HSN / SAC tax table. */
interface HsnRow {
  sac: string;
  rate: number;
  taxable: number;
  cgst: number;
  sgst: number;
  igst: number;
}

interface NoteText {
  text: string;
  bold?: boolean;
  bullet?: boolean;
}

interface PrintSpec {
  title: string;
  company: ReturnType<typeof companyDetails>;
  /** Company GSTIN at the top left ("" when not GST registered) */
  gstin: string;
  meta: { left: [string, string][]; right: [string, string][] };
  billedTo: Party;
  shippedTo: Party;
  /** Item lines, note lines and charge lines, in printed order */
  lines: PrintLine[];
  discount: number;
  isGst: boolean;
  /** CGST and SGST, or IGST */
  taxRows: SummaryRow[];
  /** Charges added later, GST on them, damage and missing, round off */
  laterRows: SummaryRow[];
  grandTotal: number;
  /** Bill: money received and the balance */
  paymentRows: SummaryRow[];
  hsn: HsnRow[];
  interState: boolean;
  /** A line under the amount in words (quotation: advance and deposit) */
  wordsExtra?: string;
  /** Under "Note :" in the foot box */
  notes: NoteText[];
}

/** "2026-11-26" -> "26-11-2026" (or with another separator). */
const printDate = (iso: unknown, sep = "-") => {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(iso ?? ""));
  return m ? `${m[3]}${sep}${m[2]}${sep}${m[1]}` : String(iso ?? "");
};
/** Counts as 7,680 (decimals only when there are some). */
const countText = (n: unknown) => (Number(n) || 0).toLocaleString("en-IN", { maximumFractionDigits: 2 });
/** Price as 2,000 for whole rupees, 19.50 with paise. */
const priceText = (n: unknown) => {
  const v = round2(Number(n) || 0);
  return Number.isInteger(v) ? v.toLocaleString("en-IN") : money(v);
};
const signedMoney = (n: number) => {
  const a = round2(n);
  return a < 0 ? `-${money(-a)}` : money(a);
};
const rateText = (r: number) => `${Number((Number(r) || 0).toFixed(2))}%`;
const sumAmounts = (lines: PrintLine[]) => round2(lines.reduce((s, l) => s + (l.kind === "product" ? round2(l.amount) : 0), 0));

/** One line of text, cut with "…" when it is wider than `maxWidth`. */
function fitLine(doc: jsPDF, text: string, maxWidth: number): string {
  const lines = doc.splitTextToSize(text, Math.max(20, maxWidth)) as string[];
  return lines.length > 1 ? `${lines[0].replace(/[,\s]+$/, "")}…` : text;
}

/** Transport, loading, labour and named charges, printed as numbered lines of the items table (quantity 1, 1 day). */
function chargeLines(d: {
  transportCharges?: number | null;
  loadingCharges?: number | null;
  laborCharges?: number | null;
  otherCharges?: number | null;
  extraCharges?: unknown;
}): PrintLine[] {
  const make = (text: string, amount: number): PrintLine => ({
    kind: "product",
    text: pdfText(text),
    productId: "",
    hall: "",
    note: "",
    sizeSpec: "",
    quantity: 1,
    days: 1,
    unitPrice: round2(amount),
    amount: round2(amount),
  });
  const out: PrintLine[] = [];
  if (Number(d.transportCharges) > 0) out.push(make("To and Fro Transport Charges", Number(d.transportCharges)));
  if (Number(d.loadingCharges) > 0) out.push(make("Loading and Unloading Charges", Number(d.loadingCharges)));
  if (Number(d.laborCharges) > 0) out.push(make("Labour / Setup Charges", Number(d.laborCharges)));
  // Charges named by staff (e.g. "Generator rent"); older documents show one "Other charges" line
  for (const c of otherChargeLines(d as Parameters<typeof otherChargeLines>[0])) out.push(make(c.label, c.amount));
  return out;
}

/**
 * HSN / SAC rows: the taxable value of each group (rent under the company's SAC code, charges without one), with
 * the printed tax shared out by value so the rows add up exactly to the CGST / SGST / IGST printed beside them.
 */
function hsnSummary(groups: { sac: string; taxable: number }[], rate: number, totals: { cgst: number; sgst: number; igst: number }): HsnRow[] {
  const merged = new Map<string, number>();
  for (const g of groups) {
    const t = round2(g.taxable);
    if (Math.abs(t) < 0.005) continue;
    merged.set(g.sac, round2((merged.get(g.sac) || 0) + t));
  }
  const entries = [...merged.entries()];
  const total = entries.reduce((s, [, t]) => s + t, 0);
  let usedC = 0;
  let usedS = 0;
  let usedI = 0;
  return entries.map(([sac, taxable], i) => {
    const last = i === entries.length - 1;
    const share = total > 0 ? taxable / total : 0;
    const cgst = last ? round2(totals.cgst - usedC) : round2(totals.cgst * share);
    const sgst = last ? round2(totals.sgst - usedS) : round2(totals.sgst * share);
    const igst = last ? round2(totals.igst - usedI) : round2(totals.igst * share);
    usedC += cgst;
    usedS += sgst;
    usedI += igst;
    return { sac, rate, taxable, cgst, sgst, igst };
  });
}

/** Rent and charges split for the HSN table; a discount comes off the rent first. */
function hsnGroups(itemLines: PrintLine[], charges: PrintLine[], discount: number, sacCode: string, extraRent = 0) {
  let rent = sumAmounts(itemLines) + extraRent;
  let other = sumAmounts(charges);
  const fromRent = Math.min(Math.max(0, rent), discount);
  rent -= fromRent;
  other -= discount - fromRent;
  return [
    { sac: sacCode, taxable: rent },
    { sac: "", taxable: other },
  ];
}

interface PageLayout {
  margin: number;
  col: Record<"sno" | "size" | "qty" | "days" | "price" | "amount", number>;
  /** Letter size of the page */
  text: number;
  small: boolean;
  meta: Record<"left" | "right", { label: string; value: string; lines: string[] | null }[]>;
  metaValue: number;
  width: number;
  height: number;
  content: number;
  mid: number;
  addressLines: string[];
  headBottom: number;
  metaBottom: number;
  partyBottom: number;
  billedName: string[];
  billedLines: string[];
  shippedName: string[];
  shippedLines: string[];
  footTop: number;
  /** Line between the notes and the signature; on half paper the notes get more room */
  footSplit: number;
  noteRows: { text: string; bold?: boolean; x: number }[];
}

/** Heights of the parts repeated on every page (they are the same on each page). */
function pageLayout(doc: jsPDF, s: PrintSpec, paper: Paper): PageLayout {
  const { margin: MARGIN, col, text } = PAPER[paper];
  const small = paper === "a5";
  const width = doc.internal.pageSize.getWidth();
  const height = doc.internal.pageSize.getHeight();
  const content = width - 2 * MARGIN;
  const mid = width / 2;
  doc.setFont("helvetica", "normal");
  doc.setFontSize(8.5);
  const addressLines = s.company.address ? (doc.splitTextToSize(s.company.address, content - 20) as string[]).slice(0, 2) : [];
  let y = MARGIN + 21.5 + Math.max(0, addressLines.length - 1) * 3.6;
  if (s.company.phone) y += 3.4;
  const headBottom = y + 2.6;
  // Half paper: a long place goes on to a second line instead of being cut
  const metaValue = small ? 23 : 25;
  const metaRows = (rows: [string, string][]) =>
    rows.map(([label, value]) => ({ label, lines: small ? (doc.splitTextToSize(`:  ${pdfText(value)}`, content / 2 - 2 - metaValue - 2) as string[]).slice(0, 3) : null, value }));
  if (small) doc.setFontSize(text);
  const meta = { left: metaRows(s.meta.left), right: metaRows(s.meta.right) };
  const metaCount = Math.max(...[meta.left, meta.right].map((rows) => rows.reduce((n, r) => n + (r.lines?.length || 1), 0)));
  const metaBottom = headBottom + 12.5 + Math.max(0, metaCount - 2) * 3.6;

  const half = content / 2 - 6;
  const wrap = (lines: string[]) =>
    lines.map((l) => pdfText(l)).filter(Boolean).flatMap((l) => doc.splitTextToSize(l, half) as string[]);
  const billedName = doc.splitTextToSize(pdfText(s.billedTo.name).toUpperCase(), half) as string[];
  const shippedName = doc.splitTextToSize(pdfText(s.shippedTo.name).toUpperCase(), half) as string[];
  // A very long address is cut so the heading never fills the page
  const billedLines = wrap(s.billedTo.lines).slice(0, small ? 5 : 7);
  const shippedLines = wrap(s.shippedTo.lines).slice(0, small ? 5 : 7);
  const rows = Math.max(billedName.length + billedLines.length, shippedName.length + shippedLines.length, 2);
  const partyBottom = metaBottom + 6.4 + rows * 3.6 + 1.2;

  // Foot box: notes, terms and bank details on the left
  doc.setFontSize(7.5);
  const footSplit = MARGIN + content * (small ? 0.6 : 0.5);
  const noteWidth = footSplit - MARGIN - 6;
  const noteRows: PageLayout["noteRows"] = [];
  for (const n of s.notes) {
    const prefix = n.bullet ? "• " : "";
    const indent = n.bullet ? doc.getTextWidth(prefix) : 0;
    const parts = doc.splitTextToSize(n.text, noteWidth - indent) as string[];
    parts.forEach((p, i) => noteRows.push({ text: i === 0 ? `${prefix}${p}` : p, bold: n.bold, x: i === 0 ? 0 : indent }));
  }
  const maxRows = 30;
  if (noteRows.length > maxRows) {
    noteRows.length = maxRows;
    noteRows[maxRows - 1] = { ...noteRows[maxRows - 1], text: `${noteRows[maxRows - 1].text} …` };
  }
  const footHeight = Math.max(small ? 24 : 30, 8 + noteRows.length * 3.2 + 3);
  const footTop = height - MARGIN - footHeight;
  return {
    margin: MARGIN,
    col,
    text,
    small,
    meta,
    metaValue,
    width,
    height,
    content,
    mid,
    addressLines,
    headBottom,
    metaBottom,
    partyBottom,
    billedName,
    billedLines,
    shippedName,
    shippedLines,
    footTop,
    footSplit,
    noteRows,
  };
}

/** Border, heading, number / dates, Billed to / Shipped to and the foot box of one page. */
function drawFrame(doc: jsPDF, s: PrintSpec, L: PageLayout) {
  const { margin: MARGIN, text } = L;
  const left = MARGIN;
  const right = L.width - MARGIN;
  const { mid } = L;
  doc.setDrawColor(...LINE_COLOR);
  doc.setLineWidth(0.3);
  doc.setTextColor(0, 0, 0);
  doc.rect(left, MARGIN, L.content, L.height - 2 * MARGIN);

  // Heading
  doc.setFont("helvetica", "normal");
  doc.setFontSize(8.5);
  if (s.gstin) doc.text(`GSTIN : ${s.gstin}`, left + 2, MARGIN + 4.5);
  doc.text("Original Copy", right - 2, MARGIN + 4.5, { align: "right" });
  doc.setFontSize(10);
  doc.text(s.title, mid, MARGIN + 9.5, { align: "center" });
  const titleWidth = doc.getTextWidth(s.title);
  doc.setLineWidth(0.2);
  doc.line(mid - titleWidth / 2 - 3, MARGIN + 10.4, mid + titleWidth / 2 + 3, MARGIN + 10.4);
  if (s.company.name) {
    let size = 17;
    doc.setFontSize(size);
    while (size > 11 && doc.getTextWidth(s.company.name) > L.content - 20) doc.setFontSize(--size);
    doc.text(s.company.name, mid, MARGIN + 16.5, { align: "center" });
  }
  doc.setFontSize(8.5);
  let y = MARGIN + 21.5;
  L.addressLines.forEach((line, i) => doc.text(line, mid, y + i * 3.6, { align: "center" }));
  y += Math.max(0, L.addressLines.length - 1) * 3.6;
  if (s.company.phone) {
    doc.setFontSize(7);
    doc.text(`Tel. : ${s.company.phone}`, mid, y + 3.4, { align: "center" });
  }
  doc.setLineWidth(0.3);
  doc.line(left, L.headBottom, right, L.headBottom);

  // Number, dates and place
  doc.setFontSize(text);
  const meta = (rows: PageLayout["meta"]["left"], x: number, end: number) => {
    let ty = L.headBottom + 4.8;
    for (const { label, value, lines } of rows) {
      doc.text(label, x, ty);
      if (lines) doc.text(lines, x + L.metaValue, ty, { lineHeightFactor: 3.6 / ((text * 25.4) / 72) });
      else doc.text(fitLine(doc, `:  ${pdfText(value)}`, end - (x + L.metaValue) - 2), x + L.metaValue, ty);
      ty += 4.6 + Math.max(0, (lines?.length || 1) - 1) * 3.6;
    }
  };
  meta(L.meta.left, left + 2, mid + 2);
  meta(L.meta.right, mid + 2, right);
  doc.line(mid, L.headBottom, mid, L.metaBottom);
  doc.line(left, L.metaBottom, right, L.metaBottom);

  // Billed to / Shipped to
  const party = (label: string, name: string[], lines: string[], x: number) => {
    let py = L.metaBottom + 4.3;
    doc.text(`${label}  :`, x, py);
    py += 3.9;
    for (const t of [...name, ...lines]) {
      doc.text(t, x, py);
      py += 3.6;
    }
  };
  party(s.billedTo.label, L.billedName, L.billedLines, left + 2);
  party(s.shippedTo.label, L.shippedName, L.shippedLines, mid + 2);
  doc.line(mid, L.metaBottom, mid, L.partyBottom);
  doc.line(left, L.partyBottom, right, L.partyBottom);

  // Foot box: Note on the left, "for company" and the signatory on the right
  const split = L.footSplit;
  doc.line(left, L.footTop, right, L.footTop);
  doc.line(split, L.footTop, split, L.height - MARGIN);
  doc.setFontSize(7);
  doc.text("Note :", left + 2, L.footTop + 4);
  doc.setFontSize(7.5);
  L.noteRows.forEach((r, i) => {
    doc.setFont("helvetica", r.bold ? "bold" : "normal");
    doc.text(r.text, left + 3 + r.x, L.footTop + 8 + i * 3.2);
  });
  doc.setFont("helvetica", "normal");
  doc.setFontSize(9);
  for (let size = 9; size > 6 && doc.getTextWidth(`for ${s.company.name}`) > right - split - 6; ) doc.setFontSize((size -= 0.5));
  if (s.company.name) doc.text(`for ${s.company.name}`, right - 4, L.footTop + 7, { align: "right" });
  doc.setFontSize(L.small ? 8 : 9);
  doc.text(s.company.signatoryTitle, right - 4, L.height - MARGIN - 4, { align: "right" });
}

const TABLE_HEAD = [["S.NO", "Description of Goods", "Size", "Qty /\nSqFt", "Days", "Price", "Amount (Rs.)"]];

type PrintRow = PrintLine | { kind: "place"; text: string };

/**
 * Items grouped under the place they are kept (Stage, Entrance, Side hall …), in the order each place first comes.
 * A note line stays with the item above it; notes before the first item stay at the top. Items with no place come
 * last under "Other items". With no places at all the lines print as they are.
 */
export function groupByPlace(lines: PrintLine[]): PrintRow[] {
  if (!lines.some((l) => l.kind === "product" && l.hall)) return lines;
  const top: PrintLine[] = [];
  const groups = new Map<string, { name: string; rows: PrintLine[] }>();
  let current: { name: string; rows: PrintLine[] } | null = null;
  for (const l of lines) {
    if (l.kind === "note") {
      (current ? current.rows : top).push(l);
      continue;
    }
    const key = l.hall ? textKey(l.hall) : "";
    let g = groups.get(key);
    if (!g) {
      g = { name: l.hall || "Other items", rows: [] };
      groups.set(key, g);
    }
    g.rows.push(l);
    current = g;
  }
  const out: PrintRow[] = [...top];
  const ordered = [...groups.entries()].sort(([a], [b]) => (a === "" ? 1 : 0) - (b === "" ? 1 : 0));
  for (const [, g] of ordered) out.push({ kind: "place", text: g.name }, ...g.rows);
  return out;
}

/** The items table (or only its head, on a page that holds just the totals). Returns where it ends. */
function drawItemsTable(doc: jsPDF, L: PageLayout, lines: PrintLine[], onPage: () => void): number {
  const { margin: MARGIN, col: COL, text } = L;
  const side = L.small ? 1.2 : 1.6;
  const body: RowInput[] = [];
  const small = new Map<number, string>();
  const placeRows = new Set<number>();
  const rows = groupByPlace(lines);
  const grouped = rows.some((r) => r.kind === "place");
  let serial = 1;
  for (const l of rows) {
    if (l.kind === "place") {
      // Place heading: bold and underlined (the line is drawn in didDrawCell)
      placeRows.add(body.length);
      body.push(["", { content: l.text, styles: { fontStyle: "bold", fontSize: text + 0.5 } }, "", "", "", "", ""]);
      continue;
    }
    if (l.kind === "note") {
      body.push(["", { content: l.text, styles: { fontStyle: "bold" } }, "", "", "", "", ""]);
      continue;
    }
    // Small lines under the item: where it is placed (only when not grouped under the place), and its note
    const extra = [!grouped && l.hall ? `Placed at: ${l.hall}` : "", l.note].filter(Boolean).join("\n");
    if (extra) small.set(body.length, extra);
    body.push([
      `${serial++}.`,
      extra ? `${l.text}\n${extra}` : l.text,
      l.sizeSpec,
      countText(l.quantity),
      countText(l.days || 1),
      priceText(l.unitPrice),
      money(l.amount),
    ]);
  }

  // A page with only the totals still shows the table head: one empty row keeps the column widths
  if (body.length === 0) body.push(["", "", "", "", "", "", ""]);
  const smallLines = new WeakMap<object, string[]>();
  autoTable(doc, {
    startY: L.partyBottom,
    margin: { left: MARGIN, right: MARGIN, top: L.partyBottom, bottom: L.height - L.footTop },
    tableWidth: L.content,
    head: L.small ? [["No.", ...TABLE_HEAD[0].slice(1)]] : TABLE_HEAD,
    body,
    theme: "plain",
    showHead: "everyPage",
    rowPageBreak: "avoid",
    styles: {
      font: "helvetica",
      fontStyle: "normal",
      fontSize: text,
      textColor: [20, 20, 20],
      cellPadding: { top: 0.4, bottom: 0.4, left: side, right: side },
      valign: "top",
    },
    headStyles: {
      halign: "center",
      valign: "middle",
      textColor: [0, 0, 0],
      lineWidth: 0.25,
      lineColor: LINE_COLOR,
      cellPadding: L.small ? 1 : 1.5,
    },
    columnStyles: {
      0: { cellWidth: COL.sno, halign: "right" },
      1: { cellWidth: L.content - (COL.sno + COL.size + COL.qty + COL.days + COL.price + COL.amount), halign: "left" },
      2: { cellWidth: COL.size, halign: "left" },
      3: { cellWidth: COL.qty, halign: "center" },
      4: { cellWidth: COL.days, halign: "center" },
      5: { cellWidth: COL.price, halign: "right" },
      6: { cellWidth: COL.amount, halign: "right" },
    },
    // A little room between the table head and the first item, as in the owner's format, and above each place heading
    didParseCell: (data: CellHookData) => {
      if (data.section !== "body") return;
      if (data.row.index === 0) data.cell.styles.cellPadding = { top: 1.6, bottom: 0.4, left: side, right: side };
      else if (placeRows.has(data.row.index)) data.cell.styles.cellPadding = { top: 1.8, bottom: 0.6, left: side, right: side };
    },
    // The small lines under an item: their space is kept by the cell text, then they are drawn small and grey
    willDrawCell: (data: CellHookData) => {
      if (data.section !== "body" || data.column.index !== 1) return;
      const label = small.get(data.row.index);
      if (!label) return;
      const width = data.cell.width - data.cell.padding("horizontal") + 1 / doc.internal.scaleFactor;
      const count = (doc.splitTextToSize(label, width) as string[]).length;
      const text = data.cell.text;
      if (text.length <= count) return;
      smallLines.set(data.cell, text.slice(text.length - count));
      data.cell.text = text.slice(0, text.length - count);
    },
    didDrawCell: (data: CellHookData) => {
      if (data.section !== "body") return;
      if (data.column.index === 1 && placeRows.has(data.row.index) && data.cell.text.length > 0) {
        // Underline the place heading
        const k = doc.internal.scaleFactor;
        doc.setFont("helvetica", "bold");
        doc.setFontSize(data.cell.styles.fontSize);
        const w = Math.min(doc.getTextWidth(data.cell.text[0]), data.cell.width - data.cell.padding("horizontal"));
        const uy = data.cell.y + data.cell.padding("top") + (data.cell.styles.fontSize / k) * 1.02;
        doc.setDrawColor(20, 20, 20);
        doc.setLineWidth(0.2);
        doc.line(data.cell.x + data.cell.padding("left"), uy, data.cell.x + data.cell.padding("left") + w, uy);
        doc.setFont("helvetica", "normal");
      }
      const lines2 = smallLines.get(data.cell);
      if (lines2) {
        const k = doc.internal.scaleFactor;
        const lineFactor = doc.getLineHeightFactor();
        const smallSize = 7;
        let ty =
          data.cell.y +
          data.cell.padding("top") +
          data.cell.text.length * (data.cell.styles.fontSize / k) * lineFactor +
          (smallSize / k) * 0.85 +
          0.2;
        doc.setFont("helvetica", "normal");
        doc.setFontSize(smallSize);
        doc.setTextColor(70, 70, 70);
        for (const line of lines2) {
          doc.text(line, data.cell.x + data.cell.padding("left") + 1.5, ty);
          ty += (smallSize / k) * lineFactor;
        }
        doc.setTextColor(20, 20, 20);
        doc.setFontSize(data.cell.styles.fontSize);
      }
      // Column lines only (no line under each row)
      if (data.column.index > 0) {
        doc.setDrawColor(...LINE_COLOR);
        doc.setLineWidth(0.25);
        doc.line(data.cell.x, data.cell.y, data.cell.x, data.cell.y + data.cell.height);
      }
    },
    didDrawPage: (data) => {
      onPage();
      // Close the table where it stops on this page
      const y = data.cursor?.y;
      if (y) {
        doc.setDrawColor(...LINE_COLOR);
        doc.setLineWidth(0.25);
        doc.line(MARGIN, y, L.width - MARGIN, y);
      }
    },
  });
  return lastTableY(doc, L.partyBottom + 10);
}

/** Before GST, the tax and Grand Total beside the HSN / SAC table, then the amount in words. */
function drawTotals(doc: jsPDF, s: PrintSpec, L: PageLayout, startY: number, newPage: () => number) {
  const { margin: MARGIN, text } = L;
  const left = MARGIN;
  const right = L.width - MARGIN;
  const amountX = right - L.col.amount; // left edge of the Amount column
  const labelX = amountX - 3;

  const linesTotal = sumAmounts(s.lines);
  const beforeTax = round2(linesTotal - s.discount);
  const band: [string, number][] = [];
  if (s.discount > 0) band.push(["Total", linesTotal], ["Less : Discount", -s.discount]);
  band.push([s.isGst ? "Before GST" : s.discount > 0 ? "After discount" : "Total", beforeTax]);
  const bandHeight = band.length * 5.4 + 2;

  const rightRows = [...s.taxRows, ...s.laterRows];
  const rightHeight = 3 + rightRows.length * 4.1 + 7.2 + s.paymentRows.length * 4.3 + 1;

  // HSN / SAC table beside the tax (or under it when a label is too wide to sit beside it)
  const showHsn = s.isGst && s.hsn.length > 0;
  const hsnCols: [string, number][] = s.interState
    ? [["HSN/SAC", 14], ["Tax Rate", 13], ["Taxable Amt.", 24], ["IGST Amt.", 22], ["Total Tax", 22]]
    : [["HSN/SAC", 14], ["Tax Rate", 13], ["Taxable Amt.", 22], ["CGST Amt.", 18], ["SGST Amt.", 18], ["Total Tax", 19]];
  const hsnWidth = hsnCols.reduce((w, [, cw]) => w + cw, 0);
  const hsnHeight = showHsn ? 5 + s.hsn.length * 3.5 + (s.hsn.length > 1 ? 4 : 0) + 2 : 0;
  doc.setFont("helvetica", "normal");
  doc.setFontSize(text);
  const labelRoom = labelX - (left + 2 + hsnWidth + 3);
  const hsnBeside =
    !showHsn ||
    [...rightRows, ...s.paymentRows].every((r) => doc.getTextWidth(r.label) <= labelRoom) &&
      doc.getTextWidth("Grand Total") <= labelRoom;
  const blockHeight = hsnBeside ? Math.max(rightHeight, hsnHeight + 3) : rightHeight + hsnHeight + 2;

  const wordsLines = doc.splitTextToSize(amountWords(s.grandTotal), L.content - 6) as string[];
  const wordsHeight = 3 + wordsLines.length * 4 + (s.wordsExtra ? 4 : 0) + 1.5;

  let y = startY;
  if (y + bandHeight + blockHeight + wordsHeight > L.footTop) y = newPage();

  doc.setDrawColor(...LINE_COLOR);
  doc.setLineWidth(0.25);
  doc.setTextColor(0, 0, 0);
  doc.line(left, y, right, y);

  // Before GST (with the discount when there is one)
  doc.setFont("helvetica", "normal");
  doc.setFontSize(text);
  band.forEach(([label, amount], i) => {
    const ty = y + 4.4 + i * 5.4;
    doc.text(label, labelX, ty, { align: "right" });
    doc.text(signedMoney(amount), right - 2, ty, { align: "right" });
  });
  const bandBottom = y + bandHeight;
  doc.line(left, bandBottom, right, bandBottom);

  // Tax, later charges, round off, Grand Total, payments
  let ry = bandBottom + 4.6;
  for (const r of rightRows) {
    doc.setFont("helvetica", r.bold ? "bold" : "normal");
    if (r.color) doc.setTextColor(...r.color);
    doc.text(r.label, labelX, ry, { align: "right" });
    doc.text(signedMoney(r.amount), right - 2, ry, { align: "right" });
    doc.setTextColor(0, 0, 0);
    ry += 4.1;
  }
  doc.setFont("helvetica", "normal");
  ry += 1.4;
  doc.setFontSize(10);
  doc.text("Grand Total", labelX, ry, { align: "right" });
  doc.text(money(s.grandTotal), right - 2, ry, { align: "right" });
  ry += 5.0;
  doc.setFontSize(text);
  for (const r of s.paymentRows) {
    doc.setFont("helvetica", r.bold ? "bold" : "normal");
    if (r.color) doc.setTextColor(...r.color);
    doc.text(r.label, labelX, ry, { align: "right" });
    doc.text(signedMoney(r.amount), right - 2, ry, { align: "right" });
    doc.setTextColor(0, 0, 0);
    ry += 4.3;
  }
  doc.setFont("helvetica", "normal");

  // HSN / SAC table
  if (showHsn) {
    const x0 = left + 2;
    let hy = hsnBeside ? bandBottom + Math.max(3, rightHeight - hsnHeight) + 2 : ry + 1;
    const colX: number[] = [];
    hsnCols.reduce((x, [, w]) => (colX.push(x), x + w), x0);
    const cell = (text: string, i: number, ty: number) => {
      const [, w] = hsnCols[i];
      if (i < 2) doc.text(text, colX[i] + 0.5, ty);
      else doc.text(text, colX[i] + w - 0.5, ty, { align: "right" });
    };
    doc.setFontSize(6.3);
    hsnCols.forEach(([label], i) => {
      cell(label, i, hy);
      const [, w] = hsnCols[i];
      doc.setLineWidth(0.15);
      doc.line(colX[i] + 0.3, hy + 0.8, colX[i] + w - 0.3, hy + 0.8);
    });
    doc.setFontSize(7);
    hy += 4.2;
    const values = (r: { taxable: number; cgst: number; sgst: number; igst: number }) =>
      s.interState
        ? [money(r.taxable), money(r.igst), money(r.igst)]
        : [money(r.taxable), money(r.cgst), money(r.sgst), money(round2(r.cgst + r.sgst))];
    for (const r of s.hsn) {
      [pdfText(r.sac), rateText(r.rate), ...values(r)].forEach((t, i) => cell(t, i, hy));
      hy += 3.5;
    }
    if (s.hsn.length > 1) {
      const sum = s.hsn.reduce(
        (a, r) => ({ taxable: a.taxable + r.taxable, cgst: a.cgst + r.cgst, sgst: a.sgst + r.sgst, igst: a.igst + r.igst }),
        { taxable: 0, cgst: 0, sgst: 0, igst: 0 }
      );
      doc.setLineWidth(0.15);
      doc.line(x0, hy - 2.6, x0 + hsnWidth, hy - 2.6);
      ["Total", "", ...values({ taxable: round2(sum.taxable), cgst: round2(sum.cgst), sgst: round2(sum.sgst), igst: round2(sum.igst) })].forEach(
        (t, i) => cell(t, i, hy + 0.4)
      );
    }
    doc.setLineWidth(0.25);
  }

  const blockBottom = bandBottom + blockHeight;
  doc.line(amountX, y, amountX, blockBottom);
  doc.line(left, blockBottom, right, blockBottom);

  // Amount in words
  doc.setFontSize(text);
  doc.text(wordsLines, left + 2, blockBottom + 4.5);
  if (s.wordsExtra) doc.text(s.wordsExtra, left + 2, blockBottom + 4.5 + wordsLines.length * 4);
}

/** Draws a bill or quotation in the owner's format, on A4 or on half paper (A5). */
function drawDocument(s: PrintSpec, paper: Paper): jsPDF {
  const doc = new jsPDF({ orientation: "portrait", unit: "mm", format: paper });
  const L = pageLayout(doc, s, paper);
  const framed = new Set<number>();
  const frame = () => {
    const page = doc.getCurrentPageInfo().pageNumber;
    if (framed.has(page)) return;
    framed.add(page);
    drawFrame(doc, s, L);
  };
  const finalY = drawItemsTable(doc, L, s.lines, frame);
  drawTotals(doc, s, L, finalY, () => {
    // Totals on a page of their own: heading, Billed to / Shipped to and the table head again, as on every page
    doc.addPage();
    frame();
    return drawItemsTable(doc, L, [], frame);
  });

  const pages = doc.getNumberOfPages();
  if (pages > 1) {
    for (let p = 1; p <= pages; p++) {
      doc.setPage(p);
      doc.setFont("helvetica", "normal");
      doc.setFontSize(7.5);
      doc.setTextColor(90, 90, 90);
      doc.text(`Page ${p} of ${pages}`, L.width / 2, L.height - L.margin + 4, { align: "center" });
      doc.setTextColor(0, 0, 0);
    }
    doc.setPage(pages);
  }
  return doc;
}

/** The customer's address lines, phone and GST no. for "Billed to" (the phone is not compulsory: no line without one). */
function billedToLines(address: unknown, phone: unknown, gstin: unknown): string[] {
  const lines = String(address ?? "")
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean);
  const p = String(phone ?? "").trim();
  if (p) lines.push(`Contact : ${p}`);
  const g = String(gstin ?? "").trim();
  if (g) lines.push(`GSTIN : ${g}`);
  return lines;
}

/** Shipped to lines: the address, the hall when it is not the place of supply, and the function name. */
function shippedToLines(address: string, d: { deliveryLocation?: string | null; placeOfSupply?: string | null; eventName?: string | null }): string[] {
  const lines = address
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean);
  if (d.deliveryLocation && d.deliveryLocation !== d.placeOfSupply) lines.unshift(`Dept / Loc : ${d.deliveryLocation}`);
  if (d.eventName) lines.push(`Function : ${d.eventName}`);
  return lines;
}

/** CGST and SGST, or IGST, rows as printed beside Grand Total. */
function taxRowsOf(d: { cgstAmount?: number; cgstRate?: number; sgstAmount?: number; sgstRate?: number; igstAmount?: number; igstRate?: number }): SummaryRow[] {
  const rows: SummaryRow[] = [];
  if (Number(d.cgstAmount) > 0) {
    rows.push({ label: `CGST @ ${rateText(Number(d.cgstRate))}`, amount: Number(d.cgstAmount) });
    rows.push({ label: `SGST @ ${rateText(Number(d.sgstRate))}`, amount: Number(d.sgstAmount) });
  }
  if (Number(d.igstAmount) > 0) rows.push({ label: `IGST @ ${rateText(Number(d.igstRate))}`, amount: Number(d.igstAmount) });
  return rows;
}

/**
 * Bill / tax invoice PDF in the owner's format.
 */
export function generateBillPDF(bill: Bill, paper: Paper = "a4"): jsPDF {
  const company = companyDetails(bill.companySnapshot);
  const isGst = isGstRegistered(bill.taxType);
  const { lines: itemLines } = printLines(bill);
  const charges = chargeLines(bill);
  const lines = [...itemLines, ...charges];
  const discount = round2(Number(bill.discountAmount) || 0);
  const discountRows: SummaryRow[] = discount > 0 ? [{ label: "Less : Discount", amount: -discount }] : [];
  const taxRows = isGst ? taxRowsOf(bill) : [];

  // Charges added after the bill was made. Extra rent and late fee carry GST at the bill's rate; damage and missing
  // charges are added without GST.
  const extraRent = round2(Number(bill.additionalRentalCharges) || 0);
  const lateFee = round2(Number(bill.lateFeeCharges) || 0);
  const later: SummaryRow[] = [];
  if (extraRent > 0) {
    const days = Number(bill.additionalRentalDays) || 0;
    later.push({ label: `Extra days rent${days > 0 ? ` (${days} day${days === 1 ? "" : "s"})` : ""}`, amount: extraRent });
  }
  if (lateFee > 0) later.push({ label: "Late return fee", amount: lateFee });
  const gstRate = billTaxRatePercent(bill);
  const extrasGst = additionsGst(extraRent, lateFee, gstRate);
  const red: RGB = [180, 20, 20];
  const damageRows: SummaryRow[] = [];
  const damage = round2(Number(bill.approvedDamageCharges) || 0);
  const missing = round2(Number(bill.approvedMissingCharges) || 0);
  if (damage > 0) {
    const n = Number(bill.totalDamaged) || 0;
    damageRows.push({ label: `Damage charges${n > 0 ? ` (${n} damaged)` : ""}`, amount: damage, color: red });
  }
  if (missing > 0) {
    const n = Number(bill.totalMissing) || 0;
    damageRows.push({ label: `Missing items${n > 0 ? ` (${n} missing)` : ""}`, amount: missing, color: red });
  }
  // A bill whose extra rent / late fee was saved before GST applied to them has a total without that GST: it is then
  // left off, so the printed rows still add up to the saved total.
  const gapWithoutGst = printedGap(bill.grandTotal, lines, [...discountRows, ...taxRows, ...later, ...damageRows]);
  const savedWithoutGst = Math.abs(gapWithoutGst) < 1 && Math.abs(gapWithoutGst - extrasGst) >= 1;
  const extrasTaxed = extrasGst > 0 && !savedWithoutGst;
  const laterRows: SummaryRow[] = [
    ...later,
    ...(extrasTaxed ? [{ label: `GST on extra rent @ ${rateText(gstRate)}`, amount: extrasGst }] : []),
    ...damageRows,
  ];
  const roundOff = roundOffRow(bill.grandTotal, lines, [...discountRows, ...taxRows, ...laterRows]);
  if (roundOff) laterRows.push({ label: roundOff.label.replace(/^(Add|Less) : /, ""), amount: roundOff.amount });

  const paymentRows: SummaryRow[] = [];
  const advance = Number(bill.advancePaid) || 0;
  const paid = Number(bill.amountPaid) || 0;
  const fromDeposit = Number(bill.depositAdjustment) || 0;
  if (advance > 0) paymentRows.push({ label: "Less : Advance received", amount: -advance });
  if (paid > 0) paymentRows.push({ label: "Less : Payments received", amount: -paid });
  if (fromDeposit > 0) paymentRows.push({ label: "Less : From security deposit", amount: -fromDeposit });
  if (paymentRows.length > 0) {
    paymentRows.push({ label: "Balance to pay", amount: Number(bill.balanceDue ?? bill.grandTotal), bold: true, color: red });
    if ((Number(bill.customerCredit) || 0) > 0) paymentRows.push({ label: "Paid extra", amount: Number(bill.customerCredit), bold: true });
  }

  const interState = Number(bill.igstAmount) > 0 || Number(bill.igstRate) > 0;
  const extraGstPart = extrasTaxed ? extrasGst : 0;
  const hsn =
    isGst && taxRows.length > 0
      ? hsnSummary(
          hsnGroups(itemLines, charges, discount, String(bill.companySnapshot?.sacCode || "").trim(), extrasTaxed ? extraRent + lateFee : 0),
          interState ? Number(bill.igstRate) || gstRate : Number(bill.cgstRate) + Number(bill.sgstRate) || gstRate,
          {
            cgst: round2(Number(bill.cgstAmount || 0) + (interState ? 0 : extraGstPart / 2)),
            sgst: round2(Number(bill.sgstAmount || 0) + (interState ? 0 : extraGstPart - round2(extraGstPart / 2))),
            igst: round2(Number(bill.igstAmount || 0) + (interState ? extraGstPart : 0)),
          }
        )
      : [];

  // Shipped to: its own name and address when typed on the bill, otherwise the Billed to customer.
  // A section saved without its own address holds the placeholder "Tamil Nadu": that is not an address.
  const branchAddress = String(bill.branches?.[0]?.deliveryAddress || "").trim();
  const shipAddress =
    pdfText(String(bill.shipToAddress || "").trim()) ||
    (textKey(branchAddress) === "tamil nadu" ? "" : branchAddress) ||
    bill.customerAddress ||
    bill.placeOfSupply ||
    "";

  const notes = footerNotes(bill, "bill");
  if (company.bankLines.length > 0) {
    notes.push({ text: "Bank Details:", bold: true }, ...company.bankLines.map((text) => ({ text })));
  }

  return drawDocument({
    title: isGst ? "Tax Invoice" : "Bill",
    company,
    gstin: isGst ? company.gstin : "",
    meta: {
      left: [
        ["Bill No.", bill.billNumber],
        ["Dated", printDate(bill.billDate)],
      ],
      right: [
        ["Date of Supply", printDate(bill.supplyDate || bill.rentalStartDate, ".")],
        ["Place of Supply", placeOfSupplyLine(bill)],
      ],
    },
    billedTo: { label: "Billed to", name: bill.customerName || "Customer", lines: billedToLines(bill.customerAddress, bill.customerPhone, bill.customerGstin) },
    shippedTo: { label: "Shipped to", name: bill.shipToName || bill.customerName || "Customer", lines: shippedToLines(shipAddress, bill) },
    lines,
    discount,
    isGst,
    taxRows,
    laterRows,
    grandTotal: Number(bill.grandTotal) || 0,
    paymentRows,
    hsn,
    interState,
    notes,
  }, isGst ? "a4" : paper);
}

/**
 * Quotation PDF in the same format as the bill.
 */
export function generateQuotationPDF(quote: Quotation, paper: Paper = "a4"): jsPDF {
  const company = companyDetails(quote.companySnapshot);
  const isGst = isGstRegistered(quote.taxType);
  const { lines: itemLines } = printLines(quote);
  const charges = chargeLines(quote);
  const lines = [...itemLines, ...charges];
  const discount = round2(Number(quote.discountAmount) || 0);
  const discountRows: SummaryRow[] = discount > 0 ? [{ label: "Less : Discount", amount: -discount }] : [];
  const taxRows = isGst ? taxRowsOf(quote) : [];
  const laterRows: SummaryRow[] = [];
  if (Number(quote.grandTotal) > 0) {
    const roundOff = roundOffRow(quote.grandTotal, lines, [...discountRows, ...taxRows]);
    if (roundOff) laterRows.push({ label: roundOff.label.replace(/^(Add|Less) : /, ""), amount: roundOff.amount });
  }
  const interState = Number(quote.igstAmount) > 0 || Number(quote.igstRate) > 0;
  const rate = interState ? Number(quote.igstRate) : Number(quote.cgstRate) + Number(quote.sgstRate);
  const hsn =
    isGst && taxRows.length > 0
      ? hsnSummary(hsnGroups(itemLines, charges, discount, String(quote.companySnapshot?.sacCode || "").trim()), rate, {
          cgst: Number(quote.cgstAmount) || 0,
          sgst: Number(quote.sgstAmount) || 0,
          igst: Number(quote.igstAmount) || 0,
        })
      : [];

  const advance = Number(quote.advanceRequired) || 0;
  const deposit = Number(quote.securityDepositRequired) || 0;
  const wordsExtra = [advance > 0 ? `Advance required: ${rupees(advance)}` : "", deposit > 0 ? `Security deposit: ${rupees(deposit)}` : ""]
    .filter(Boolean)
    .join("      ");

  const notes = footerNotes(quote, "quotation");

  // Only the Date: the days are in the items table. Older quotations with their own To date keep their range
  const summary = quoteDateSummary(quote);
  const dates = summary.text.replace(/ \(\d+ days?\)$/, "").replace(/(\d{4})-(\d{2})-(\d{2})/g, "$3.$2.$1");
  const revSuffix = quote.revisionNumber && quote.revisionNumber > 1 ? ` (Rev ${quote.revisionNumber})` : "";
  const shipAddress = pdfText(String(quote.shipToAddress || "").trim()) || String(quote.customerAddress || quote.placeOfSupply || "").trim();
  return drawDocument({
    title: "Quotation",
    company,
    gstin: isGst ? company.gstin : "",
    meta: {
      left: [
        ["Quotation No.", `${quote.quotationNumber}${revSuffix}`],
        ["Dated", printDate(quote.quotationDate)],
      ],
      right: [
        [summary.label === "Rental Period" ? "Rental Period" : "Date of Supply", dates],
        ["Place of Supply", placeOfSupplyLine(quote)],
      ],
    },
    billedTo: { label: "Billed to", name: quote.customerName || "Customer", lines: billedToLines(quote.customerAddress, quote.customerPhone, quote.customerGstin) },
    shippedTo: { label: "Shipped to", name: quote.shipToName || quote.customerName || "Customer", lines: shippedToLines(shipAddress, quote) },
    lines,
    discount,
    isGst,
    taxRows,
    laterRows,
    grandTotal: Number(quote.grandTotal) || 0,
    paymentRows: [],
    hsn,
    interState,
    wordsExtra,
    notes,
  }, isGst ? "a4" : paper);
}

/** Extra details for the delivery challan that live on the bill, not on the delivery challan record. */
export interface GatePassPrintInfo {
  billNumber?: string | null;
  customerPhone?: string | null;
  place?: string | null;
  eventName?: string | null;
  deliveryDate?: string | null;
  deliveryTime?: string | null;
  returnBy?: string | null;
  /** productId -> where the item is placed (hall / room / spot) */
  hallByProduct?: Record<string, string>;
  /** productId -> note for the item */
  noteByProduct?: Record<string, string>;
}

/** Delivery challan details taken from the bill it belongs to. */
export function gatePassInfoFromBill(bill: Bill | null | undefined): GatePassPrintInfo {
  if (!bill) return {};
  // The hall / room of each item is kept on the bill's lines (the stored item rows have none)
  const hallByProduct: Record<string, string> = {};
  const noteByProduct: Record<string, string> = {};
  const addTo = (map: Record<string, string>, key: string, value: string) => {
    const prev = map[key];
    map[key] = prev && !prev.split(", ").includes(value) ? `${prev}, ${value}` : prev || value;
  };
  for (const line of printLines(bill).lines) {
    if (line.kind !== "product" || !line.productId) continue;
    if (line.hall) addTo(hallByProduct, line.productId, line.hall);
    if (line.note) addTo(noteByProduct, line.productId, line.note);
  }
  return {
    billNumber: bill.billNumber,
    customerPhone: bill.customerPhone,
    place: bill.placeOfSupply || bill.deliveryLocation || null,
    eventName: bill.eventName,
    deliveryDate: bill.deliveryDate,
    deliveryTime: bill.deliveryTime,
    returnBy: bill.expectedReturnDate || bill.rentalEndDate,
    hallByProduct,
    noteByProduct,
  };
}

const ddmmyyyy = (iso?: string | null) => {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(iso || ""));
  return m ? `${m[3]}-${m[2]}-${m[1]}` : String(iso || "");
};

const time12 = (t?: string | null) => {
  const m = /^(\d{1,2}):(\d{2})/.exec(String(t || ""));
  if (!m) return "";
  const h = Number(m[1]);
  return `${((h + 11) % 12) + 1}:${m[2]} ${h < 12 ? "am" : "pm"}`;
};

const indiaDateTime = (iso?: string | null) => {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return String(iso);
  return d
    .toLocaleString("en-IN", {
      timeZone: "Asia/Kolkata",
      day: "2-digit",
      month: "2-digit",
      year: "numeric",
      hour: "numeric",
      minute: "2-digit",
      hour12: true,
    })
    .replace(/\//g, "-");
};

/** Draws one delivery challan starting on the current page. Staff copy: items and quantities only, never rates or amounts. */
function drawGatePass(doc: jsPDF, gp: GatePass, info: GatePassPrintInfo) {
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const margin = 12;
  const contentWidth = pageWidth - 2 * margin;
  const comp = gp.companySnapshot || {};

  doc.setDrawColor(60, 60, 60);
  doc.setLineWidth(0.3);
  doc.rect(margin, margin, contentWidth, pageHeight - 2 * margin);

  // Title and company
  doc.setFont("helvetica", "bold");
  doc.setFontSize(18);
  doc.text("DELIVERY CHALLAN", pageWidth / 2, margin + 10, { align: "center" });
  doc.setFontSize(13);
  const companyName = String(comp.name || comp.displayName || "").trim().toUpperCase();
  if (companyName) doc.text(companyName, pageWidth / 2, margin + 18, { align: "center" });
  doc.setFont("helvetica", "normal");
  doc.setFontSize(9);
  const contact = [comp.address, comp.phone ? `Ph: ${comp.phone}` : ""].filter(Boolean).join("  |  ");
  if (contact) doc.text(doc.splitTextToSize(contact, contentWidth - 10)[0], pageWidth / 2, margin + 23, { align: "center" });

  let y = margin + 27;
  doc.line(margin, y, pageWidth - margin, y);

  // Details: label / value pairs in two columns
  const leftX = margin + 4;
  const midX = pageWidth / 2 + 3;
  const labelW = 30;
  const colW = pageWidth / 2 - margin - labelW - 8;
  const field = (x: number, rowY: number, label: string, value: string, bold = false) => {
    doc.setFont("helvetica", "normal");
    doc.setFontSize(10);
    doc.setTextColor(90, 90, 90);
    doc.text(label, x, rowY);
    doc.setTextColor(0, 0, 0);
    doc.setFont("helvetica", bold ? "bold" : "normal");
    doc.setFontSize(bold ? 11 : 10);
    const lines = doc.splitTextToSize(value || "-", colW) as string[];
    doc.text(lines.slice(0, 2), x + labelW, rowY);
    return lines.length > 1 ? 5 : 0;
  };

  const deliveryWhen = [ddmmyyyy(info.deliveryDate), time12(info.deliveryTime)].filter(Boolean).join(", ");
  const place = info.place || gp.destinationAddress || gp.destinationBranch || "";
  const rows: [string, string, boolean, string, string, boolean][] = [
    ["Challan no.", gp.gatePassNumber, true, "Sent on", indiaDateTime(gp.dispatchDate), false],
    ["Bill no.", info.billNumber || "-", true, "Delivery", deliveryWhen || "-", false],
    ["Customer", gp.customerName, true, "Place", place || "-", true],
    ["Phone", info.customerPhone || "-", false, "Return by", ddmmyyyy(info.returnBy || gp.expectedReturnDate) || "-", false],
  ];
  y += 7;
  for (const [l1, v1, b1, l2, v2, b2] of rows) {
    const extra = Math.max(field(leftX, y, l1, v1, b1), field(midX, y, l2, v2, b2));
    y += 7 + extra;
  }
  if (info.eventName) {
    field(leftX, y, "Function", info.eventName);
    y += 7;
  }

  // Vehicle and driver: printed when known, otherwise a line to write on
  y += 1;
  doc.line(margin, y - 4, pageWidth - margin, y - 4);
  y += 3;
  const writeOn = (x: number, label: string, value: string | null | undefined, width: number) => {
    doc.setFont("helvetica", "normal");
    doc.setFontSize(10);
    doc.setTextColor(90, 90, 90);
    doc.text(label, x, y);
    doc.setTextColor(0, 0, 0);
    const lx = x + doc.getTextWidth(label) + 2;
    if (value) doc.text(value, lx, y);
    else doc.line(lx, y + 0.8, x + width, y + 0.8);
  };
  const third = contentWidth / 3;
  writeOn(leftX, "Vehicle no.", gp.vehicleNumber, third - 8);
  writeOn(margin + third + 2, "Driver", gp.driverName, third - 6);
  writeOn(margin + 2 * third + 2, "Driver phone", gp.driverPhone, third - 8);
  y += 5;

  // Items
  const items = (gp.items || []).filter((it) => Number(it.quantityDispatched || 0) > 0);
  const halls = info.hallByProduct || {};
  const itemNotes = info.noteByProduct || {};
  const showHall = items.some((it) => halls[it.productId]);

  const head = ["No.", "Item", "Size", ...(showHall ? ["Placed at"] : []), "Qty", "Loaded", "Received"];
  const body = items.map((it, idx) => [
    String(idx + 1),
    itemNotes[it.productId] ? `${it.itemName || ""}\nNote: ${itemNotes[it.productId]}` : it.itemName || "",
    it.sizeSpec || "",
    ...(showHall ? [halls[it.productId] || ""] : []),
    String(Number(it.quantityDispatched || 0)),
    "",
    "",
  ]);
  const qtyCol = showHall ? 4 : 3;

  autoTable(doc, {
    startY: y,
    margin: { left: margin + 2, right: margin + 2, bottom: 40 },
    head: [head],
    body,
    theme: "grid",
    styles: { fontSize: 11, cellPadding: 2.6, textColor: [0, 0, 0], lineColor: [120, 120, 120], lineWidth: 0.2, valign: "middle" },
    headStyles: { fillColor: [235, 235, 235], textColor: [0, 0, 0], fontStyle: "bold", fontSize: 10 },
    columnStyles: {
      0: { cellWidth: 11, halign: "center" },
      [qtyCol]: { cellWidth: 18, halign: "right", fontStyle: "bold", fontSize: 12 },
      [qtyCol + 1]: { cellWidth: 20 },
      [qtyCol + 2]: { cellWidth: 22 },
    },
  });

  let endY = ((doc as unknown as { lastAutoTable?: { finalY?: number } }).lastAutoTable?.finalY || y + 20) + 6;

  if (gp.notes) {
    doc.setFont("helvetica", "normal");
    doc.setFontSize(10);
    const noteLines = doc.splitTextToSize(`Note: ${gp.notes}`, contentWidth - 8) as string[];
    doc.text(noteLines, leftX, endY);
    endY += noteLines.length * 5 + 2;
  }

  // Signatures at the bottom of the last page
  const signY = Math.max(endY + 18, pageHeight - margin - 16);
  if (signY > pageHeight - margin - 6) {
    doc.addPage();
    doc.rect(margin, margin, contentWidth, pageHeight - 2 * margin);
  }
  const sy = signY > pageHeight - margin - 6 ? margin + 30 : signY;
  doc.setFont("helvetica", "normal");
  doc.setFontSize(10);
  const signs = ["Loaded by", "Driver", "Customer received"];
  signs.forEach((label, i) => {
    const x = margin + 6 + i * third;
    doc.line(x, sy, x + third - 14, sy);
    doc.text(label, x, sy + 5);
    doc.setFontSize(8.5);
    doc.setTextColor(110, 110, 110);
    doc.text("Name and sign", x, sy + 9);
    doc.setTextColor(0, 0, 0);
    doc.setFontSize(10);
  });
}

/** One delivery challan, A4. Staff copy without rates. */
export function generateGatePassPDF(gp: GatePass, info: GatePassPrintInfo = {}): jsPDF {
  return generateGatePassesPDF([{ gatePass: gp, info }]);
}

/** Several delivery challans (for example a bill sent in two trips), one after another in one PDF. */
export function generateGatePassesPDF(list: { gatePass: GatePass; info?: GatePassPrintInfo }[]): jsPDF {
  const doc = new jsPDF({ orientation: "portrait", unit: "mm", format: "a4" });
  list.forEach(({ gatePass, info }, i) => {
    if (i > 0) doc.addPage();
    drawGatePass(doc, gatePass, info || {});
  });
  return doc;
}
