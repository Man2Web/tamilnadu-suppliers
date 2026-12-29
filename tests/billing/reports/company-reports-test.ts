// Company-wise reports: two companies, bills, TDS, expenses and purchases for each. Each company's
// Profit and loss, TDS and bills list add up to "All companies"; an old expense with no company counts
// for the main company (and the migration gives it the main company); a wrong companyId is refused;
// GST is unchanged. Throwaway copy tns_company_reports only.
import { execFileSync } from "child_process";
import { NextRequest } from "next/server.js";
import store from "@/lib/db/store";
import booksStore from "@/lib/db/booksStore";
import modulesStore from "@/lib/db/modulesStore";
import { SESSION_COOKIE_NAME, createSessionToken } from "@/lib/auth/session";
import { buildGstReport, buildProfitLoss, financialYearPeriod } from "@/lib/books/reports";
import { mainCompany } from "@/lib/books/companies";
import { gstinCheckDigit } from "@/lib/utils/gstin";
import * as XLSX from "xlsx";

const DB = "tns_company_reports";
if (!String(process.env.DATABASE_URL).endsWith(`/${DB}`)) {
  console.log("REFUSING: not the test copy");
  process.exit(2);
}

const ROOT = process.cwd();
const MIGRATION = `${ROOT}/supabase/migrations/20261223_expense_company.sql`;
const api = `${ROOT}/src/app/api`;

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
const month = today.slice(0, 7);
const gstin = (stateCode: string, pan: string) => `${stateCode}${pan}1Z${gstinCheckDigit(`${stateCode}${pan}1Z`)}`;
const sb = (store as any).supabase;
const psql = (args: string[]) => execFileSync("psql", ["-h", "/tmp", "-v", "ON_ERROR_STOP=1", "-X", "-q", "-d", DB, ...args], { encoding: "utf8" });

