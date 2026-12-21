// ============================================================================
// PDF GENERATION ENGINE
// Matches exact visual design of 742 MATCON - 2026.pdf
// Supports Multi-Branch Sections, INR Amount in Words, Bank Details
// ============================================================================

import { jsPDF } from "jspdf";
import autoTable, { type CellHookData, type RowInput, type Styles } from "jspdf-autotable";
import type { Bill, Company, DocumentLine, GatePass, Quotation } from "../types";
import { numberToIndianWords, isGstRegistered, additionsGst, billTaxRatePercent } from "../calculations/financial";
import { otherChargeLines } from "../extraCharges";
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

/**
 * Notes for the "Notes / Special Instructions" footer. Notes printed as rows in the table are not repeated. When the
 * lines come from the document lines, the notes field is only the copy of the note rows made when the document was
 * saved (a note changed or removed later on the bill page is still in it), so those copies are left out as well.
 */
function footerNotes(d: PrintDoc, lines: PrintLine[], fromDocumentLines: boolean): string[] {
  const skip = new Set(lines.filter((l) => l.kind === "note").map((l) => textKey(l.text)));
  if (fromDocumentLines) {
    for (const s of storedItems(d)) if (isNoteLine(s)) skip.add(textKey(s.text || s.itemName));
  }
  const raw = d.notesList && d.notesList.length > 0 ? d.notesList : String(d.notes || "").split("\n");
  const out: string[] = [];
  for (const n of raw) {
    const text = pdfText(String(n ?? "").replace(/^[\s•*-]+/, ""));
    const key = textKey(text);
    if (!key || skip.has(key)) continue;
    skip.add(key);
    out.push(text);
  }
  return out;
}

// ---------------------------------------------------------------------------
// Items table with totals
// ---------------------------------------------------------------------------

/** A row under the items: label in the wide cell, signed amount in the Amount column. */
interface SummaryRow {
  label: string;
  amount: number;
  bold?: boolean;
  color?: RGB;
  fontSize?: number;
}

