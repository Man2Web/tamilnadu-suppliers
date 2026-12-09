// ============================================================================
// PDF GENERATION ENGINE
// Matches exact visual design of 742 MATCON - 2026.pdf
// Supports Multi-Branch Sections, INR Amount in Words, Bank Details
// ============================================================================

import { jsPDF } from "jspdf";
import autoTable from "jspdf-autotable";
import { Bill, Quotation, GatePass } from "../types";
import { formatINR, numberToIndianWords, isGstRegistered } from "../calculations/financial";
import { otherChargeLines } from "../extraCharges";

/**
 * Place of Supply as printed in the header: the place (hall / venue / town) plus its state when the state is not
 * already part of the text. Cut to one line so it never runs into the next header row.
 */
function placeOfSupplyLine(
  doc: jsPDF,
  d: { placeOfSupply?: string | null; deliveryLocation?: string | null; supplyState?: string | null },
  maxWidth: number
): string {
  const place = (d.placeOfSupply || d.deliveryLocation || "Vellore").trim();
  const state = (d.supplyState || "").trim();
  const text = state && !place.toLowerCase().includes(state.toLowerCase()) ? `${place}, ${state}` : place;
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
  const margin = 12;
  const contentWidth = pageWidth - 2 * margin;

  const comp = bill.companySnapshot || {};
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

  // Company Name
  doc.setFontSize(14);
  const companyName = (comp.name || "TAMILNADU SUPPLIERS").toUpperCase();
  doc.text(companyName, pageWidth / 2, margin + 15, { align: "center" });

  // Company Address & Phone
  doc.setFont("helvetica", "normal");
  doc.setFontSize(8.5);
  const addressText = comp.address || "Vellore, Tamil Nadu - 632012.";
  doc.text(addressText, pageWidth / 2, margin + 19, { align: "center" });
  const phoneText = `Mob. : ${comp.phone || "9842345678"}${comp.gstin ? `  |  GSTIN : ${comp.gstin}` : ""}`;
  doc.text(phoneText, pageWidth / 2, margin + 23, { align: "center" });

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
  const billingLines = doc.splitTextToSize(bill.customerAddress || "Vellore", contentWidth / 2 - 10);
  doc.text(billingLines, margin + 3, curY + 13);
  if (bill.customerGstin) {
    doc.text(`GSTIN: ${bill.customerGstin}`, margin + 3, curY + 21);
  }

  // Shipped to
  doc.line(pageWidth / 2, curY, pageWidth / 2, curY + custHeight);
  doc.setFont("helvetica", "bold");
  doc.text("Shipped to :", midX, curY + 4.5);
  doc.text((bill.customerName || "Customer").toUpperCase(), midX, curY + 9);
  doc.setFont("helvetica", "normal");
  let deliveryAddress =
    bill.branches?.[0]?.deliveryAddress || bill.customerAddress || bill.placeOfSupply || "Vellore";
  if (bill.deliveryLocation && bill.deliveryLocation !== bill.placeOfSupply) {
    deliveryAddress = `Dept / Loc: ${bill.deliveryLocation}\n${deliveryAddress}`;
  }
  if (bill.eventName) {
    deliveryAddress = `Event: ${bill.eventName} | ${deliveryAddress}`;
  }
  const shippingLines = doc.splitTextToSize(deliveryAddress, contentWidth / 2 - 10);
  doc.text(shippingLines, midX, curY + 13);

  curY += custHeight;
  doc.line(margin, curY, pageWidth - margin, curY);

  // Table items generation (Single straightforward list of rental products)
  const tableRows: any[] = [];
  let serialNo = 1;

  const allBillItems = (bill.items && bill.items.length > 0)
    ? bill.items
    : (bill.branches || []).flatMap((b) => b.items || []);
  for (const item of allBillItems) {
    const isNote = item.entryType === "note" || (!item.productId && (item.text || (item.itemName && !item.quantity)));
    if (isNote) {
      const noteContent = (item.text || item.itemName || "").trim();
      if (noteContent) {
        tableRows.push([
          {
            content: noteContent,
            colSpan: 7,
            styles: {
              fontStyle: "bold",
              fillColor: [248, 250, 252],
              textColor: [30, 41, 59],
              halign: "left",
              cellPadding: 2,
            },
          },
        ]);
      }
      continue;
    }

    let itemDesc = item.itemName;
    if (item.deliveryLocation) {
      itemDesc += `\nLoc: ${item.deliveryLocation}`;
    }
    // Sent / returned counts are for the godown, not the customer: they stay off the bill.
    tableRows.push([
      serialNo++,
      itemDesc,
      item.sizeSpec || "-",
      item.quantity,
      item.days || 1,
      Number(item.unitPrice).toFixed(2),
      Number(item.amount).toLocaleString("en-IN", { minimumFractionDigits: 2 }),
    ]);
  }

  // Summary Rows
  if (bill.transportCharges > 0) {
    tableRows.push([
      { content: "Add : To and Fro Transportation", colSpan: 6, styles: { halign: "right" } },
      Number(bill.transportCharges).toLocaleString("en-IN", { minimumFractionDigits: 2 }),
    ]);
  }
  if (bill.loadingCharges > 0) {
    tableRows.push([
      { content: "Add : Loading / Unloading Charges", colSpan: 6, styles: { halign: "right" } },
      Number(bill.loadingCharges).toLocaleString("en-IN", { minimumFractionDigits: 2 }),
    ]);
  }
  if (bill.laborCharges > 0) {
    tableRows.push([
      { content: "Add : Labour / Setup Charges", colSpan: 6, styles: { halign: "right" } },
      Number(bill.laborCharges).toLocaleString("en-IN", { minimumFractionDigits: 2 }),
    ]);
  }
  // Charges named by staff (e.g. "Generator rent"); older bills show one "Other charges" line
  for (const c of otherChargeLines(bill)) {
    tableRows.push([
      { content: `Add : ${c.label}`, colSpan: 6, styles: { halign: "right" } },
      c.amount.toLocaleString("en-IN", { minimumFractionDigits: 2 }),
    ]);
  }
  if (bill.discountAmount > 0) {
    tableRows.push([
      { content: "Less : Discount", colSpan: 6, styles: { halign: "right" } },
      `-${Number(bill.discountAmount).toLocaleString("en-IN", { minimumFractionDigits: 2 })}`,
    ]);
  }
  if (isGst && bill.cgstAmount > 0) {
    tableRows.push([
      {
        content: `Add : CGST (${bill.cgstRate}%)`,
        colSpan: 6,
        styles: { halign: "right" },
      },
      Number(bill.cgstAmount).toLocaleString("en-IN", { minimumFractionDigits: 2 }),
    ]);
    tableRows.push([
      {
        content: `Add : SGST (${bill.sgstRate}%)`,
        colSpan: 6,
        styles: { halign: "right" },
      },
      Number(bill.sgstAmount).toLocaleString("en-IN", { minimumFractionDigits: 2 }),
    ]);
  }
  if (isGst && bill.igstAmount > 0) {
    tableRows.push([
      {
        content: `Add : IGST (${bill.igstRate}%)`,
        colSpan: 6,
        styles: { halign: "right" },
      },
      Number(bill.igstAmount).toLocaleString("en-IN", { minimumFractionDigits: 2 }),
    ]);
  }

  // Additional Rental Days Charges
  if ((bill.additionalRentalCharges || 0) > 0) {
    const daysLabel = bill.additionalRentalDays
      ? ` (${bill.additionalRentalDays} Additional Chargeable Days)`
      : " (Additional Days)";
    tableRows.push([
      {
        content: `Add : Additional Rental Days Charges${daysLabel}`,
        colSpan: 6,
        styles: { halign: "right", fontStyle: "bold" },
      },
      Number(bill.additionalRentalCharges).toLocaleString("en-IN", { minimumFractionDigits: 2 }),
    ]);
  }

  // Damaged Goods Charges
  if ((bill.approvedDamageCharges || 0) > 0) {
    const damagedCount = bill.totalDamaged ? ` (${bill.totalDamaged} Damaged Items)` : "";
    tableRows.push([
      {
        content: `Add : Damaged Goods Charges${damagedCount}`,
        colSpan: 6,
        styles: { halign: "right", fontStyle: "bold", textColor: [180, 20, 20] },
      },
      Number(bill.approvedDamageCharges).toLocaleString("en-IN", { minimumFractionDigits: 2 }),
    ]);
  }

  // Missing Goods Charges
  if ((bill.approvedMissingCharges || 0) > 0) {
    const missingCount = bill.totalMissing ? ` (${bill.totalMissing} Missing Items)` : "";
    tableRows.push([
      {
        content: `Add : Missing Goods Charges${missingCount}`,
        colSpan: 6,
        styles: { halign: "right", fontStyle: "bold", textColor: [180, 20, 20] },
      },
      Number(bill.approvedMissingCharges).toLocaleString("en-IN", { minimumFractionDigits: 2 }),
    ]);
  }

  // Late Return Fee Charges
  if ((bill.lateFeeCharges || 0) > 0) {
    tableRows.push([
      {
        content: "Add : Late Return Fee Charges",
        colSpan: 6,
        styles: { halign: "right", fontStyle: "bold" },
      },
      Number(bill.lateFeeCharges).toLocaleString("en-IN", { minimumFractionDigits: 2 }),
    ]);
  }

  // Grand Total Row
  tableRows.push([
    {
      content: "Grand Total  `",
      colSpan: 6,
      styles: { halign: "right", fontStyle: "bold", fontSize: 9.5 },
    },
    {
      content: Number(bill.grandTotal).toLocaleString("en-IN", { minimumFractionDigits: 2 }),
      styles: { fontStyle: "bold", fontSize: 9.5 },
    },
  ]);

  if ((bill.advancePaid || 0) > 0) {
    tableRows.push([
      {
        content: "Less : Advance Received",
        colSpan: 6,
        styles: { halign: "right", fontStyle: "bold" },
      },
      `-${Number(bill.advancePaid).toLocaleString("en-IN", { minimumFractionDigits: 2 })}`,
    ]);
  }
  if ((bill.amountPaid || 0) > 0) {
    tableRows.push([
      {
        content: "Less : Other Payments Received",
        colSpan: 6,
        styles: { halign: "right", fontStyle: "bold" },
      },
      `-${Number(bill.amountPaid).toLocaleString("en-IN", { minimumFractionDigits: 2 })}`,
    ]);
  }
  if ((bill.advancePaid || 0) > 0 || (bill.amountPaid || 0) > 0) {
    tableRows.push([
      {
        content: "Net Balance Due  `",
        colSpan: 6,
        styles: { halign: "right", fontStyle: "bold", fontSize: 9.5, textColor: [180, 20, 20] },
      },
      {
        content: Number(bill.balanceDue ?? bill.grandTotal).toLocaleString("en-IN", { minimumFractionDigits: 2 }),
        styles: { fontStyle: "bold", fontSize: 9.5, textColor: [180, 20, 20] },
      },
    ]);
  }

  autoTable(doc, {
    startY: curY,
    margin: { left: margin, right: margin },
    tableWidth: contentWidth,
    head: [["S.N.", "Description of Goods", "Size", "Qty/\nSqFt", "Days", "Price", "Amount ( ` )"]],
    body: tableRows,
    theme: "plain",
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
  });

  const finalY = (doc as any).lastAutoTable.finalY || curY + 80;

  // Amount in Words
  let footerY = Math.max(finalY + 2, pageHeight - margin - 42);
  doc.line(margin, footerY, pageWidth - margin, footerY);
  doc.setFont("helvetica", "normal");
  doc.setFontSize(8.5);
  const wordsText = bill.amountInWords || numberToIndianWords(bill.grandTotal);
  doc.text(wordsText, margin + 3, footerY + 5);

  footerY += 8;
  doc.line(margin, footerY, pageWidth - margin, footerY);

  // Footer: Bank details (Left) & Authorised Signatory (Right)
  const bankDetailsY = footerY + 4;
  doc.setFont("helvetica", "bold");
  doc.setFontSize(8.5);
  doc.text("Bank Details:", margin + 3, bankDetailsY);
  doc.setFont("helvetica", "normal");
  doc.text(`A/c. No.    : ${comp.bankAccountNo || "510909010078513"}`, margin + 3, bankDetailsY + 4.5);
  doc.text(
    `Bank Name: ${comp.bankName || "City Union Bank"}, ${comp.bankBranch || "Vellore Branch"}`,
    margin + 3,
    bankDetailsY + 9
  );
  doc.text(`IFSC Code  : ${comp.bankIfsc || "CIUB0000065"}`, margin + 3, bankDetailsY + 13.5);

  const rawNotesList = (bill.notesList && bill.notesList.length > 0)
    ? bill.notesList
    : bill.notes && bill.notes.trim()
    ? bill.notes.trim().split("\n").filter(Boolean)
    : [];

  if (rawNotesList.length > 0) {
    doc.setFont("helvetica", "bold");
    doc.setFontSize(8);
    doc.text("Notes / Special Instructions:", margin + 3, bankDetailsY + 18);
    doc.setFont("helvetica", "normal");
    const formattedNotes = rawNotesList.map((n) => `• ${n.replace(/^[•\-\*]\s*/, "")}`).join("\n");
    const noteLines = doc.splitTextToSize(formattedNotes, contentWidth / 2 - 5);
    doc.text(noteLines, margin + 3, bankDetailsY + 22);
  } else {
    doc.setFont("helvetica", "normal");
    doc.text("Terms and Conditions:", margin + 3, bankDetailsY + 19);
    doc.text("Subject to Vellore Jurisdiction.", margin + 3, bankDetailsY + 23);
  }

  // Right side: Company signature
  const signX = pageWidth - margin - 5;
  doc.setFont("helvetica", "normal");
  doc.text(`for ${companyName}`, signX, bankDetailsY + 2, { align: "right" });
  doc.setFont("helvetica", "normal");
  doc.text(comp.authorizedSignatoryTitle || "Authorised Signatory", signX, bankDetailsY + 23, {
    align: "right",
  });

  return doc;
}

