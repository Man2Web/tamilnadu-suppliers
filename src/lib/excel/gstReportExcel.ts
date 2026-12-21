// ============================================================================
// GST report as an Excel file for the CA: summary (GSTR-3B), B2B bills,
// B2C totals, HSN/SAC summary, input credit and GST paid. Amounts are numbers
// (not text) so the CA can add them up in Excel.
// ============================================================================

import * as XLSX from "xlsx";
import type { GstReport } from "@/lib/books/reports";

/** 2026-12-05 → 05/12/2026 (the date format the GST portal uses). */
const ddmmyyyy = (d: string) => (d && d.length >= 10 ? `${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(0, 4)}` : d);

export function gstReportFileName(report: GstReport): string {
  const name = (report.company?.name || "company").replace(/[^A-Za-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "company";
  return `GST-report-${name}-${report.month.key}.xlsx`;
}

export function buildGstReportWorkbook(report: GstReport): Buffer {
  const wb = XLSX.utils.book_new();
  const add = (name: string, rows: unknown[][], widths: number[]) => {
    const ws = XLSX.utils.aoa_to_sheet(rows);
    ws["!cols"] = widths.map((w) => ({ wch: w }));
    XLSX.utils.book_append_sheet(wb, ws, name);
  };
  const c = report.company;
  const s = report.summary;

  add(
    "Summary",
    [
      [c ? `GST report – ${c.name}` : "GST report", report.month.label],
      ["Company", c ? c.legalName || c.name : "No GST company"],
      ["GSTIN", c?.gstin || ""],
      ["State", c?.state || ""],
      ["SAC code", c?.sacCode || "Not added – add it in Companies"],
      [],
      ["GSTR-3B summary", "Amount (₹)"],
      ["Value of sales before GST", report.hsnTotals.taxable],
      ["CGST collected", s.collected.cgst],
      ["SGST collected", s.collected.sgst],
      ["IGST collected", s.collected.igst],
      ["GST collected on sales", s.collected.tax],
      ["Input credit: GST on purchases (vendor GSTIN given)", s.inputFromPurchases],
      ["Input credit: GST on expenses (vendor GSTIN given)", s.inputFromExpenses],
      ["GST already paid to government (recorded this month)", s.paidToGovernment],
      ["GST to pay", s.toPay],
      ["Extra credit carried to next month", s.extraCredit],
      [],
      ["Damage and missing charges (no GST added – ask your CA)", report.damage.total],
      ["Bills with damage charges", report.damage.billCount],
      [],
      ["Notes"],
      ["Bills that are drafts or cancelled are not counted. Extra days rent and late fees are counted in the month of the bill date."],
      ...(s.sharedAcrossCompanies ? [["Input credit (GST on purchases and expenses) and GST paid are for all companies together."]] : []),
    ],
    [58, 18]
  );

  add(
    "B2B",
    [
      ["Bill no.", "Bill date", "Customer", "Customer GSTIN", "Place of supply", "GST rate %", "Taxable value", "CGST", "SGST", "IGST", "Damage charges (no GST)", "Bill total"],
      ...report.b2b.map((r) => [
        r.billNumber,
        ddmmyyyy(r.billDate),
        r.customerName,
        r.customerGstin,
        r.placeOfSupply,
        r.rate,
        r.taxable,
        r.cgst,
        r.sgst,
        r.igst,
        r.damage,
        r.total,
      ]),
      ...(report.b2b.length
        ? [["Total", `${report.b2bTotals.billCount} bills`, "", "", "", "", report.b2bTotals.taxable, report.b2bTotals.cgst, report.b2bTotals.sgst, report.b2bTotals.igst, report.b2bTotals.damage, report.b2bTotals.total]]
        : [["No bills with a customer GSTIN this month"]]),
    ],
    [18, 12, 28, 18, 18, 10, 14, 12, 12, 12, 16, 14]
  );

  add(
    "B2C",
    [
      ["Place of supply", "GST rate %", "Bills", "Taxable value", "CGST", "SGST", "IGST", "Total GST"],
      ...report.b2c.map((r) => [r.placeOfSupply, r.rate, r.billCount, r.taxable, r.cgst, r.sgst, r.igst, r.tax]),
      ...(report.b2c.length
        ? [["Total", "", report.b2cTotals.billCount, report.b2cTotals.taxable, report.b2cTotals.cgst, report.b2cTotals.sgst, report.b2cTotals.igst, report.b2cTotals.tax]]
        : [["No bills without a customer GSTIN this month"]]),
    ],
    [22, 10, 8, 14, 12, 12, 12, 12]
  );

  add(
    "HSN-SAC",
    [
      ["SAC code", "Description", "UQC", "GST rate %", "Bills", "Taxable value", "IGST", "CGST", "SGST", "Total GST"],
      ...report.hsn.map((r) => [r.sacCode || "Not added", "Rent of goods (tents, chairs and other items)", "NA", r.rate, r.billCount, r.taxable, r.igst, r.cgst, r.sgst, r.tax]),
      ...(report.hsn.length
        ? [["Total", "", "", "", report.hsnTotals.billCount, report.hsnTotals.taxable, report.hsnTotals.igst, report.hsnTotals.cgst, report.hsnTotals.sgst, report.hsnTotals.tax]]
        : [["No bills this month"]]),
    ],
    [12, 44, 6, 10, 8, 14, 12, 12, 12, 12]
  );

  add(
    "Input credit",
    [
      ["Date", "Type", "Number", "Vendor", "Vendor GSTIN", "Vendor bill no.", "Value before GST", "GST"],
      ...report.inputLines.map((l) => [ddmmyyyy(l.date), l.kind, l.number, l.vendorName, l.vendorGstin, l.vendorInvoice, l.value, l.gst]),
      ...(report.inputLines.length
        ? [["Total", "", "", "", "", "", Math.round(report.inputLines.reduce((t, l) => t + l.value, 0) * 100) / 100, s.inputCredit]]
        : [["No purchases or expenses with a vendor GSTIN this month"]]),
    ],
    [12, 10, 14, 28, 18, 16, 16, 12]
  );

  add(
    "GST paid",
    [
      ["Date", "Expense no.", "Paid to", "Reference", "Amount"],
      ...report.paidLines.map((l) => [ddmmyyyy(l.date), l.number, l.paidTo, l.reference, l.amount]),
      ...(report.paidLines.length ? [["Total", "", "", "", s.paidToGovernment]] : [["No GST paid to government recorded this month"]]),
    ],
    [12, 14, 24, 20, 14]
  );

  return XLSX.write(wb, { type: "buffer", bookType: "xlsx" }) as Buffer;
}