function summaryRow(r: SummaryRow): RowInput {
  const style: Partial<Styles> = { fontStyle: r.bold ? "bold" : "normal" };
  if (r.color) style.textColor = r.color;
  if (r.fontSize) style.fontSize = r.fontSize;
  const amount = round2(r.amount);
  return [
    { content: r.label, colSpan: 6, styles: { ...style, halign: "right" } },
    { content: amount < 0 ? `-${money(-amount)}` : money(amount), styles: style },
  ];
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

/** Rows for the items and note lines; the description cell of an item with a hall / room gets a second line. */
function lineRows(lines: PrintLine[]): { rows: RowInput[]; halls: Map<number, string> } {
  const rows: RowInput[] = [];
  const halls = new Map<number, string>();
  let serialNo = 1;
  for (const l of lines) {
    if (l.kind === "note") {
      rows.push([
        {
          content: l.text,
          colSpan: 7,
          styles: { fontStyle: "bold", fillColor: [248, 250, 252], textColor: [30, 41, 59], halign: "left", cellPadding: 2 },
        },
      ]);
      continue;
    }
    // Sent / returned counts are for the godown, not the customer: they stay off the bill.
    // Second small lines under the item: where it is placed, and its note
    const hall = [l.hall ? `Placed at: ${l.hall}` : "", l.note ? `Note: ${l.note}` : ""].filter(Boolean).join("\n");
    if (hall) halls.set(rows.length, hall);
    rows.push([
      serialNo++,
      hall ? `${l.text}\n${hall}` : l.text,
      l.sizeSpec || "-",
      l.quantity,
      l.days || 1,
      money(l.unitPrice),
      money(l.amount),
    ]);
  }
  return { rows, halls };
}

/** Draws the items table (head repeated on every page) and returns where it ends. */
function drawItemsTable(doc: jsPDF, startY: number, body: RowInput[], halls: Map<number, string>): number {
  const pageWidth = doc.internal.pageSize.getWidth();
  const hallLines = new WeakMap<object, string[]>();

  autoTable(doc, {
    startY,
    margin: { left: MARGIN, right: MARGIN, top: MARGIN + 4, bottom: MARGIN + 6 },
    tableWidth: pageWidth - 2 * MARGIN,
    head: [["S.N.", "Description of Goods", "Size", "Qty/\nSqFt", "Days", "Rate (Rs.)", "Amount (Rs.)"]],
    body,
    theme: "plain",
    rowPageBreak: "avoid",
    styles: {
      fontSize: 8.5,
      cellPadding: 1.6,
      lineColor: [100, 100, 100],
      lineWidth: 0.1,
      textColor: [20, 20, 20],
    },
    headStyles: {
      fillColor: [248, 248, 248],
      fontStyle: "bold",
      textColor: [0, 0, 0],
      lineWidth: 0.2,
      lineColor: [60, 60, 60],
      halign: "center",
    },
    columnStyles: {
      0: { cellWidth: 10, halign: "center" },
      1: { cellWidth: "auto" },
      2: { cellWidth: 20, halign: "center" },
      3: { cellWidth: 15, halign: "center" },
      4: { cellWidth: 14, halign: "center" },
      5: { cellWidth: 22, halign: "right" },
      6: { cellWidth: 26, halign: "right" },
    },
    // The hall / room line: its space is reserved by the cell text, then it is drawn small and grey
    willDrawCell: (data: CellHookData) => {
      if (data.section !== "body" || data.column.index !== 1) return;
      const label = halls.get(data.row.index);
      if (!label) return;
      const width = data.cell.width - data.cell.padding("horizontal") + 1 / doc.internal.scaleFactor;
      const count = (doc.splitTextToSize(label, width) as string[]).length;
      const text = data.cell.text;
      if (text.length <= count) return;
      hallLines.set(data.cell, text.slice(text.length - count));
      data.cell.text = text.slice(0, text.length - count);
    },
    didDrawCell: (data: CellHookData) => {
      const lines = hallLines.get(data.cell);
      if (!lines) return;
      const k = doc.internal.scaleFactor;
      const lineFactor = doc.getLineHeightFactor();
      const smallSize = 7;
      let y =
        data.cell.y +
        data.cell.padding("top") +
        data.cell.text.length * (data.cell.styles.fontSize / k) * lineFactor +
        (smallSize / k) * 0.85 +
        0.4;
      doc.setFont("helvetica", "normal");
      doc.setFontSize(smallSize);
      doc.setTextColor(100, 100, 100);
      for (const line of lines) {
        doc.text(line, data.cell.x + data.cell.padding("left"), y);
        y += (smallSize / k) * lineFactor;
      }
      doc.setTextColor(20, 20, 20);
      doc.setFontSize(data.cell.styles.fontSize);
    },
  });

  return lastTableY(doc, startY + 20);
}

// ---------------------------------------------------------------------------
// Footer placement and pages
// ---------------------------------------------------------------------------

/**
 * Where the footer starts: at the foot of the page when it fits below the table, otherwise at the top of a new page.
 * A footer taller than a whole page (very many notes) starts right after the table and its notes run on to new pages.
 */
function placeFooter(doc: jsPDF, finalY: number, height: number, minHeight: number): number {
  const bottom = pageBottom(doc);
  if (finalY + 2 + height <= bottom) return Math.max(finalY + 2, bottom - height);
  if (height > bottom - MARGIN && finalY + 2 + minHeight <= bottom) return finalY + 2;
  doc.addPage();
  return MARGIN;
}

/** Notes as bullet lines, wrapped to `width`; continuation lines are indented under the text. */
function wrapNotes(doc: jsPDF, notes: string[], width: number): { text: string; indent: number }[] {
  const bullet = "• ";
  const indent = doc.getTextWidth(bullet);
  const out: { text: string; indent: number }[] = [];
  for (const n of notes) {
    const parts = doc.splitTextToSize(n, width - indent) as string[];
    parts.forEach((p, i) => out.push(i === 0 ? { text: `${bullet}${p}`, indent: 0 } : { text: p, indent }));
  }
  return out;
}

const NOTE_LINE_HEIGHT = 3.6;

/** Writes note lines from `y` down, going on to a new page (with a "continued" heading) when the page is full. */
function drawNoteLines(doc: jsPDF, rows: { text: string; indent: number }[], x: number, y: number) {
  for (const row of rows) {
    if (y > pageBottom(doc)) {
      doc.addPage();
      y = MARGIN + 7;
      doc.setFont("helvetica", "bold");
      doc.setFontSize(8);
      doc.text("Notes / Special Instructions (continued):", x, y);
      y += 4.5;
    }
    doc.setFont("helvetica", "normal");
    doc.setFontSize(8);
    doc.text(row.text, x + row.indent, y);
    y += NOTE_LINE_HEIGHT;
  }
}

/** Border on every page after the first (the first draws its own), and page numbers when there is more than one. */
function finishPages(doc: jsPDF) {
  const pages = doc.getNumberOfPages();
  if (pages < 2) return;
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  for (let p = 1; p <= pages; p++) {
    doc.setPage(p);
    doc.setDrawColor(60, 60, 60);
    doc.setLineWidth(0.3);
    if (p > 1) doc.rect(MARGIN, MARGIN, pageWidth - 2 * MARGIN, pageHeight - 2 * MARGIN);
    doc.setFont("helvetica", "normal");
    doc.setFontSize(7.5);
    doc.setTextColor(90, 90, 90);
    doc.text(`Page ${p} of ${pages}`, pageWidth / 2, pageHeight - MARGIN - 1.5, { align: "center" });
    doc.setTextColor(0, 0, 0);
  }
  doc.setPage(pages);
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

/** Company name, address and contact line at the top of a bill or quotation; blank fields are left out. */
function drawCompanyHeader(doc: jsPDF, company: ReturnType<typeof companyDetails>, contact: string) {
  const pageWidth = doc.internal.pageSize.getWidth();
  const width = pageWidth - 2 * MARGIN - 10;
  doc.setFont("helvetica", "bold");
  doc.setFontSize(14);
  if (company.name) doc.text(company.name, pageWidth / 2, MARGIN + 15, { align: "center" });
  doc.setFont("helvetica", "normal");
  doc.setFontSize(8.5);
  if (company.address) {
    doc.text((doc.splitTextToSize(company.address, width) as string[])[0], pageWidth / 2, MARGIN + 19, { align: "center" });
  }
  if (contact) doc.text(contact, pageWidth / 2, MARGIN + 23, { align: "center" });
}

/**
 * Place of Supply as printed in the header: the place (hall / venue / town) plus its state when the state is not
 * already part of the text. Cut to one line so it never runs into the next header row.
 */
function placeOfSupplyLine(
  doc: jsPDF,
  d: { placeOfSupply?: string | null; deliveryLocation?: string | null; supplyState?: string | null },
  maxWidth: number
): string {
  const place = (d.placeOfSupply || d.deliveryLocation || "").trim();
  const state = (d.supplyState || "").trim();
  const text = !place ? state || "-" : state && !place.toLowerCase().includes(state.toLowerCase()) ? `${place}, ${state}` : place;
  const lines = doc.splitTextToSize(text, Math.max(20, maxWidth)) as string[];
  return lines.length > 1 ? `${lines[0].replace(/[,\s]+$/, "")}…` : text;
}

/**
 * Generates Rental Bill / Invoice PDF matching 742 MATCON - 2026.pdf
 */
export function generateBillPDF(bill: Bill): jsPDF {
  const doc = new jsPDF({
    orientation: "portrait",
    unit: "mm",
    format: "a4",
  });

  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const margin = MARGIN;
  const contentWidth = pageWidth - 2 * margin;

  const company = companyDetails(bill.companySnapshot);
  const isGst = isGstRegistered(bill.taxType);

  // Outer border
  doc.setDrawColor(60, 60, 60);
  doc.setLineWidth(0.3);
  doc.rect(margin, margin, contentWidth, pageHeight - 2 * margin);

  // Top right header tag
  doc.setFont("helvetica", "normal");
  doc.setFontSize(8.5);
  doc.text("Original Copy", pageWidth - margin - 3, margin + 5, { align: "right" });

  // Document Title
  doc.setFont("helvetica", "bold");
  doc.setFontSize(13);
  doc.text(isGst ? "TAX INVOICE / BILL" : "B  I  L  L", pageWidth / 2, margin + 9, {
    align: "center",
  });

  // Company name, address, phone and GSTIN (only what the company has filled in)
  drawCompanyHeader(
    doc,
    company,
    [company.phone ? `Mob. : ${company.phone}` : "", company.gstin ? `GSTIN : ${company.gstin}` : ""].filter(Boolean).join("  |  ")
  );

  // Horizontal divider
  let curY = margin + 26;
  doc.line(margin, curY, pageWidth - margin, curY);

  // Meta grid (Bill No, Date, Supply Date, Place of Supply)
  const metaHeight = 14;
  doc.setFontSize(8.5);

  doc.setFont("helvetica", "bold");
  doc.text("Bill No.", margin + 3, curY + 5);
  doc.setFont("helvetica", "normal");
  doc.text(`: ${bill.billNumber}`, margin + 22, curY + 5);

  doc.setFont("helvetica", "bold");
  doc.text("Dated", margin + 3, curY + 10);
  doc.setFont("helvetica", "normal");
  doc.text(`: ${bill.billDate}`, margin + 22, curY + 10);

  const midX = pageWidth / 2 + 5;
  doc.setFont("helvetica", "bold");
  doc.text("Date of Supply", midX, curY + 5);
  doc.setFont("helvetica", "normal");
  doc.text(`: ${bill.supplyDate || bill.rentalStartDate}`, midX + 28, curY + 5);

  doc.setFont("helvetica", "bold");
  doc.text("Place of Supply", midX, curY + 10);
  doc.setFont("helvetica", "normal");
  doc.text(`: ${placeOfSupplyLine(doc, bill, pageWidth - margin - (midX + 28) - 2)}`, midX + 28, curY + 10);

  curY += metaHeight;
  doc.line(margin, curY, pageWidth - margin, curY);

  // Customer Grid (Billed To vs Shipped To)
  const custHeight = 24;
  doc.setFont("helvetica", "bold");
  doc.text("Billed to :", margin + 3, curY + 4.5);
  doc.setFont("helvetica", "bold");
  doc.text((bill.customerName || "Customer").toUpperCase(), margin + 3, curY + 9);
  doc.setFont("helvetica", "normal");
  const billingLines = doc.splitTextToSize(bill.customerAddress || "", contentWidth / 2 - 10);
  doc.text(billingLines, margin + 3, curY + 13);
  if (bill.customerGstin) {
    doc.text(`GSTIN: ${bill.customerGstin}`, margin + 3, curY + 21);
  }

  // Shipped to
  doc.line(pageWidth / 2, curY, pageWidth / 2, curY + custHeight);
  doc.setFont("helvetica", "bold");
  doc.text("Shipped to :", midX, curY + 4.5);
  // Shipped to: its own name and address when typed on the bill, otherwise the Billed to customer
  doc.text(pdfText(bill.shipToName || bill.customerName || "Customer").toUpperCase(), midX, curY + 9);
  doc.setFont("helvetica", "normal");
  // A section saved without its own address holds the placeholder "Tamil Nadu": that is not an address
  const branchAddress = String(bill.branches?.[0]?.deliveryAddress || "").trim();
  let deliveryAddress =
    pdfText(String(bill.shipToAddress || "").trim()) ||
    (textKey(branchAddress) === "tamil nadu" ? "" : branchAddress) ||
    bill.customerAddress ||
    bill.placeOfSupply ||
    "";
  if (bill.deliveryLocation && bill.deliveryLocation !== bill.placeOfSupply) {
    deliveryAddress = [`Dept / Loc: ${bill.deliveryLocation}`, deliveryAddress].filter(Boolean).join("\n");
  }
  if (bill.eventName) {
    deliveryAddress = [`Event: ${bill.eventName}`, deliveryAddress].filter(Boolean).join(" | ");
  }
  const shippingLines = doc.splitTextToSize(deliveryAddress, contentWidth / 2 - 10);
  doc.text(shippingLines, midX, curY + 13);

  curY += custHeight;
  doc.line(margin, curY, pageWidth - margin, curY);

  // ---- Items, then charges, tax, charges added later, round off and the total ----
  const { lines, fromDocumentLines } = printLines(bill);
  const { rows: tableRows, halls } = lineRows(lines);

  const charges: SummaryRow[] = [];
  if (bill.transportCharges > 0) charges.push({ label: "Add : To and Fro Transportation", amount: bill.transportCharges });
  if (bill.loadingCharges > 0) charges.push({ label: "Add : Loading / Unloading Charges", amount: bill.loadingCharges });
  if (bill.laborCharges > 0) charges.push({ label: "Add : Labour / Setup Charges", amount: bill.laborCharges });
  // Charges named by staff (e.g. "Generator rent"); older bills show one "Other charges" line
  for (const c of otherChargeLines(bill)) charges.push({ label: `Add : ${pdfText(c.label)}`, amount: c.amount });
  if (bill.discountAmount > 0) charges.push({ label: "Less : Discount", amount: -bill.discountAmount });
  if (isGst && bill.cgstAmount > 0) {
    charges.push({ label: `Add : CGST (${bill.cgstRate}%)`, amount: bill.cgstAmount });
    charges.push({ label: `Add : SGST (${bill.sgstRate}%)`, amount: bill.sgstAmount });
  }
  if (isGst && bill.igstAmount > 0) charges.push({ label: `Add : IGST (${bill.igstRate}%)`, amount: bill.igstAmount });

  // Charges added after the bill was made. Extra rent and late fee carry GST at the bill's rate; damage and missing
  // charges are added without GST.
  const extraRent = round2(Number(bill.additionalRentalCharges) || 0);
  const lateFee = round2(Number(bill.lateFeeCharges) || 0);
  if (extraRent > 0) {
    const days = Number(bill.additionalRentalDays) || 0;
    const dayText = days > 0 ? ` (${days} extra day${days === 1 ? "" : "s"})` : "";
    charges.push({ label: `Add : Extra days rent${dayText}`, amount: extraRent, bold: true });
  }
  if (lateFee > 0) charges.push({ label: "Add : Late return fee", amount: lateFee, bold: true });
  const gstRate = billTaxRatePercent(bill);
  const extrasGst = additionsGst(extraRent, lateFee, gstRate);
  const afterGst: SummaryRow[] = [];
  const damage = round2(Number(bill.approvedDamageCharges) || 0);
  const missing = round2(Number(bill.approvedMissingCharges) || 0);
  const red: RGB = [180, 20, 20];
  if (damage > 0) {
    const n = Number(bill.totalDamaged) || 0;
    afterGst.push({ label: `Add : Damage charges${n > 0 ? ` (${n} damaged)` : ""}`, amount: damage, bold: true, color: red });
  }
  if (missing > 0) {
    const n = Number(bill.totalMissing) || 0;
    afterGst.push({ label: `Add : Missing items${n > 0 ? ` (${n} missing)` : ""}`, amount: missing, bold: true, color: red });
  }
  const gstRow: SummaryRow = {
    label: `Add : GST on extra rent and late fee (${Number(gstRate.toFixed(2))}%)`,
    amount: extrasGst,
    bold: true,
  };
  // A bill whose extra rent / late fee was saved before GST applied to them has a total without that GST: it is then
  // left off, so the printed rows still add up to the saved total.
  const withoutGst = [...charges, ...afterGst];
  const gapWithoutGst = printedGap(bill.grandTotal, lines, withoutGst);
  const savedWithoutGst = Math.abs(gapWithoutGst) < 1 && Math.abs(gapWithoutGst - extrasGst) >= 1;
  const summary = extrasGst > 0 && !savedWithoutGst ? [...charges, gstRow, ...afterGst] : withoutGst;
  const roundOff = roundOffRow(bill.grandTotal, lines, summary);
  if (roundOff) summary.push(roundOff);
  for (const r of summary) tableRows.push(summaryRow(r));

  tableRows.push(summaryRow({ label: "Grand Total (Rs.)", amount: bill.grandTotal, bold: true, fontSize: 9.5 }));

  const advance = Number(bill.advancePaid) || 0;
  const paid = Number(bill.amountPaid) || 0;
  const fromDeposit = Number(bill.depositAdjustment) || 0;
  if (advance > 0) tableRows.push(summaryRow({ label: "Less : Advance Received", amount: -advance, bold: true }));
  if (paid > 0) tableRows.push(summaryRow({ label: "Less : Other Payments Received", amount: -paid, bold: true }));
  if (fromDeposit > 0) {
    tableRows.push(summaryRow({ label: "Less : Taken from Security Deposit", amount: -fromDeposit, bold: true }));
  }
  if (advance > 0 || paid > 0 || fromDeposit > 0) {
    tableRows.push(
      summaryRow({ label: "Net Balance Due (Rs.)", amount: bill.balanceDue ?? bill.grandTotal, bold: true, fontSize: 9.5, color: red })
    );
    if ((Number(bill.customerCredit) || 0) > 0) {
      tableRows.push(summaryRow({ label: "Excess Paid (Rs.)", amount: Number(bill.customerCredit), bold: true }));
    }
  }

  const finalY = drawItemsTable(doc, curY, tableRows, halls);

  // ---- Footer: amount in words, bank details, notes, signatory ----
  const notes = footerNotes(bill, lines, fromDocumentLines);
  doc.setFont("helvetica", "normal");
  doc.setFontSize(8.5);
  const wordsLines = doc.splitTextToSize(amountWords(bill.grandTotal), contentWidth - 6) as string[];
  const wordsHeight = 4 + wordsLines.length * 4;
  doc.setFontSize(8);
  const noteRows = wrapNotes(doc, notes, contentWidth / 2 - 5);
  const bankHeight = company.bankLines.length > 0 ? 4.5 * (company.bankLines.length + 1) : 0;
  const blockHeight = Math.max(
    25,
    bankHeight + (noteRows.length > 0 ? 4 + (noteRows.length - 1) * NOTE_LINE_HEIGHT + 2 : 7)
  );
  const footerHeight = wordsHeight + 4 + blockHeight + 3;
  const footerY = placeFooter(doc, finalY, footerHeight, wordsHeight + 4 + 25 + 3 * NOTE_LINE_HEIGHT);

  doc.setDrawColor(60, 60, 60);
  doc.setLineWidth(0.3);
  doc.setTextColor(0, 0, 0);
  doc.line(margin, footerY, pageWidth - margin, footerY);
  doc.setFont("helvetica", "normal");
  doc.setFontSize(8.5);
  doc.text(wordsLines, margin + 3, footerY + 5);
  const dividerY = footerY + wordsHeight;
  doc.line(margin, dividerY, pageWidth - margin, dividerY);

  // Bank details (left, only the fields the company has) and Authorised Signatory (right)
  const bankDetailsY = dividerY + 4;
  let leftY = bankDetailsY;
  if (company.bankLines.length > 0) {
    doc.setFont("helvetica", "bold");
    doc.setFontSize(8.5);
    doc.text("Bank Details:", margin + 3, leftY);
    doc.setFont("helvetica", "normal");
    company.bankLines.forEach((line, i) => doc.text(line, margin + 3, leftY + 4.5 * (i + 1)));
    leftY += 4.5 * (company.bankLines.length + 1);
  }

  const signX = pageWidth - margin - 5;
  doc.setFont("helvetica", "normal");
  doc.setFontSize(8.5);
  if (company.name) doc.text(`for ${company.name}`, signX, bankDetailsY + 2, { align: "right" });
  doc.text(company.signatoryTitle, signX, bankDetailsY + 23, { align: "right" });

  if (noteRows.length > 0) {
    doc.setFont("helvetica", "bold");
    doc.setFontSize(8);
    doc.text("Notes / Special Instructions:", margin + 3, leftY);
    drawNoteLines(doc, noteRows, margin + 3, leftY + 4);
  } else {
    doc.setFont("helvetica", "normal");
    doc.setFontSize(8.5);
    doc.text("Terms and Conditions:", margin + 3, leftY + 1);
    doc.text("Subject to Vellore Jurisdiction.", margin + 3, leftY + 5);
  }

  finishPages(doc);
  return doc;
}

/**
 * Generates Quotation PDF
 */
export function generateQuotationPDF(quote: Quotation): jsPDF {
  const doc = new jsPDF({ orientation: "portrait", unit: "mm", format: "a4" });
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const margin = MARGIN;
  const contentWidth = pageWidth - 2 * margin;

  const company = companyDetails(quote.companySnapshot);

  doc.setDrawColor(60, 60, 60);
  doc.setLineWidth(0.3);
  doc.rect(margin, margin, contentWidth, pageHeight - 2 * margin);

  doc.setFont("helvetica", "normal");
  doc.setFontSize(8.5);
  doc.text("Rental Quotation", pageWidth - margin - 3, margin + 5, { align: "right" });

  doc.setFont("helvetica", "bold");
  doc.setFontSize(13);
  doc.text("Q U O T A T I O N", pageWidth / 2, margin + 9, { align: "center" });

  drawCompanyHeader(doc, company, company.phone ? `Mob. : ${company.phone}` : "");
  doc.setFont("helvetica", "normal");
  doc.setFontSize(8.5);

  let curY = margin + 26;
  doc.line(margin, curY, pageWidth - margin, curY);

  // Metadata
  doc.setFont("helvetica", "bold");
  doc.text("Quotation No.", margin + 3, curY + 5);
  doc.setFont("helvetica", "normal");
  const revSuffix = quote.revisionNumber && quote.revisionNumber > 1 ? ` (Rev ${quote.revisionNumber})` : "";
  doc.text(`: ${quote.quotationNumber}${revSuffix}`, margin + 28, curY + 5);

  doc.setFont("helvetica", "bold");
  doc.text("Quotation Date", margin + 3, curY + 10);
  doc.setFont("helvetica", "normal");
  doc.text(`: ${quote.quotationDate}`, margin + 28, curY + 10);

  const midX = pageWidth / 2 + 5;
  // One Date and the days (the quotation screen has only a Date); older quotations with their own To date keep their range
  const dates = quoteDateSummary(quote);
  doc.setFont("helvetica", "bold");
  doc.text(dates.label, midX, curY + 5);
  doc.setFont("helvetica", "normal");
  doc.text(`: ${dates.text}`, midX + 26, curY + 5);

  doc.setFont("helvetica", "bold");
  doc.text("Place of Supply", midX, curY + 10);
  doc.setFont("helvetica", "normal");
  doc.text(`: ${placeOfSupplyLine(doc, quote, pageWidth - margin - (midX + 26) - 2)}`, midX + 26, curY + 10);

  curY += 14;
  doc.line(margin, curY, pageWidth - margin, curY);

  // Customer
  doc.setFont("helvetica", "bold");
  doc.text("Prepared for :", margin + 3, curY + 4.5);
  doc.text((quote.customerName || "Customer").toUpperCase(), margin + 3, curY + 9);
  doc.setFont("helvetica", "normal");
  let customerDetails = quote.customerAddress || "";
  if (quote.deliveryLocation && quote.deliveryLocation !== quote.placeOfSupply) {
    customerDetails = [`Dept / Loc: ${quote.deliveryLocation}`, customerDetails].filter(Boolean).join(" | ");
  }
  if (quote.eventName) {
    customerDetails = [`Event: ${quote.eventName}`, customerDetails].filter(Boolean).join(" | ");
  }
  const custLines = doc.splitTextToSize(customerDetails, contentWidth - 10);
  doc.text(custLines, margin + 3, curY + 13);
  // The phone is not compulsory: no "Contact:" line without one
  const contactPhone = String(quote.customerPhone ?? "").trim();
  if (contactPhone) doc.text(`Contact: ${contactPhone}`, margin + 3, curY + 18);

  curY += 21;
  doc.line(margin, curY, pageWidth - margin, curY);

  // ---- Items, then charges, tax, round off and the total ----
  const { lines, fromDocumentLines } = printLines(quote);
  const { rows: tableRows, halls } = lineRows(lines);

  const summary: SummaryRow[] = [];
  if (quote.transportCharges > 0) summary.push({ label: "Add : Transportation", amount: quote.transportCharges });
  if (quote.loadingCharges > 0) summary.push({ label: "Add : Loading / Unloading Charges", amount: quote.loadingCharges });
  if ((quote.laborCharges || 0) > 0) summary.push({ label: "Add : Labour / Setup Charges", amount: quote.laborCharges });
  for (const c of otherChargeLines(quote)) summary.push({ label: `Add : ${pdfText(c.label)}`, amount: c.amount });
  if ((quote.discountAmount || 0) > 0) summary.push({ label: "Less : Discount", amount: -quote.discountAmount });
  if (isGstRegistered(quote.taxType)) {
    if ((quote.cgstAmount || 0) > 0) summary.push({ label: `Add : CGST (${quote.cgstRate}%)`, amount: quote.cgstAmount });
    if ((quote.sgstAmount || 0) > 0) summary.push({ label: `Add : SGST (${quote.sgstRate}%)`, amount: quote.sgstAmount });
    if ((quote.igstAmount || 0) > 0) summary.push({ label: `Add : IGST (${quote.igstRate}%)`, amount: quote.igstAmount });
  }
  if (quote.grandTotal > 0) {
    const roundOff = roundOffRow(quote.grandTotal, lines, summary);
    if (roundOff) summary.push(roundOff);
  }
  for (const r of summary) tableRows.push(summaryRow(r));
  if (quote.grandTotal > 0) {
    tableRows.push(summaryRow({ label: "Quoted Total (Rs.)", amount: quote.grandTotal, bold: true, fontSize: 9.5 }));
  }

  const finalY = drawItemsTable(doc, curY, tableRows, halls);

  // ---- Footer: advance / deposit, amount in words, notes or terms, signatory ----
  const advance = Number(quote.advanceRequired) || 0;
  const deposit = Number(quote.securityDepositRequired) || 0;
  const hasMoneyLine = advance > 0 || deposit > 0;
  doc.setFont("helvetica", "normal");
  doc.setFontSize(8.5);
  const wordsLines = doc.splitTextToSize(amountWords(quote.grandTotal), contentWidth - 6) as string[];
  const leftWidth = contentWidth / 2 - 5;
  doc.setFontSize(8);
  const notes = footerNotes(quote, lines, fromDocumentLines);
  const noteRows = wrapNotes(doc, notes, leftWidth);
  const termsLines = doc.splitTextToSize(
    "Terms: 1. Quotation valid for 7 days. 2. Advance mandatory for reservation.",
    leftWidth
  ) as string[];

  const topHeight = 5 + (hasMoneyLine ? 5 : 0) + wordsLines.length * 4 - 1; // footer line to the divider
  const leftHeight =
    noteRows.length > 0 ? 8 + (noteRows.length - 1) * NOTE_LINE_HEIGHT + 2 : 5 + (termsLines.length - 1) * NOTE_LINE_HEIGHT + 2;
  const footerHeight = topHeight + Math.max(17, leftHeight) + 3;
  const footerY = placeFooter(doc, finalY, footerHeight, topHeight + 17 + 3 * NOTE_LINE_HEIGHT);

  doc.setDrawColor(60, 60, 60);
  doc.setLineWidth(0.3);
  doc.setTextColor(0, 0, 0);
  doc.line(margin, footerY, pageWidth - margin, footerY);

  let textY = footerY + 5;
  if (hasMoneyLine) {
    doc.setFont("helvetica", "bold");
    doc.setFontSize(8.5);
    let x = margin + 3;
    if (advance > 0) {
      doc.text(`Advance Required: ${rupees(advance)}`, x, textY);
      x = margin + 65;
    }
    if (deposit > 0) doc.text(`Security Deposit: ${rupees(deposit)}`, x, textY);
    textY += 5;
  }
  doc.setFont("helvetica", "normal");
  doc.setFontSize(8.5);
  doc.text(wordsLines, margin + 3, textY);

  const dividerY = footerY + topHeight;
  doc.line(margin, dividerY, pageWidth - margin, dividerY);

  doc.setFont("helvetica", "normal");
  doc.setFontSize(8.5);
  if (company.name) doc.text(`for ${company.name}`, pageWidth - margin - 5, dividerY + 5, { align: "right" });
  doc.text(company.signatoryTitle, pageWidth - margin - 5, dividerY + 15, { align: "right" });

  if (noteRows.length > 0) {
    doc.setFont("helvetica", "bold");
    doc.setFontSize(8);
    doc.text("Notes / Special Instructions:", margin + 3, dividerY + 4);
    drawNoteLines(doc, noteRows, margin + 3, dividerY + 8);
  } else {
    doc.setFont("helvetica", "normal");
    doc.setFontSize(8);
    doc.text(termsLines, margin + 3, dividerY + 5);
  }

  finishPages(doc);
  return doc;
}

/** Extra details for the gate pass that live on the bill, not on the gate pass record. */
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

/** Gate pass details taken from the bill it belongs to. */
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

/** Draws one gate pass starting on the current page. Staff copy: items and quantities only, never rates or amounts. */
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
  doc.text("GATE PASS", pageWidth / 2, margin + 10, { align: "center" });
  doc.setFont("helvetica", "normal");
  doc.setFontSize(9);
  doc.text("Goods going out. Staff copy - no rates.", pageWidth / 2, margin + 15, { align: "center" });

  doc.setFont("helvetica", "bold");
  doc.setFontSize(13);
  const companyName = String(comp.name || comp.displayName || "").trim().toUpperCase();
  if (companyName) doc.text(companyName, pageWidth / 2, margin + 22, { align: "center" });
  doc.setFont("helvetica", "normal");
  doc.setFontSize(9);
  const contact = [comp.address, comp.phone ? `Ph: ${comp.phone}` : ""].filter(Boolean).join("  |  ");
  if (contact) doc.text(doc.splitTextToSize(contact, contentWidth - 10)[0], pageWidth / 2, margin + 27, { align: "center" });

  let y = margin + 31;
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
    ["Gate pass no.", gp.gatePassNumber, true, "Sent on", indiaDateTime(gp.dispatchDate), false],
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
  const totalQty = items.reduce((sum, it) => sum + Number(it.quantityDispatched || 0), 0);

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
  const foot = [["", "Total pieces", "", ...(showHall ? [""] : []), String(totalQty), "", ""]];

  autoTable(doc, {
    startY: y,
    margin: { left: margin + 2, right: margin + 2, bottom: 40 },
    head: [head],
    body,
    foot,
    showFoot: "lastPage",
    theme: "grid",
    styles: { fontSize: 11, cellPadding: 2.6, textColor: [0, 0, 0], lineColor: [120, 120, 120], lineWidth: 0.2, valign: "middle" },
    headStyles: { fillColor: [235, 235, 235], textColor: [0, 0, 0], fontStyle: "bold", fontSize: 10 },
    footStyles: { fillColor: [245, 245, 245], textColor: [0, 0, 0], fontStyle: "bold", fontSize: 11 },
    columnStyles: {
      0: { cellWidth: 11, halign: "center" },
      [qtyCol]: { cellWidth: 18, halign: "right", fontStyle: "bold", fontSize: 12 },
      [qtyCol + 1]: { cellWidth: 20 },
      [qtyCol + 2]: { cellWidth: 22 },
    },
    didParseCell: (data) => {
      if (data.section === "foot" && data.column.index === qtyCol) data.cell.styles.halign = "right";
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

/** One gate pass, A4. Staff copy without rates. */
export function generateGatePassPDF(gp: GatePass, info: GatePassPrintInfo = {}): jsPDF {
  return generateGatePassesPDF([{ gatePass: gp, info }]);
}

/** Several gate passes (for example a bill sent in two trips), one after another in one PDF. */
export function generateGatePassesPDF(list: { gatePass: GatePass; info?: GatePassPrintInfo }[]): jsPDF {
  const doc = new jsPDF({ orientation: "portrait", unit: "mm", format: "a4" });
  list.forEach(({ gatePass, info }, i) => {
    if (i > 0) doc.addPage();
    drawGatePass(doc, gatePass, info || {});
  });
  return doc;
}