/**
 * Generates Quotation PDF
 */
export function generateQuotationPDF(quote: Quotation): jsPDF {
  const doc = new jsPDF({ orientation: "portrait", unit: "mm", format: "a4" });
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const margin = 12;
  const contentWidth = pageWidth - 2 * margin;

  const comp = quote.companySnapshot || {};

  doc.setDrawColor(60, 60, 60);
  doc.setLineWidth(0.3);
  doc.rect(margin, margin, contentWidth, pageHeight - 2 * margin);

  doc.setFont("helvetica", "normal");
  doc.setFontSize(8.5);
  doc.text("Rental Quotation", pageWidth - margin - 3, margin + 5, { align: "right" });

  doc.setFont("helvetica", "bold");
  doc.setFontSize(13);
  doc.text("Q U O T A T I O N", pageWidth / 2, margin + 9, { align: "center" });

  doc.setFontSize(14);
  const companyName = (comp.name || "TAMILNADU SUPPLIERS").toUpperCase();
  doc.text(companyName, pageWidth / 2, margin + 15, { align: "center" });

  doc.setFont("helvetica", "normal");
  doc.setFontSize(8.5);
  doc.text(comp.address || "Vellore, Tamil Nadu - 632012.", pageWidth / 2, margin + 19, {
    align: "center",
  });
  doc.text(`Mob. : ${comp.phone || "9842345678"}`, pageWidth / 2, margin + 23, { align: "center" });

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
  doc.setFont("helvetica", "bold");
  doc.text("Rental Period", midX, curY + 5);
  doc.setFont("helvetica", "normal");
  doc.text(`: ${quote.rentalStartDate} to ${quote.rentalEndDate} (${quote.rentalDays} days)`, midX + 26, curY + 5);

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
  let customerDetails = quote.customerAddress || "Vellore";
  if (quote.deliveryLocation && quote.deliveryLocation !== quote.placeOfSupply) {
    customerDetails = `Dept / Loc: ${quote.deliveryLocation} | ${customerDetails}`;
  }
  if (quote.eventName) {
    customerDetails = `Event: ${quote.eventName} | ${customerDetails}`;
  }
  const custLines = doc.splitTextToSize(customerDetails, contentWidth - 10);
  doc.text(custLines, margin + 3, curY + 13);
  doc.text(`Contact: ${quote.customerPhone}`, margin + 3, curY + 18);

  curY += 21;
  doc.line(margin, curY, pageWidth - margin, curY);

  // Items (Single straightforward list of rental products)
  const tableRows: any[] = [];
  let serialNo = 1;

  const allQuoteItems = (quote.items && quote.items.length > 0)
    ? quote.items
    : (quote.branches || []).flatMap((b) => b.items || []);
  for (const item of allQuoteItems) {
    const isNote = item.entryType === "note" || (!item.productId && (item.text || (item.itemName && !item.quantity)));
    if (isNote) {
      const noteContent = (item.text || item.itemName || "").trim();
      if (noteContent) {
        tableRows.push([
          {
            content: noteContent,
            colSpan: 7,
            styles: {
              fontStyle: "bold",
              fillColor: [248, 250, 252],
              textColor: [30, 41, 59],
              halign: "left",
              cellPadding: 2,
            },
          },
        ]);
      }
      continue;
    }

    let itemDesc = item.itemName;
    if (item.deliveryLocation) {
      itemDesc += `\nLoc: ${item.deliveryLocation}`;
    }
    tableRows.push([
      serialNo++,
      itemDesc,
      item.sizeSpec || "-",
      item.quantity,
      item.days || 1,
      Number(item.unitPrice).toFixed(2),
      Number(item.amount).toLocaleString("en-IN", { minimumFractionDigits: 2 }),
    ]);
  }

  // Summary charges
  if (quote.transportCharges > 0) {
    tableRows.push([
      { content: "Add : Transportation", colSpan: 6, styles: { halign: "right" } },
      Number(quote.transportCharges).toLocaleString("en-IN", { minimumFractionDigits: 2 }),
    ]);
  }
  if (quote.loadingCharges > 0) {
    tableRows.push([
      { content: "Add : Loading / Unloading Charges", colSpan: 6, styles: { halign: "right" } },
      Number(quote.loadingCharges).toLocaleString("en-IN", { minimumFractionDigits: 2 }),
    ]);
  }
  const money = (n: number) => Number(n || 0).toLocaleString("en-IN", { minimumFractionDigits: 2 });
  const sumRow = (label: string, value: string) =>
    tableRows.push([{ content: label, colSpan: 6, styles: { halign: "right" } }, value]);
  if ((quote.laborCharges || 0) > 0) sumRow("Add : Labour / Setup Charges", money(quote.laborCharges));
  for (const c of otherChargeLines(quote)) sumRow(`Add : ${c.label}`, money(c.amount));
  if ((quote.discountAmount || 0) > 0) sumRow("Less : Discount", `-${money(quote.discountAmount)}`);
  if (isGstRegistered(quote.taxType)) {
    if ((quote.cgstAmount || 0) > 0) sumRow(`Add : CGST (${quote.cgstRate}%)`, money(quote.cgstAmount));
    if ((quote.sgstAmount || 0) > 0) sumRow(`Add : SGST (${quote.sgstRate}%)`, money(quote.sgstAmount));
    if ((quote.igstAmount || 0) > 0) sumRow(`Add : IGST (${quote.igstRate}%)`, money(quote.igstAmount));
  }
  if (quote.grandTotal > 0) {
    tableRows.push([
      {
        content: "Quoted Total  `",
        colSpan: 6,
        styles: { halign: "right", fontStyle: "bold", fontSize: 9.5 },
      },
      {
        content: Number(quote.grandTotal).toLocaleString("en-IN", { minimumFractionDigits: 2 }),
        styles: { fontStyle: "bold", fontSize: 9.5 },
      },
    ]);
  }

  autoTable(doc, {
    startY: curY,
    margin: { left: margin, right: margin },
    tableWidth: contentWidth,
    head: [["S.N.", "Description of Goods", "Size", "Qty/\nSqFt", "Days", "Price", "Amount ( ` )"]],
    body: tableRows,
    theme: "plain",
    styles: { fontSize: 8.5, cellPadding: 1.6, lineColor: [100, 100, 100], lineWidth: 0.1 },
    headStyles: { fillColor: [248, 248, 248], fontStyle: "bold" },
  });

  const finalY = (doc as any).lastAutoTable.finalY || curY + 60;
  let footerY = Math.max(finalY + 4, pageHeight - margin - 35);
  doc.line(margin, footerY, pageWidth - margin, footerY);

  doc.setFont("helvetica", "bold");
  doc.text(`Advance Required: ₹ ${Number(quote.advanceRequired).toLocaleString("en-IN")}`, margin + 3, footerY + 5);
  doc.text(`Security Deposit: ₹ ${Number(quote.securityDepositRequired).toLocaleString("en-IN")}`, margin + 65, footerY + 5);

  doc.setFont("helvetica", "normal");
  doc.text(quote.amountInWords || numberToIndianWords(quote.grandTotal), margin + 3, footerY + 10);

  doc.line(margin, footerY + 13, pageWidth - margin, footerY + 13);
  const rawQuoteNotesList = (quote.notesList && quote.notesList.length > 0)
    ? quote.notesList
    : quote.notes && quote.notes.trim()
    ? quote.notes.trim().split("\n").filter(Boolean)
    : [];

  if (rawQuoteNotesList.length > 0) {
    doc.setFont("helvetica", "bold");
    doc.setFontSize(8);
    doc.text("Notes / Special Instructions:", margin + 3, footerY + 17);
    doc.setFont("helvetica", "normal");
    const formattedNotes = rawQuoteNotesList.map((n) => `• ${n.replace(/^[•\-\*]\s*/, "")}`).join("\n");
    const noteLines = doc.splitTextToSize(formattedNotes, contentWidth / 2 - 5);
    doc.text(noteLines, margin + 3, footerY + 21);
  } else {
    doc.text("Terms: 1. Quotation valid for 7 days. 2. Advance mandatory for reservation.", margin + 3, footerY + 18);
  }
  doc.text(`for ${companyName}`, pageWidth - margin - 5, footerY + 18, { align: "right" });
  doc.text("Authorised Signatory", pageWidth - margin - 5, footerY + 28, { align: "right" });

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
  /** productId -> hall / room the item goes to */
  hallByProduct?: Record<string, string>;
}

/** Gate pass details taken from the bill it belongs to. */
export function gatePassInfoFromBill(bill: Bill | null | undefined): GatePassPrintInfo {
  if (!bill) return {};
  const hallByProduct: Record<string, string> = {};
  for (const branch of bill.branches || []) {
    for (const it of branch.items || []) {
      const hall = String((it as { deliveryLocation?: string | null }).deliveryLocation || "").trim();
      if (!it.productId || !hall || hall === (bill.placeOfSupply || "").trim()) continue;
      const prev = hallByProduct[it.productId];
      hallByProduct[it.productId] = prev && !prev.split(", ").includes(hall) ? `${prev}, ${hall}` : prev || hall;
    }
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
  doc.text((comp.name || comp.displayName || "TAMILNADU SUPPLIERS").toUpperCase(), pageWidth / 2, margin + 22, { align: "center" });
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
  const showHall = items.some((it) => halls[it.productId]);
  const totalQty = items.reduce((sum, it) => sum + Number(it.quantityDispatched || 0), 0);

  const head = ["No.", "Item", "Size", ...(showHall ? ["Hall / room"] : []), "Qty", "Loaded", "Received"];
  const body = items.map((it, idx) => [
    String(idx + 1),
    it.itemName || "",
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