let owner = "";
async function ownerCookie() {
  const user = (await store.getUsers()).find((u: any) => u.role === "SUPER_ADMIN" && u.status === "ACTIVE");
  if (!user) throw new Error("no Super Admin in the copy");
  const session = await store.createSession(user.id, "company-report-test", "127.0.0.1");
  return `${SESSION_COOKIE_NAME}=${encodeURIComponent(await createSessionToken(user, session.id))}`;
}
async function call(path: string, query = "", method = "GET", body?: unknown): Promise<{ status: number; body: any; res: Response }> {
  const mod = await import(`${api}/${path}/route.ts`);
  const headers: Record<string, string> = { cookie: owner };
  if (body !== undefined) headers["content-type"] = "application/json";
  const req = new NextRequest(`http://localhost/api/${path}${query}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  const res: Response = await mod[method](req);
  const isJson = /json/.test(res.headers.get("content-type") || "");
  return { status: res.status, body: isJson ? await res.clone().json() : null, res };
}
// Without a company the pages show the company being worked in, so all companies together are asked for by name
const q = (companyId?: string, extra = "") => `?${extra}${extra ? "&" : ""}companyId=${encodeURIComponent(companyId || "all")}`;

async function snapshot(mainId: string, bId: string) {
  const pl: Record<string, any> = {};
  const tds: Record<string, any> = {};
  const bills: Record<string, any[]> = {};
  for (const [key, id] of [["all", ""], ["main", mainId], ["b", bId]] as const) {
    const p = await call("reports/profit-loss", q(id, "fy=current"));
    if (p.status !== 200) throw new Error(`P&L ${key}: ${p.status} ${JSON.stringify(p.body)}`);
    pl[key] = p.body;
    const t = await call("reports/tds", q(id, "fy=current"));
    if (t.status !== 200) throw new Error(`TDS ${key}: ${t.status} ${JSON.stringify(t.body)}`);
    tds[key] = t.body;
    const b = await call("bills", `?companyId=${id || "all"}`);
    if (b.status !== 200) throw new Error(`bills ${key}: ${b.status} ${JSON.stringify(b.body)}`);
    bills[key] = b.body;
  }
  return { pl, tds, bills };
}

function addsUp(label: string, s: Awaited<ReturnType<typeof snapshot>>) {
  const { pl, tds, bills } = s;
  eq(`${label} P&L: money earned, main + second = all companies`, pl.main.income.total + pl.b.income.total, pl.all.income.total);
  eq(`${label} P&L: money spent, main + second = all companies`, pl.main.spending.total + pl.b.spending.total, pl.all.spending.total);
  eq(`${label} P&L: expenses, main + second = all companies`, pl.main.spending.expensesTotal + pl.b.spending.expensesTotal, pl.all.spending.expensesTotal);
  eq(`${label} P&L: stock bought, main + second = all companies`, pl.main.spending.stock + pl.b.spending.stock, pl.all.spending.stock);
  eq(`${label} P&L: profit, main + second = all companies`, pl.main.profit + pl.b.profit, pl.all.profit);
  check(
    `${label} P&L: bills and purchases counted once`,
    pl.main.income.billCount + pl.b.income.billCount === pl.all.income.billCount && pl.main.spending.purchaseCount + pl.b.spending.purchaseCount === pl.all.spending.purchaseCount
  );
  eq(`${label} TDS: main + second = all companies`, tds.main.total + tds.b.total, tds.all.total);
  check(`${label} TDS: entries, main + second = all`, tds.main.rows.length + tds.b.rows.length === tds.all.rows.length);
  check(`${label} Bills list: main + second = all`, bills.main.length + bills.b.length === bills.all.length, `${bills.main.length}+${bills.b.length} vs ${bills.all.length}`);
}

(async () => {
  try {
    owner = await ownerCookie();

    // ------------------------------------------------------------------ The main company rule
    const pick = (rows: any[]) => mainCompany(rows)?.id;
    check(
      "main company = first switched-on company, oldest first",
      pick([
        { id: "b", isActive: true, createdAt: "2026-02-01T00:00:00Z" },
        { id: "a", isActive: false, createdAt: "2025-01-01T00:00:00Z" },
        { id: "c", isActive: true, createdAt: "2026-01-01T00:00:00Z" },
      ]) === "c"
    );
    check("main company: none switched on -> the oldest", pick([{ id: "x", isActive: false, createdAt: "2026-03-01" }, { id: "y", isActive: false, createdAt: "2026-01-01" }]) === "y");
    check("main company: no companies -> none", mainCompany([]) === null);

    const main = mainCompany(await store.getCompanies())!;
    check("a main company exists", !!main, main?.displayName);
    // The copied records may be spread over several companies; the sums below need them all in the main one
    for (const t of ["bills", "payments", "expenses", "purchases"]) await (store as any).supabase.from(t).update({ company_id: main.id }).neq("company_id", main.id);
    const second = await store.createCompany(
      {
        ...main,
        id: undefined,
        name: "Second Rentals Pvt Ltd",
        displayName: "Second Rentals",
        gstType: "GST",
        gstin: gstin("33", "QWERT5678Z"),
        invoicePrefix: "SRT-",
        quotationPrefix: "SRQ-",
        gatePassPrefix: "SRG-",
        nextInvoiceNo: 1,
        isActive: true,
      } as any,
      "SUPER_ADMIN"
    );
    check("second company added", !!second?.id);
    const companies = await store.getCompanies();
    check("main company stays the same after adding a newer one", mainCompany(companies)?.id === main.id);
    const sqlMain = psql(["-t", "-A", "-c", "SELECT id FROM public.companies ORDER BY is_active DESC, created_at ASC, id ASC LIMIT 1"]).trim();
    check("SQL rule in the migration picks the same main company", sqlMain === main.id, sqlMain);

    const before = await snapshot(main.id, second.id);
    addsUp("Before:", before);
    const gstMainBefore = (await call("reports/gst", q(main.id, `month=${month}`))).body;

    // ------------------------------------------------------------------ Bills (2 per company) and TDS
    const [pA, pB] = (await store.getProducts()).filter((p: any) => p.isActive !== false && Number(p.availableQuantity) >= 20);
    const phone = () => "9" + String(Date.now() + Math.floor(Math.random() * 1e6)).slice(-9);
    const make = async (companyId: string, name: string, qty: number) => {
      const b = await store.createBill({
        companyId,
        customerName: name,
        customerPhone: phone(),
        rentalStartDate: today,
        rentalEndDate: today,
        documentLines: [
          { entryType: "product", productId: pA.id, itemName: pA.name, quantity: qty, unitPrice: 7.5 },
          { entryType: "product", productId: pB.id, itemName: pB.name, quantity: 2, unitPrice: 33 },
        ],
        actor,
      });
      return (await store.getBill(b.id))!;
    };
    const M1 = await make(main.id, "Co Main One", 4);
    const M2 = await make(main.id, "Co Main Two", 6);
    const B1 = await make(second.id, "Co Second One", 3);
    const B2 = await make(second.id, "Co Second Two", 5);
    check("bills belong to their company", M1.companyId === main.id && B1.companyId === second.id && B2.companyId === second.id);
    check("second company's bill numbers use its own prefix", String(B1.billNumber).startsWith("SRT-"), B1.billNumber);

    await store.recordPayment({ billId: M1.id, paymentType: "RENTAL_PAYMENT", amount: 50, tdsAmount: 20, tdsPercent: 2, paymentMethod: "BANK_TRANSFER", actor });
    await store.recordPayment({ billId: B1.id, paymentType: "RENTAL_PAYMENT", amount: 40, tdsAmount: 30, tdsPercent: 2, paymentMethod: "BANK_TRANSFER", actor });
    // A TDS line on a second-company bill but saved with the main company on it: it belongs to the bill's company.
    const { error: tdsErr } = await sb.from("payments").insert({
      payment_number: `CO-TDS-${Date.now()}`,
      bill_id: B2.id,
      company_id: main.id,
      customer_id: B2.customerId,
      customer_name: B2.customerName,
      payment_type: "TDS",
      amount: 15,
      payment_date: today,
      payment_method: "TDS",
    });
    check("odd TDS line saved", !tdsErr, JSON.stringify(tdsErr || ""));

    // ------------------------------------------------------------------ Expenses
    const vg = gstin("33", "VENDR1234Q");
    const eM1 = await booksStore.createExpense({ category: "FUEL", amount: 1000, paidThrough: "CASH", expenseDate: today, paidTo: "Bunk" });
    check("expense without a company gets the main company", eM1.companyId === main.id, String(eM1.companyId));
    const eM2 = await booksStore.createExpense({ category: "SALARY", amount: 5000, paidThrough: "CASH", expenseDate: today, companyId: main.id });
    const eB1 = await booksStore.createExpense({ category: "RENT", amount: 3000, paidThrough: "BANK_TRANSFER", expenseDate: today, companyId: second.id });
    const eB2 = await booksStore.createExpense({ category: "FUEL", amount: 1180, gstAmount: 180, vendorGstin: vg, paidThrough: "CASH", expenseDate: today, companyId: second.id });
    check("expenses saved for the second company", eB1.companyId === second.id && eB2.companyId === second.id && eM2.companyId === main.id);
    const badExp = await err(() => booksStore.createExpense({ category: "FUEL", amount: 10, paidThrough: "CASH", companyId: "no-such-company" }));
    check("expense for an unknown company refused", /company was not found/i.test(badExp), badExp);
    // Old expense from before this change: no company at all.
    const { error: oldErr } = await sb.from("expenses").insert({
      expense_number: `EXP-OLD-${Date.now()}`,
      expense_date: today,
      category: "FOOD",
      amount: 236,
      gst_amount: 0,
      paid_through: "CASH",
      company_id: null,
    });
    check("old expense (no company) saved", !oldErr, JSON.stringify(oldErr || ""));
    const oldExpense = (await booksStore.getExpenses()).find((e) => e.expenseNumber.startsWith("EXP-OLD-"))!;
    check("old expense has no company yet", !!oldExpense && !oldExpense.companyId);

    // Change of company on an expense, and a change without a company keeps it
    const moved = await booksStore.updateExpense(eB1.id, { ...eB1, companyId: main.id });
    check("expense moved to the main company", moved.companyId === main.id);
    const back = await booksStore.updateExpense(eB1.id, { ...eB1, companyId: second.id });
    const kept = await booksStore.updateExpense(eB1.id, { ...eB1, companyId: undefined, notes: "kept" });
    check("expense moved back, and a change without a company keeps it", back.companyId === second.id && kept.companyId === second.id && kept.notes === "kept");
    const badMove = await err(() => booksStore.updateExpense(eB1.id, { ...eB1, companyId: "no-such-company" }));
    check("expense change to an unknown company refused", /company was not found/i.test(badMove), badMove);

    // ------------------------------------------------------------------ Purchases (vendor bills)
    const pM1 = await modulesStore.createPurchase({ vendorName: "Co Vendor Main", items: [{ itemName: "Bolts", quantity: 10, rate: 50, gstRate: 0 } as any], addToStock: false });
    check("purchase without a company gets the main company", pM1.companyId === main.id, String(pM1.companyId));
    const pB1 = await modulesStore.createPurchase({
      vendorName: "Co Vendor Second",
      companyId: second.id,
      items: [{ itemName: "Pipes", quantity: 4, rate: 250, gstRate: 18 } as any],
      addToStock: false,
    });
    check("purchase saved for the second company", pB1.companyId === second.id && near(pB1.totalAmount, 1180));
    const badPur = await err(() => modulesStore.createPurchase({ vendorName: "X", companyId: "no-such-company", items: [{ itemName: "Y", quantity: 1, rate: 1, gstRate: 0 } as any] }));
    check("purchase for an unknown company refused", /company was not found/i.test(badPur), badPur);
    const pMoved = await modulesStore.updatePurchaseDetails(pM1.id, { vendorName: "Co Vendor Main", companyId: second.id });
    const pBack = await modulesStore.updatePurchaseDetails(pM1.id, { vendorName: "Co Vendor Main", companyId: main.id });
    const pKept = await modulesStore.updatePurchaseDetails(pM1.id, { vendorName: "Co Vendor Main", notes: "kept" });
    check("purchase company can be changed, and a change without one keeps it", pMoved.companyId === second.id && pBack.companyId === main.id && pKept.companyId === main.id);

    // ------------------------------------------------------------------ Reports: each company adds up to all companies
    const after = await snapshot(main.id, second.id);
    addsUp("After:", after);

    // Second company is new: every figure is ours, worked out by hand.
    const bPl = after.pl.b;
    check("P&L second: company name in the report", bPl.company?.id === second.id && bPl.company?.name === "Second Rentals", JSON.stringify(bPl.company));
    check("P&L all companies: no company", after.pl.all.company === null);
    check("P&L second: its 2 bills", bPl.income.billCount === 2);
    eq("P&L second: rent = its bills' value before GST", bPl.income.rent, B1.taxableAmount + B2.taxableAmount);
    eq("P&L second: expenses = rent 3000 + fuel 1000 (GST 180 claimable)", bPl.spending.expensesTotal, 4000);
    eq("P&L second: stock bought = 1180 (no vendor GSTIN)", bPl.spending.stock, 1180);
    check("P&L second: 1 purchase", bPl.spending.purchaseCount === 1);
    // Main company: the change since before (old expense with no company counts for it).
    const d = (f: (p: any) => number) => r2(f(after.pl.main) - f(before.pl.main));
    eq("P&L main: rent grows by its 2 bills only", d((p) => p.income.rent), M1.taxableAmount + M2.taxableAmount);
    eq("P&L main: expenses grow by 1000 + 5000 + old 236", d((p) => p.spending.expensesTotal), 6236);
    eq("P&L main: stock grows by 500", d((p) => p.spending.stock), 500);
    const food = (p: any) => p.spending.categories.find((c: any) => c.key === "FOOD")?.amount || 0;
    eq("P&L main: old expense (no company) is counted for the main company", food(after.pl.main) - food(before.pl.main), 236);
    eq("P&L second: old expense not counted", food(bPl), 0);

    eq("TDS second: 30 on its bill + 15 saved with the main company on its bill", after.tds.b.total, 45);
    eq("TDS main: grows by 20 only", after.tds.main.total - before.tds.main.total, 20);
    check("TDS second: company name in the report", after.tds.b.company?.name === "Second Rentals");
    check("TDS second: the line saved with the main company is listed under the bill's company", after.tds.b.rows.some((r: any) => r.billId === B2.id && near(r.amount, 15)));
    check("TDS main: that line is not counted for the main company", !after.tds.main.rows.some((r: any) => r.billId === B2.id));

    check("Bills list second: only its 2 bills", after.bills.b.length === 2 && after.bills.b.every((b: any) => b.companyId === second.id));
    check("Bills list main: none of the second company's bills", after.bills.main.every((b: any) => b.companyId === main.id));
    check("Bills list main: grows by 2", after.bills.main.length - before.bills.main.length === 2);

    // Pure function agrees with the API
    const data = { bills: await store.getBills(), expenses: await booksStore.getExpenses(), payables: await booksStore.getPayables() };
    const plPure = buildProfitLoss({ ...data, purchases: data.payables.purchases, period: financialYearPeriod(today), companies, companyId: main.id });
    eq("P&L main: API = report maths", plPure.profit, after.pl.main.profit);

    // ------------------------------------------------------------------ Migration fills in the old expense
    psql(["-1", "-f", MIGRATION]);
    const oldAfter = (await booksStore.getExpenses()).find((e) => e.id === oldExpense.id)!;
    check("migration again: old expense now has the main company", oldAfter.companyId === main.id, String(oldAfter.companyId));
    const nulls = psql(["-t", "-A", "-c", "SELECT (SELECT count(*) FROM expenses WHERE company_id IS NULL) + (SELECT count(*) FROM purchases WHERE company_id IS NULL)"]).trim();
    check("migration again: no expense or purchase left without a company", nulls === "0", nulls);
    const plMainAgain = (await call("reports/profit-loss", q(main.id, "fy=current"))).body;
    eq("P&L main: same after the migration filled in the company", plMainAgain.profit, after.pl.main.profit);
    const fk = psql(["-t", "-A", "-c", "SELECT count(*) FROM pg_constraint WHERE conname IN ('expenses_company_id_fkey','purchases_company_id_fkey')"]).trim();
    check("migration again: one company link per table (no duplicates)", fk === "2", fk);

    // ------------------------------------------------------------------ Wrong company refused by every API
    for (const path of ["reports/profit-loss", "reports/tds", "reports/balance-sheet", "reports/gst", "bills"]) {
      const r = await call(path, "?companyId=no-such-company");
      check(`${path}: unknown company -> 400`, r.status === 400 && /company was not found/i.test(r.body?.error || ""), `${r.status} ${r.body?.error || ""}`);
    }
    const expPost = await call("expenses", "", "POST", { category: "FUEL", amount: 10, paidThrough: "CASH", companyId: "no-such-company" });
    check("POST expense: unknown company -> 400", expPost.status === 400 && /company was not found/i.test(expPost.body?.error || ""), `${expPost.status} ${expPost.body?.error}`);
    const purPost = await call("purchases", "", "POST", { vendorName: "X", companyId: "no-such-company", items: [{ itemName: "Y", quantity: 1, rate: 1, gstRate: 0 }] });
    check("POST purchase: unknown company -> 400", purPost.status === 400 && /company was not found/i.test(purPost.body?.error || ""), `${purPost.status} ${purPost.body?.error}`);
    const expOk = await call("expenses", "", "POST", { category: "FUEL", amount: 10, paidThrough: "CASH", companyId: second.id });
    check("POST expense: second company saved", expOk.status === 201 && expOk.body?.companyId === second.id, `${expOk.status}`);
    await booksStore.deleteExpense(expOk.body.id);

    // ------------------------------------------------------------------ Balance sheet: always all companies
    const bsAll = await call("reports/balance-sheet", q());
    const bsB = await call("reports/balance-sheet", q(second.id));
    check("Balance sheet with a company: 200 and says which company", bsB.status === 200 && bsB.body.company?.id === second.id && bsB.body.company?.name === "Second Rentals");
    check("Balance sheet all companies: no company", bsAll.status === 200 && bsAll.body.company === null);
    check(
      "Balance sheet with a company = whole business (cash and bank shared)",
      near(bsB.body.have.total, bsAll.body.have.total) && near(bsB.body.owe.total, bsAll.body.owe.total) && near(bsB.body.ownerMoney, bsAll.body.ownerMoney)
    );

    // ------------------------------------------------------------------ GST unchanged
    const gstNone = (await call("reports/gst", `?month=${month}`)).body;
    const gstMain = (await call("reports/gst", q(main.id, `month=${month}`))).body;
    const gstB = (await call("reports/gst", q(second.id, `month=${month}`))).body;
    check("GST: no company chosen = main company (as before)", JSON.stringify(gstNone) === JSON.stringify(gstMain));
    check("GST: main company report counts only its own bills", gstMain.hsnTotals.billCount - gstMainBefore.hsnTotals.billCount === 2, `${gstMainBefore.hsnTotals.billCount} -> ${gstMain.hsnTotals.billCount}`);
    check("GST second: its own report with its 2 bills", gstB.company?.id === second.id && gstB.hsnTotals.billCount === 2);
    eq("GST second: GST collected = its bills' GST", gstB.summary.collected.tax, B1.totalTax + B2.totalTax);
    const strip = <T extends { companyId?: string | null }>(rows: T[]) => rows.map((r) => ({ ...r, companyId: undefined }));
    const gWith = buildGstReport({ bills: data.bills, companies, expenses: data.expenses, purchases: data.payables.purchases, month, companyId: main.id });
    const gWithout = buildGstReport({ bills: data.bills, companies, expenses: strip(data.expenses), purchases: strip(data.payables.purchases), month, companyId: main.id });
    check("GST maths do not depend on the company of expenses and purchases (unchanged)", JSON.stringify(gWith) === JSON.stringify(gWithout));
    const nonGst = await store.createCompany(
      { ...main, id: undefined, name: "Plain Hire", displayName: "Plain Hire", gstType: "NON_GST", gstin: null, invoicePrefix: "PLH-", quotationPrefix: "PLQ-", gatePassPrefix: "PLG-", nextInvoiceNo: 1, isActive: true } as any,
      "SUPER_ADMIN"
    );
    const gstPlain = await call("reports/gst", q(nonGst.id, `month=${month}`));
    check("GST: a company without GST shows the first GST company (as before)", gstPlain.status === 200 && gstPlain.body.company?.id === main.id);

    // Excel for the CA carries the company name
    const xlsx = await call("reports/gst", q(second.id, `month=${month}&format=xlsx`));
    const disposition = xlsx.res.headers.get("content-disposition") || "";
    check("GST Excel second: file name has the company", /GST-report-Second-Rentals-\d{4}-\d{2}\.xlsx/.test(disposition), disposition);
    const wb = XLSX.read(Buffer.from(await xlsx.res.arrayBuffer()), { type: "buffer" });
    const first = XLSX.utils.sheet_to_json<any[]>(wb.Sheets["Summary"], { header: 1 })[0];
    check("GST Excel second: title has the company", String(first?.[0]) === "GST report – Second Rentals", JSON.stringify(first));

    // With three companies, the sums still hold (the plain company has nothing)
    const three = await call("reports/profit-loss", q(nonGst.id, "fy=current"));
    check("P&L plain company: nothing yet", three.status === 200 && three.body.income.billCount === 0 && three.body.spending.total === 0);

    console.log(fails === 0 ? "ALL PASSED" : `${fails} FAILED`);
    process.exit(fails === 0 ? 0 : 1);
  } catch (e) {
    console.error("CRASH", e);
    process.exit(1);
  }
})();
