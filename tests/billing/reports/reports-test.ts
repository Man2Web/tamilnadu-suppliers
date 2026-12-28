// Owner reports (GST, profit and loss, balance sheet, TDS) against hand calculations. Throwaway copy tns_reports only.
import store from "@/lib/db/store";
import booksStore from "@/lib/db/booksStore";
import {
  buildBalanceSheet,
  buildGstReport,
  buildProfitLoss,
  buildTdsReport,
  financialYearPeriod,
  monthPeriod,
} from "@/lib/books/reports";
import { buildGstReportWorkbook, gstReportFileName } from "@/lib/excel/gstReportExcel";
import { gstinCheckDigit } from "@/lib/utils/gstin";
import * as XLSX from "xlsx";

if (!String(process.env.DATABASE_URL).endsWith("/tns_reports")) {
  console.log("REFUSING: not the test copy");
  process.exit(2);
}

let fails = 0;
const r2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;
const near = (a: number, b: number, tol = 0.011) => Math.abs(r2(a) - r2(b)) <= tol;
const check = (name: string, ok: boolean, extra = "") => {
  if (!ok) fails++;
  console.log(`${ok ? "PASS" : "FAIL"} ${name}${extra ? ` ${extra}` : ""}`);
};
const eq = (name: string, got: number, want: number, tol = 0.011) => check(name, near(got, want, tol), `(got ${r2(got)}, want ${r2(want)})`);
const err = async (f: () => Promise<unknown>) => {
  try {
    await f();
    return "";
  } catch (e) {
    return (e as Error).message;
  }
};
const actor = { id: "test", name: "Test Owner", role: "SUPER_ADMIN" };
const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date());
const yesterday = new Date(Date.parse(`${today}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10);
const month = today.slice(0, 7);
const allTime = { from: "2000-01-01", to: today, label: "all" };
const gstin = (stateCode: string, pan: string) => `${stateCode}${pan}1Z${gstinCheckDigit(`${stateCode}${pan}1Z`)}`;
const sb = (store as any).supabase;

async function load() {
  const [bills, companies, expenses, payables, customer, banking] = await Promise.all([
    store.getBills(),
    store.getCompanies(),
    booksStore.getExpenses(),
    booksStore.getPayables(),
    booksStore.getCustomerPayments(),
    booksStore.getBankingData(),
  ]);
  return { bills, companies, expenses, payables, customer, banking };
}

async function reports(companyId: string) {
  const d = await load();
  const bs = (asOn: string) =>
    buildBalanceSheet({
      asOn,
      bills: d.bills,
      payments: d.customer.payments,
      purchases: d.payables.purchases,
      vendorPayments: d.payables.payments,
      expenses: d.expenses,
      accounts: d.banking.accounts,
      lines: d.banking.lines,
    });
  return {
    d,
    gst: buildGstReport({ bills: d.bills, companies: d.companies, expenses: d.expenses, purchases: d.payables.purchases, month, companyId }),
    pl: buildProfitLoss({ bills: d.bills, expenses: d.expenses, purchases: d.payables.purchases, period: allTime }),
    plYesterday: buildProfitLoss({ bills: d.bills, expenses: d.expenses, purchases: d.payables.purchases, period: { ...allTime, to: yesterday } }),
    bsToday: bs(today),
    bsYesterday: bs(yesterday),
    tds: buildTdsReport({ payments: d.customer.payments, period: financialYearPeriod(today), billNumbers: d.customer.billNumbers, companies: d.companies }),
  };
}

let payNo = 0;
async function insertPayment(bill: any, type: string, amount: number, method: string) {
  payNo += 1;
  const { error } = await sb.from("payments").insert({
    payment_number: `TEST-${type}-${Date.now()}-${payNo}`,
    bill_id: bill.id,
    company_id: bill.companyId,
    customer_id: bill.customerId,
    customer_name: bill.customerName,
    payment_type: type,
    amount,
    payment_date: today,
    payment_method: method,
  });
  if (error) throw new Error(`insert ${type}: ${error.message || JSON.stringify(error)}`);
}

/** Bill fields from its payments again (what recordPayment / reversePayment do after a payment). */
async function resync(id: string, extra: Record<string, number> = {}) {
  const bill = (await store.getBill(id))!;
  Object.assign(bill, extra);
  store.recalculateBillFinancials(bill, await store.getPayments(id));
  await store.updateBill(
    id,
    {
      ...extra,
      originalGrandTotal: bill.originalGrandTotal,
      amountPaid: bill.amountPaid,
      advancePaid: bill.advancePaid,
      securityDepositHeld: bill.securityDepositHeld,
      balanceDue: bill.balanceDue,
      customerCredit: bill.customerCredit,
      paymentStatus: bill.paymentStatus,
      grandTotal: bill.grandTotal,
      amountInWords: bill.amountInWords,
    } as any,
    actor
  );
  return (await store.getBill(id))!;
}

(async () => {
  try {
    // ------------------------------------------------------------------ SAC code on the company
    const company = (await store.getCompanies()).find((c: any) => c.isActive !== false && c.gstType === "GST")!;
    check("a GST company exists", !!company);
    const bad = await err(() => store.updateCompany(company.id, { sacCode: "12ab" } as any, "SUPER_ADMIN"));
    check("bad SAC code refused", /4 to 8 numbers/.test(bad), bad);
    const before0 = await reports(company.id);
    check("GST report asks for the SAC code when it is empty", before0.gst.sacMissing === !String(company.sacCode || "").trim());
    await store.updateCompany(company.id, { sacCode: " 9973 19 " } as any, "SUPER_ADMIN");
    const savedCompany = (await store.getCompany(company.id))!;
    check("SAC code saved without spaces", savedCompany.sacCode === "997319", String(savedCompany.sacCode));

    const before = await reports(company.id);
    check("SAC code shown in the GST report", before.gst.company?.sacCode === "997319" && !before.gst.sacMissing);

    // ------------------------------------------------------------------ Bills
    const [pA, pB] = (await store.getProducts()).filter((p: any) => p.isActive !== false && Number(p.availableQuantity) >= 20);
    const phone = () => "9" + String(Date.now() + Math.floor(Math.random() * 1e6)).slice(-9);
    const make = async (name: string, extra: Record<string, unknown>) => {
      const b = await store.createBill({
        companyId: company.id,
        customerName: name,
        customerPhone: phone(),
        rentalStartDate: today,
        rentalEndDate: today,
        documentLines: [
          { entryType: "product", productId: pA.id, itemName: pA.name, quantity: 10, unitPrice: 7.5 },
          { entryType: "product", productId: pB.id, itemName: pB.name, quantity: 3, unitPrice: 33 },
        ],
        actor,
        ...extra,
      });
      return (await store.getBill(b.id))!;
    };
    const gA = gstin("33", "ABCDE1234F");
    const gD = gstin("32", "PQRSA6789K");
    const A = await make("Report B2B Same", { customerGstin: gA, transportCharges: 300, discountAmount: 50 });
    const B = await make("Report B2C Same", { laborCharges: 125.5 });
    const C = await make("Report B2C Other", { supplyState: "Karnataka", loadingCharges: 80 });
    const D = await make("Report B2B Other", { customerGstin: gD, supplyState: "Kerala" });
    const E = await make("Report Yesterday", { billDate: yesterday });
    const days = Number(A.rentalDuration || A.rentalDays) || 1;
    const items = (10 * 7.5 + 3 * 33) * days;
    const hand = (taxable: number, inter: boolean) => {
      const cg = inter ? 0 : r2((taxable * 9) / 100);
      const ig = inter ? r2((taxable * 18) / 100) : 0;
      return { taxable, cgst: cg, sgst: cg, igst: ig, tax: r2(cg * 2 + ig), total: Math.round(taxable + cg * 2 + ig) };
    };
    const hA = hand(items + 300 - 50, false);
    const hB = hand(items + 125.5, false);
    const hC = hand(items + 80, true);
    const hD0 = hand(items, true);
    const hE = hand(items, false);
    eq("bill A taxable = items + transport - discount", A.taxableAmount, hA.taxable);
    eq("bill A CGST 9%", A.cgstAmount, hA.cgst);
    eq("bill A total rounded to the rupee", A.grandTotal, hA.total);
    eq("bill C IGST 18% (other state)", C.igstAmount, hC.igst);
    check("bill E dated yesterday", String(E.billDate).slice(0, 10) === yesterday, String(E.billDate));

    // D: extra days rent 200, late fee 100 (GST 18% on both, IGST), damage 300 + missing 50 (no GST)
    const D2 = await resync(D.id, { additionalRentalCharges: 200, lateFeeCharges: 100, approvedDamageCharges: 300, approvedMissingCharges: 50 });
    const dExtraGst = r2(300 * 0.18);
    const hD = { taxable: hD0.taxable + 300, igst: r2(hD0.igst + dExtraGst), cgst: 0, sgst: 0, tax: r2(hD0.igst + dExtraGst), total: r2(hD0.total + 300 + dExtraGst + 350) };
    eq("bill D total = original + extra rent + its GST + damage", D2.grandTotal, hD.total);

    // ------------------------------------------------------------------ Payments
    // A: deposit 500 cash, rent 400 cash (part paid)
    await store.recordPayment({ billId: A.id, paymentType: "SECURITY_DEPOSIT", amount: 500, paymentMethod: "CASH", actor });
    await store.recordPayment({ billId: A.id, paymentType: "RENTAL_PAYMENT", amount: 400, paymentMethod: "CASH", actor });
    // B: paid 200 more than the bill by UPI, then 150 given back in cash (REFUND row put straight into the table)
    await insertPayment(B, "RENTAL_PAYMENT", hB.total + 200, "UPI");
    await resync(B.id);
    await insertPayment(B, "REFUND", 150, "CASH");
    const B2 = await resync(B.id);
    eq("bill B: customer's extra paid after giving 150 back", Number(B2.customerCredit), 50);
    // C: company customer cut 2% TDS on the value before GST, paid the rest by UPI (TDS row straight into the table)
    const tdsC = r2(hC.taxable * 0.02);
    await insertPayment(C, "RENTAL_PAYMENT", r2(hC.total - tdsC), "UPI");
    await insertPayment(C, "TDS", tdsC, "TDS");
    const C2 = await resync(C.id);
    eq("bill C settled by payment + TDS", Number(C2.balanceDue), 0);
    // E (made yesterday): 100 paid today
    await store.recordPayment({ billId: E.id, paymentType: "RENTAL_PAYMENT", amount: 100, paymentMethod: "CASH", actor });

    // ------------------------------------------------------------------ Purchases, vendor payment, expenses
    const vg = gstin("33", "VENDR1234Q");
    const { error: pe1 } = await sb.from("purchases").insert({
      purchase_number: `PT-${Date.now()}-1`, vendor_name: "Report Vendor GST", vendor_gstin: vg, purchase_date: today,
      items: [], subtotal: 1000, gst_amount: 180, other_charges: 20, total_amount: 1200,
    });
    const { error: pe2 } = await sb.from("purchases").insert({
      purchase_number: `PT-${Date.now()}-2`, vendor_name: "Report Vendor Plain", vendor_gstin: null, purchase_date: today,
      items: [], subtotal: 500, gst_amount: 90, other_charges: 0, total_amount: 590,
    });
    check("purchases saved", !pe1 && !pe2, JSON.stringify(pe1 || pe2 || ""));
    await booksStore.createVendorPayment({ vendorName: "Report Vendor GST", amount: 600, paidThrough: "CASH", paymentDate: today });
    await booksStore.createExpense({ category: "FUEL", amount: 1180, gstAmount: 180, vendorGstin: vg, paidThrough: "CASH", expenseDate: today, paidTo: "Pump" });
    await booksStore.createExpense({ category: "FOOD", amount: 236, gstAmount: 36, paidThrough: "CASH", expenseDate: today });
    await booksStore.createExpense({ category: "GST_PAID", amount: 500, paidThrough: "BANK_TRANSFER", expenseDate: today, paidTo: "GST portal" });

    const after = await reports(company.id);
    const g0 = before.gst;
    const g1 = after.gst;

    // ------------------------------------------------------------------ GST report
    const row = (id: string) => g1.b2b.find((r) => r.billId === id);
    const rA = row(A.id);
    const rD = row(D.id);
    check("B2B: bills with a GSTIN listed, without GSTIN not", !!rA && !!rD && !row(B.id) && !row(C.id) && !row(E.id));
    if (rA) {
      eq("B2B A taxable", rA.taxable, hA.taxable);
      eq("B2B A CGST", rA.cgst, hA.cgst);
      eq("B2B A SGST", rA.sgst, hA.sgst);
      eq("B2B A IGST 0", rA.igst, 0);
      check("B2B A GSTIN and place of supply", rA.customerGstin === gA && rA.placeOfSupply === (company.state || "Tamil Nadu"), `${rA.customerGstin} ${rA.placeOfSupply}`);
      eq("B2B A total", rA.total, hA.total);
    }
    if (rD) {
      eq("B2B D taxable includes extra days rent and late fee", rD.taxable, hD.taxable);
      eq("B2B D IGST includes GST on extra rent", rD.igst, hD.igst);
      eq("B2B D CGST 0 (other state)", rD.cgst, 0);
      check("B2B D place of supply Kerala", rD.placeOfSupply === "Kerala");
      eq("B2B D damage (no GST)", rD.damage, 350);
      eq("B2B D bill total", rD.total, hD.total);
    }
    const b2c = (rows: typeof g1.b2c, state: string) => rows.find((r) => r.placeOfSupply === state && r.rate === 18);
    const kar0 = b2c(g0.b2c, "Karnataka");
    const kar1 = b2c(g1.b2c, "Karnataka");
    eq("B2C Karnataka 18%: taxable grows by bill C", (kar1?.taxable || 0) - (kar0?.taxable || 0), hC.taxable);
    eq("B2C Karnataka 18%: IGST grows by bill C", (kar1?.igst || 0) - (kar0?.igst || 0), hC.igst);
    const home = company.state || "Tamil Nadu";
    const tn0 = b2c(g0.b2c, home);
    const tn1 = b2c(g1.b2c, home);
    const eInMonth = yesterday.slice(0, 7) === month;
    const tnTax = hB.taxable + (eInMonth ? hE.taxable : 0);
    eq(`B2C ${home} 18%: taxable grows by bill B${eInMonth ? " and E" : ""}`, (tn1?.taxable || 0) - (tn0?.taxable || 0), tnTax);
    eq(`B2C ${home} 18%: CGST grows`, (tn1?.cgst || 0) - (tn0?.cgst || 0), hB.cgst + (eInMonth ? hE.cgst : 0));
    const myBills = [hA, hB, hC, hD, ...(eInMonth ? [hE] : [])];
    const sumOf = (f: (h: any) => number) => r2(myBills.reduce((s, h) => s + f(h), 0));
    const h18_0 = g0.hsn.find((r) => r.rate === 18);
    const h18_1 = g1.hsn.find((r) => r.rate === 18)!;
    eq("HSN 18%: taxable grows by all new bills", h18_1.taxable - (h18_0?.taxable || 0), sumOf((h) => h.taxable));
    eq("HSN 18%: GST grows by all new bills", h18_1.tax - (h18_0?.tax || 0), sumOf((h) => h.tax));
    check("HSN line carries the SAC code", h18_1.sacCode === "997319");
    eq("HSN total = B2B + B2C (taxable)", g1.hsnTotals.taxable, g1.b2bTotals.taxable + g1.b2cTotals.taxable);
    eq("HSN total = B2B + B2C (GST)", g1.hsnTotals.tax, g1.b2bTotals.tax + g1.b2cTotals.tax);
    const s0 = g0.summary;
    const s1 = g1.summary;
    eq("3B: GST collected grows by the new bills' GST", s1.collected.tax - s0.collected.tax, sumOf((h) => h.tax));
    eq("3B: GST collected = HSN GST", s1.collected.tax, g1.hsnTotals.tax);
    eq("3B: input credit from purchases (GSTIN only)", s1.inputFromPurchases - s0.inputFromPurchases, 180);
    eq("3B: input credit from expenses (GSTIN only)", s1.inputFromExpenses - s0.inputFromExpenses, 180);
    eq("3B: GST paid to government", s1.paidToGovernment - s0.paidToGovernment, 500);
    eq("3B: balance = collected - input - paid", s1.balance, s1.collected.tax - s1.inputCredit - s1.paidToGovernment);
    check("3B: to pay never negative, extra credit instead", s1.toPay >= 0 && s1.extraCredit >= 0 && (s1.toPay === 0 || s1.extraCredit === 0));
    eq("3B: to pay - extra credit = balance", s1.toPay - s1.extraCredit, s1.balance);
    eq("Damage charges listed apart (no GST)", g1.damage.total - g0.damage.total, 350);
    check("Damage bill count", g1.damage.billCount - g0.damage.billCount === 1);
    // Only GST companies; month bounds
    const other = buildGstReport({ bills: after.d.bills, companies: after.d.companies, expenses: after.d.expenses, purchases: after.d.payables.purchases, month: "2001-01", companyId: company.id });
    check("A month with no bills is empty", other.b2b.length === 0 && other.b2c.length === 0 && other.hsnTotals.tax === 0);
    const nonGst = buildGstReport({ bills: after.d.bills, companies: after.d.companies.map((c: any) => ({ ...c, gstType: "NON_GST" })), expenses: [], purchases: [], month });
    check("No GST company: no report", nonGst.company === null && nonGst.b2b.length === 0);
    check("Month period", JSON.stringify(monthPeriod("2027-02")) === JSON.stringify({ from: "2027-02-01", to: "2027-02-28", label: "February 2027" }));

    // Excel for the CA
    const file = buildGstReportWorkbook(g1);
    const wb = XLSX.read(file, { type: "buffer" });
    check("Excel has the six sheets", wb.SheetNames.join(",") === "Summary,B2B,B2C,HSN-SAC,Input credit,GST paid", wb.SheetNames.join(","));
    const b2bRows = XLSX.utils.sheet_to_json<any[]>(wb.Sheets["B2B"], { header: 1 });
    check("Excel B2B: one line per bill + header + total", b2bRows.length === g1.b2b.length + 2, String(b2bRows.length));
    const aLine = b2bRows.find((r) => r[0] === A.billNumber);
    check("Excel B2B: amounts are numbers", !!aLine && typeof aLine[6] === "number" && near(aLine[6], hA.taxable) && near(aLine[7], hA.cgst), JSON.stringify(aLine));
    const sumRows = XLSX.utils.sheet_to_json<any[]>(wb.Sheets["Summary"], { header: 1 });
    const toPayLine = sumRows.find((r) => r[0] === "GST to pay");
    check("Excel summary: GST to pay", !!toPayLine && near(toPayLine[1], s1.toPay), JSON.stringify(toPayLine));
    check("Excel file name", /^GST-report-.+-\d{4}-\d{2}\.xlsx$/.test(gstReportFileName(g1)), gstReportFileName(g1));

    // ------------------------------------------------------------------ Profit and loss (all time, so every change shows)
    const p0 = before.pl;
    const p1 = after.pl;
    const taxableOnly = (h: any) => h.taxable;
    const allNew = [hA, hB, hC, hD0, hE];
    eq("P&L: rent and charges = value before GST of the new bills", p1.income.rent - p0.income.rent, r2(allNew.reduce((s, h) => s + taxableOnly(h), 0)));
    eq("P&L: extra days rent and late fees (no GST)", p1.income.extraRent - p0.income.extraRent, 300);
    eq("P&L: damage and missing charges", p1.income.damage - p0.income.damage, 350);
    const roundNew = r2([hA, hB, hC, hD0, hE].reduce((s, h) => s + (h.total - h.taxable - h.tax), 0));
    eq("P&L: rounding off on bills", p1.income.roundOff - p0.income.roundOff, roundNew);
    const cat = (p: typeof p1, k: string) => p.spending.categories.find((c) => c.key === k)?.amount || 0;
    eq("P&L: fuel without its claimable GST", cat(p1, "FUEL") - cat(p0, "FUEL"), 1000);
    eq("P&L: food keeps GST it cannot claim (no GSTIN)", cat(p1, "FOOD") - cat(p0, "FOOD"), 236);
    check("P&L: GST paid to government is not spending", !p1.spending.categories.some((c) => c.key === "GST_PAID"));
    eq("P&L: stock bought (1000+20 with GSTIN, 590 without)", p1.spending.stock - p0.spending.stock, 1020 + 590);
    const incomeUp = r2(allNew.reduce((s, h) => s + h.taxable, 0) + 300 + 350 + roundNew);
    const spendUp = 1000 + 236 + 1610;
    eq("P&L: profit change = income - spending (hand)", p1.profit - p0.profit, incomeUp - spendUp);
    eq("P&L: profit = income - spending", p1.profit, p1.income.total - p1.spending.total);
    const fyPl = buildProfitLoss({ bills: after.d.bills, expenses: after.d.expenses, purchases: after.d.payables.purchases, period: financialYearPeriod(today) });
    check("P&L for this financial year has the label", /^FY \d{4}–\d{2}$/.test(fyPl.period.label), fyPl.period.label);

    // ------------------------------------------------------------------ Balance sheet
    const b0 = before.bsToday;
    const b1 = after.bsToday;
    for (const b of [b0, b1, after.bsYesterday]) {
      eq(`BS ${b.asOn}: have - owe = owner's money`, b.have.total - b.owe.total, b.ownerMoney);
      eq(`BS ${b.asOn}: have adds up`, b.have.total, b.have.cashAndBank + b.have.toCollect.total + b.have.tdsToClaim.total + b.have.paidToVendorsAhead + b.have.gstCredit);
    }
    eq("BS: money to collect grows (A part paid, D unpaid, E minus 100)", b1.have.toCollect.total - b0.have.toCollect.total, hA.total - 400 + hD.total + hE.total - 100);
    eq("BS: deposits held grow by 500", b1.owe.deposits.total - b0.owe.deposits.total, 500);
    eq("BS: customers' extra paid grows by 50", b1.owe.customerExtra.total - b0.owe.customerExtra.total, 50);
    eq("BS: TDS to claim grows by bill C's TDS", b1.have.tdsToClaim.total - b0.have.tdsToClaim.total, tdsC);
    eq("BS: owed to vendors grows by 1200 - 600 + 590", b1.owe.vendors.total - b0.owe.vendors.total, 1190);
    const cashIn = 500 + 400 + (hB.total + 200) + r2(hC.total - tdsC) + 100;
    const cashOut = 150 + 600 + 1180 + 236 + 500;
    eq("BS: cash and bank change (REFUND out, TDS not money)", b1.have.cashAndBank - b0.have.cashAndBank, cashIn - cashOut);
    const gstNet = (b: typeof b1) => b.owe.gstToPay - b.have.gstCredit;
    eq("BS: GST to pay change = new GST - input credit - paid", gstNet(b1) - gstNet(b0), sumOf((h) => h.tax) + (eInMonth ? 0 : hE.tax) - 360 - 500);
    eq("BS adds up with P&L: owner's money change = profit change", b1.ownerMoney - b0.ownerMoney, p1.profit - p0.profit);
    // As on yesterday: only bill E (made yesterday) and none of today's money
    const y0 = before.bsYesterday;
    const y1 = after.bsYesterday;
    eq("BS yesterday: only bill E to collect, its payment today not counted", y1.have.toCollect.total - y0.have.toCollect.total, hE.total);
    eq("BS yesterday: cash unchanged by today's money", y1.have.cashAndBank - y0.have.cashAndBank, 0);
    eq("BS yesterday: deposits unchanged", y1.owe.deposits.total - y0.owe.deposits.total, 0);
    eq("BS yesterday: TDS unchanged", y1.have.tdsToClaim.total - y0.have.tdsToClaim.total, 0);
    eq("BS yesterday: owner's money change = profit up to yesterday", y1.ownerMoney - y0.ownerMoney, after.plYesterday.profit - before.plYesterday.profit);

    // ------------------------------------------------------------------ TDS report
    const t0 = before.tds;
    const t1 = after.tds;
    const tRow = t1.rows.find((r) => r.billId === C.id);
    check("TDS: one new entry", t1.rows.length - t0.rows.length === 1);
    check("TDS: row has the customer and bill no.", !!tRow && tRow.customerName === "Report B2C Other" && tRow.billNumber === C.billNumber, JSON.stringify(tRow));
    eq("TDS: amount", tRow?.amount || 0, tdsC);
    eq("TDS: total grows", t1.total - t0.total, tdsC);
    const perCustomer = t1.byCustomer.find((c) => c.customerName === "Report B2C Other");
    check("TDS: total per customer", !!perCustomer && perCustomer.count === 1 && near(perCustomer.amount, tdsC));
    check("TDS: money given back (REFUND) is not TDS", !t1.rows.some((r) => r.billId === B.id));
    const lastYear = buildTdsReport({ payments: after.d.customer.payments, period: financialYearPeriod(today, "previous"), billNumbers: after.d.customer.billNumbers });
    check("TDS: last financial year does not have this year's TDS", !lastYear.rows.some((r) => r.billId === C.id));

    // Reversed TDS drops out of the TDS report and the balance sheet
    const tdsPayment = (await store.getPayments(C.id)).find((p: any) => p.paymentType === "TDS")!;
    await sb.from("payments").update({ is_reversed: true }).eq("id", tdsPayment.id);
    const rev = await reports(company.id);
    check("TDS: taken-back TDS is not listed", !rev.tds.rows.some((r) => r.billId === C.id));
    eq("BS: taken-back TDS not to claim", rev.bsToday.have.tdsToClaim.total, b0.have.tdsToClaim.total);

    console.log(fails === 0 ? "ALL PASSED" : `${fails} FAILED`);
    process.exit(fails === 0 ? 0 : 1);
  } catch (e) {
    console.error("CRASH", e);
    process.exit(1);
  }
})();
