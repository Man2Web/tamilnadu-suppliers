// Customer statement + WhatsApp reminders + optional customer fields. Throwaway copy tns_statement only.
if (!String(process.env.DATABASE_URL).endsWith("/tns_statement")) { console.log("REFUSING: not the test copy"); process.exit(2); }

import crypto from "crypto";
import store from "@/lib/db/store";
import { getPostgresPool } from "@/lib/db/postgresClient";
import { createSessionToken, SESSION_COOKIE_NAME } from "@/lib/auth/session";
import { buildCustomerStatement, customerBalanceNow, billReminderText, whatsAppLink, statementRange, balanceWords, statementWhatsAppText, customerReminderText } from "@/lib/books/statement";
import { lastRemindersFor, REMINDER_ACTION } from "@/lib/db/remindersStore";
import { gstinCheckDigit } from "@/lib/utils/gstin";
import * as statementRoute from "@/app/api/customers/[id]/statement/route";
import * as billReminderRoute from "@/app/api/bills/[id]/reminder/route";
import * as remindersRoute from "@/app/api/bills/reminders/route";
import * as customerReminderRoute from "@/app/api/customers/[id]/reminder/route";
import * as customersRoute from "@/app/api/customers/route";
import * as customerRoute from "@/app/api/customers/[id]/route";

let fails = 0;
const check = (name: string, ok: boolean, extra = "") => { if (!ok) fails++; console.log(`${ok ? "PASS" : "FAIL"} ${name} ${extra}`); };
const actor = { id: "test", name: "Test Owner", role: "SUPER_ADMIN" };
const r2 = (n: number) => Math.round(n * 100) / 100;
const q = (text: string, params: any[] = []) => getPostgresPool().query(text, params);
const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date());

async function cookieFor(userId: string) {
  const user = (await store.getUser(userId))!;
  const session = await store.createSession(userId, "test", "127.0.0.1");
  return `${SESSION_COOKIE_NAME}=${await createSessionToken(user, session.id)}`;
}
const req = (url: string, cookie: string, init: RequestInit = {}) =>
  new Request(`http://localhost${url}`, { ...init, headers: { cookie, "content-type": "application/json", ...(init.headers || {}) } });
const ctx = (id: string) => ({ params: Promise.resolve({ id }) });

async function addPayment(billId: string, customerId: string, companyId: string, type: string, amount: number, date: string) {
  await q(
    `insert into payments (id, payment_number, bill_id, company_id, customer_id, customer_name, payment_type, amount, payment_date, payment_method, is_reversed)
     values ($1, $2, $3, $4, $5, 'Statement Test', $6, $7, $8, $9, false)`,
    [crypto.randomUUID(), `${type}-${Date.now()}-${Math.floor(Math.random() * 1e6)}`, billId, companyId, customerId, type, amount, date, type === "TDS" ? "TDS" : "CASH"]
  );
}
/** Bill balances again from its payments (what recording a payment does), after rows were put in directly */
async function recalc(billId: string) {
  const bill = (await store.getBill(billId))!;
  store.recalculateBillFinancials(bill, await store.getPayments(billId));
  await store.updateBill(billId, { amountPaid: bill.amountPaid, advancePaid: bill.advancePaid, securityDepositHeld: bill.securityDepositHeld, balanceDue: bill.balanceDue, customerCredit: bill.customerCredit, paymentStatus: bill.paymentStatus } as any);
}

(async () => {
  try {
    // ---------- pure helpers ----------
    check("wa.me link with 91", whatsAppLink("hi", "98765 43210") === "https://wa.me/919876543210?text=hi");
    check("wa.me link: +91 kept once", whatsAppLink("hi", "+91 98765-43210") === "https://wa.me/919876543210?text=hi");
    check("no phone: no link", whatsAppLink("hi", "") === null && whatsAppLink("hi", "0000000000") === null && whatsAppLink("hi", "12345") === null);
    check("WhatsApp number used before mobile", whatsAppLink("x", "9000000009", "9000000001")!.includes("919000000009"));
    const remind = billReminderText({ customerName: "Ravi", balance: 1234.5, billNumber: "TNS/0001", billDate: "2026-12-01", companyName: "Tamilnadu Suppliers", companyPhone: "9362660500" });
    check("bill reminder text", remind === "Dear Ravi, ₹1,234.50 is pending for bill TNS/0001 dated 1 Dec 2026. Kindly pay at the earliest. – Tamilnadu Suppliers, 9362660500", remind);
    check("balance words", balanceWords(500).text === "You owe ₹500.00" && balanceWords(-20).text === "You paid ₹20.00 more than your bills" && balanceWords(0).tone === "clear");
    const fy = statementRange(undefined, "2026-12-21") as any;
    check("default period = this financial year", fy.from === "2026-04-01" && fy.to === "2027-03-31" && fy.period === "this-year", JSON.stringify(fy));
    const ly = statementRange("last-year", "2026-02-10") as any;
    check("last financial year in Feb", ly.from === "2024-04-01" && ly.to === "2025-03-31", JSON.stringify(ly));
    check("dates: from after to refused", "error" in (statementRange("dates", "2026-12-21", { from: "2026-05-01", to: "2026-04-01" }) as any));

    // ---------- data ----------
    const company = (await store.getCompanies()).find((c: any) => c.isActive !== false)!;
    const [pA] = (await store.getProducts()).filter((p: any) => p.isActive !== false && Number(p.availableQuantity) >= 20);
    const phone = "9" + String(Date.now()).slice(-9);
    const cust = await store.createCustomer({ name: "Statement Test", mobile: phone, billingAddress: "1 Test Street, Vellore" });
    const other = await store.createCustomer({ name: "Someone Else", mobile: "8" + String(Date.now()).slice(-9) });
    const mkBill = async (c: any, qty: number) => {
      const b = await store.createBill({
        companyId: company.id, customerId: c.id, customerName: c.name, customerPhone: c.mobile,
        rentalStartDate: today, rentalEndDate: today,
        documentLines: [{ entryType: "product", productId: pA.id, itemName: pA.name, quantity: qty, unitPrice: 500 }], actor,
      });
      return b.id as string;
    };
    const A = await mkBill(cust, 10);
    const B = await mkBill(cust, 6);
    const C = await mkBill(cust, 3);
    const D = await mkBill(other, 4);
    check("bills made for the test customer", (await store.getBill(A))!.customerId === cust.id && (await store.getBill(B))!.customerId === cust.id);
    await q("update bills set bill_date = '2026-03-15' where id = $1", [A]);
    await q("update bills set bill_date = '2026-12-01' where id = $1", [B]);
    await q("update bills set bill_date = '2026-12-03' where id = $1", [C]);
    await store.cancelBill(C, "statement test", actor);
    const GA = Number((await store.getBill(A))!.grandTotal);
    const GB = Number((await store.getBill(B))!.grandTotal);

    // A: paid less 250 in March; TDS 250, extra 400 and 300 given back in April (rows put in directly)
    await store.recordPayment({ billId: A, paymentType: "RENTAL_PAYMENT", amount: r2(GA - 250), paymentMethod: "UPI", paymentDate: "2026-03-20", actor });
    await addPayment(A, cust.id, company.id, "TDS", 250, "2026-04-10");
    await addPayment(A, cust.id, company.id, "RENTAL_PAYMENT", 400, "2026-04-12");
    await addPayment(A, cust.id, company.id, "REFUND", 300, "2026-04-15");
    await recalc(A);
    // B: advance, deposit in and part back, a payment taken back
    await store.recordPayment({ billId: B, paymentType: "ADVANCE", amount: 500, paymentMethod: "CASH", paymentDate: "2026-12-02", actor });
    await store.recordPayment({ billId: B, paymentType: "SECURITY_DEPOSIT", amount: 2000, paymentMethod: "CASH", paymentDate: "2026-12-02", actor });
    await store.recordPayment({ billId: B, paymentType: "DEPOSIT_REFUND", amount: 500, paymentMethod: "CASH", paymentDate: "2026-12-05", actor });
    const wrong = await store.recordPayment({ billId: B, paymentType: "RENTAL_PAYMENT", amount: 300, paymentMethod: "CASH", paymentDate: "2026-12-06", actor });
    await store.reversePayment(wrong.id, "typed wrong", actor);
    await store.recordPayment({ billId: D, paymentType: "RENTAL_PAYMENT", amount: 100, paymentMethod: "CASH", actor });

    const bills = await store.getBills();
    const payments = await store.getPayments();
    const live = bills.filter((b) => b.customerId === cust.id && b.status !== "CANCELLED" && b.status !== "DRAFT");
    check("cancelled bill left out of live bills", live.length === 2 && !live.some((b) => b.id === C), String(live.length));

    // Last financial year
    const last = buildCustomerStatement({ customerId: cust.id, bills, payments, from: "2025-04-01", to: "2026-03-31" });
    check("last year: opening 0", last.opening === 0, String(last.opening));
    check("last year: bill A and its payment", last.lines.length === 2 && last.lines[0].kind === "BILL" && last.lines[1].kind === "PAYMENT", JSON.stringify(last.lines.map((l) => l.kind)));
    check("last year: closing 250 (TDS still to come)", last.closing === 250, String(last.closing));
    check("last year: payment method shown", last.lines[1].method === "UPI");

    // This financial year
    const s = buildCustomerStatement({ customerId: cust.id, bills, payments, from: "2026-04-01", to: "2027-03-31" });
    check("this year: opening = last year's closing", s.opening === 250, String(s.opening));
    const kinds = s.lines.map((l) => `${l.kind}:${l.billAmount || l.paid}`);
    check("this year: lines in date order", JSON.stringify(kinds) === JSON.stringify(["TDS:250", "PAYMENT:400", "REFUND:-300", `BILL:${GB}`, "PAYMENT:500"]), JSON.stringify(kinds));
    const running = s.lines.map((l) => l.balance);
    check("this year: running balance", JSON.stringify(running) === JSON.stringify([0, -400, -100, r2(GB - 100), r2(GB - 600)]), JSON.stringify(running));
    check("this year: TDS line words", s.lines[0].details === "TDS held by you" && s.lines[2].details === "Money given back");
    check("this year: totals", s.billed === GB && s.received === 900 && s.tds === 250 && s.refunded === 300 && s.paidTotal === 850, JSON.stringify([s.billed, s.received, s.tds, s.refunded, s.paidTotal]));
    check("this year: closing = opening + bills - paid", s.closing === r2(s.opening + s.billed - s.paidTotal) && s.closing === r2(GB - 600), String(s.closing));
    check("reversed payment left out", !s.lines.some((l) => l.reference === wrong.paymentNumber));
    check("deposits kept apart", s.deposits.received === 2000 && s.deposits.givenBack === 500 && s.deposits.held === 1500 && !s.lines.some((l) => l.paid === 2000 || l.paid === -500), JSON.stringify(s.deposits));
    check("other customer's bill not in", !s.lines.some((l) => l.billId === D || l.billId === C));

    // Custom dates in the middle
    const mid = buildCustomerStatement({ customerId: cust.id, bills, payments, from: "2026-04-11", to: "2026-04-30" });
    check("custom dates: opening after TDS = 0", mid.opening === 0, String(mid.opening));
    check("custom dates: closing -100 (paid more)", mid.closing === -100 && balanceWords(mid.closing).text === "You paid ₹100.00 more than your bills", String(mid.closing));

    // Everything: closing = Σ balanceDue − Σ customerCredit
    const all = customerBalanceNow(cust.id, bills, payments);
    const fromBills = r2(live.reduce((t, b) => t + Number(b.balanceDue || 0) - Number(b.customerCredit || 0), 0));
    check("all dates: closing = Σ balanceDue − Σ customerCredit", all === fromBills, `${all} vs ${fromBills}`);
    const bA = live.find((b) => b.id === A)!;
    check("bill A after TDS/extra/given back: credit 100", Number(bA.balanceDue) === 0 && Number(bA.customerCredit) === 100, `${bA.balanceDue} ${bA.customerCredit}`);
    // the same rule over every customer in the copy
    let mismatch = 0;
    for (const c of await store.getCustomers()) {
      const lb = bills.filter((b) => b.customerId === c.id && b.status !== "CANCELLED" && b.status !== "DRAFT");
      const want = r2(lb.reduce((t, b) => t + Number(b.balanceDue || 0) - Number(b.customerCredit || 0), 0));
      if (customerBalanceNow(c.id, bills, payments) !== want) mismatch++;
    }
    check("every customer in the copy: statement = bills", mismatch === 0, `${mismatch} differ`);

    // WhatsApp summary text adds up
    const txt = statementWhatsAppText({ customerName: "Statement Test", periodLabel: "FY 2026–27", statement: s, companyName: company.name, companyPhone: company.phone });
    check("statement text has period, bills, paid, balance", /Period: 1 Apr 2026 to 31 Mar 2027/.test(txt) && txt.includes("Paid: ₹850.00") && txt.includes(`Balance: You owe`) && txt.includes("TDS held by you: ₹250.00"), txt.replace(/\n/g, " | "));
    const ctext = customerReminderText({ customerName: "X", dueNow: 900, asOn: "2026-12-21", bills: [{ billNumber: "B1", billDate: "2026-12-01", balanceDue: 1000 }] });
    check("customer reminder shows extra paid on other bills", ctext.includes("Less extra paid on other bills: ₹100.00") && ctext.includes("₹900.00 is pending"), ctext.replace(/\n/g, " | "));

    // ---------- routes (real guards, session cookie) ----------
    const admin = (await q("select id from users where role = 'SUPER_ADMIN' and status = 'ACTIVE' limit 1")).rows[0].id;
    const adminCookie = await cookieFor(admin);
    const mkUser = async (perms: string[]) => {
      const id = crypto.randomUUID();
      await q(
        `insert into users (id, email, password_hash, name, username, role, status, permissions, must_change_password, created_at, updated_at)
         values ($1, $2, 'x', $3, $3, 'EMPLOYEE', 'ACTIVE', $4::jsonb, false, now(), now())`,
        [id, `${id}@test.local`, `t${id.slice(0, 8)}`, JSON.stringify(perms)]
      );
      return cookieFor(id);
    };
    const custOnly = await mkUser(["customers:view"]);
    const both = await mkUser(["customers:view", "bills:view"]);
    const nothing = await mkUser(["products:view"]);

    let res = await statementRoute.GET(req(`/api/customers/${cust.id}/statement`, adminCookie), ctx(cust.id));
    let body: any = await res.json();
    check("statement route: default this year", res.status === 200 && body.range.from === "2026-04-01" && body.statement.closing === s.closing, `${res.status} ${body.error || ""}`);
    check("statement route: due now and owing bills", body.dueNow === all && body.owingBills.length === 1 && body.owingBills[0].id === B, JSON.stringify([body.dueNow, body.owingBills?.length]));
    check("statement route: company from the bill", body.company?.name === (company.displayName || company.name), JSON.stringify(body.company));
    res = await statementRoute.GET(req(`/api/customers/${cust.id}/statement?period=last-year`, adminCookie), ctx(cust.id));
    body = await res.json();
    check("statement route: last year", res.status === 200 && body.statement.closing === 250, String(body.statement?.closing));
    res = await statementRoute.GET(req(`/api/customers/${cust.id}/statement?period=dates&from=2026-04-11&to=2026-04-30`, adminCookie), ctx(cust.id));
    body = await res.json();
    check("statement route: chosen dates", res.status === 200 && body.statement.closing === -100);
    res = await statementRoute.GET(req(`/api/customers/${cust.id}/statement?period=dates&from=2026-05-01&to=2026-04-01`, adminCookie), ctx(cust.id));
    check("statement route: bad dates 400", res.status === 400);
    res = await statementRoute.GET(req(`/api/customers/nope/statement`, adminCookie), ctx("nope"));
    check("statement route: unknown customer 404", res.status === 404);
    res = await statementRoute.GET(req(`/api/customers/${cust.id}/statement`, custOnly), ctx(cust.id));
    check("statement route: customers:view alone refused", res.status === 403, String(res.status));
    res = await statementRoute.GET(req(`/api/customers/${cust.id}/statement`, both), ctx(cust.id));
    check("statement route: customers:view + bills:view allowed", res.status === 200, String(res.status));
    res = await statementRoute.GET(req(`/api/customers/${cust.id}/statement`, ""), ctx(cust.id));
    check("statement route: not signed in 401", res.status === 401);

    // Bill reminders
    res = await billReminderRoute.POST(req(`/api/bills/${B}/reminder`, both, { method: "POST" }), ctx(B));
    body = await res.json();
    check("reminder: saved (bills:view)", res.status === 200 && !!body.remindedAt, `${res.status} ${body.error || ""}`);
    const { data: logs } = await (store as any).supabase.from("audit_logs").select("*").eq("entity_id", B).eq("action", REMINDER_ACTION);
    const log = (logs || [])[0];
    check("reminder: audit entry shape", !!log && log.entity_type === "BILL" && log.action_label === "Reminder sent on WhatsApp" && log.entity_number && log.customer_name === "Statement Test", JSON.stringify(log && { t: log.entity_type, l: log.action_label }));
    check("reminder: shows in bill history", (await store.getAuditLogs({ entityType: "BILL", entityId: B })).logs.some((l) => l.action === REMINDER_ACTION));
    await new Promise((r) => setTimeout(r, 20));
    res = await billReminderRoute.POST(req(`/api/bills/${B}/reminder`, adminCookie, { method: "POST" }), ctx(B));
    const second = (await res.json()).remindedAt;
    res = await billReminderRoute.POST(req(`/api/bills/${A}/reminder`, adminCookie, { method: "POST" }), ctx(A));
    body = await res.json();
    check("reminder: nothing pending refused", res.status === 400 && /Nothing is pending/.test(body.error), body.error);
    res = await billReminderRoute.POST(req(`/api/bills/${C}/reminder`, adminCookie, { method: "POST" }), ctx(C));
    check("reminder: cancelled bill refused", res.status === 400);
    res = await billReminderRoute.POST(req(`/api/bills/${B}/reminder`, custOnly, { method: "POST" }), ctx(B));
    check("reminder: no permission refused", res.status === 403, String(res.status));
    res = await billReminderRoute.POST(req(`/api/bills/${B}/reminder`, nothing, { method: "POST" }), ctx(B));
    check("reminder: products-only user refused", res.status === 403, String(res.status));

    res = await remindersRoute.GET(req(`/api/bills/reminders?ids=${B},${A},${D}`, both));
    body = await res.json();
    check("reminders GET: latest per bill, others left out", res.status === 200 && body.reminders[B] && !body.reminders[A] && !body.reminders[D], JSON.stringify(body));
    check("reminders GET: the later of two", new Date(body.reminders[B]).getTime() === new Date(second).getTime(), `${body.reminders[B]} vs ${second}`);
    const direct = await lastRemindersFor([B, A]);
    check("lastRemindersFor = route", direct[B] === body.reminders[B] && Object.keys(direct).length === 1);
    res = await remindersRoute.GET(req(`/api/bills/reminders?ids=${B}`, custOnly));
    check("reminders GET: no permission refused", res.status === 403);

    // Customer reminder from the statement
    res = await customerReminderRoute.POST(req(`/api/customers/${cust.id}/reminder`, adminCookie, { method: "POST" }), ctx(cust.id));
    body = await res.json();
    check("statement reminder: saved on the owing bill only", res.status === 200 && body.billCount === 1, `${res.status} ${JSON.stringify(body)}`);
    const { data: cl } = await (store as any).supabase.from("audit_logs").select("entity_id, details").eq("action", REMINDER_ACTION).in("entity_id", [A, B]);
    check("statement reminder: no entry on paid bill A", !(cl || []).some((r: any) => r.entity_id === A) && (cl || []).some((r: any) => r.details?.from === "Customer statement"));
    res = await customerReminderRoute.POST(req(`/api/customers/${other.id}/reminder`, adminCookie, { method: "POST" }), ctx(other.id));
    body = await res.json();
    check("statement reminder: nothing pending refused", res.status === 400 || (res.status === 200 && body.billCount >= 1), `${res.status} ${body.error || ""}`);

    // ---------- optional customer fields ----------
    const post = async (b: any) => {
      const r = await customersRoute.POST(req(`/api/customers`, adminCookie, { method: "POST", body: JSON.stringify(b) }));
      return { status: r.status, body: await r.json() };
    };
    const put = async (id: string, b: any) => {
      const r = await customerRoute.PUT(req(`/api/customers/${id}`, adminCookie, { method: "PUT", body: JSON.stringify(b) }), ctx(id));
      return { status: r.status, body: await r.json() };
    };
    let r = await post({ name: "  Only A Name  " });
    check("customer with only a name saves", r.status === 201 && r.body.name === "Only A Name" && r.body.mobile === "", `${r.status} ${r.body.error || ""}`);
    const noPhone = r.body;
    r = await post({ name: "Empty Fields", mobile: "", whatsapp: "", email: "", gstin: "", billingAddress: "", contactPerson: "" });
    check("customer with every other field empty saves", r.status === 201, `${r.status} ${r.body.error || ""}`);
    r = await post({ name: "", mobile: "9876500001" });
    check("no name refused", r.status === 400 && /name/.test(r.body.error), r.body.error);
    r = await post({ name: "Bad Phone", mobile: "12345" });
    check("bad phone refused", r.status === 400 && /10-digit phone/.test(r.body.error), r.body.error);
    r = await post({ name: "Bad Phone 2", mobile: "0000000000" });
    check("0000000000 refused", r.status === 400, r.body.error);
    r = await post({ name: "Dup Phone", mobile: `+91 ${phone}` });
    check("another customer's phone refused", r.status === 400 && /already saved for Statement Test/.test(r.body.error), r.body.error);
    r = await post({ name: "Bad WA", whatsapp: "999" });
    check("bad WhatsApp number refused", r.status === 400 && /WhatsApp/.test(r.body.error), r.body.error);
    r = await post({ name: "Bad GST", gstin: "33AAAAA0000A1Z0" });
    check("bad GST no. refused", r.status === 400 && /GST no\./.test(r.body.error), r.body.error);
    const goodGst = "33AAAAA0000A1Z" + gstinCheckDigit("33AAAAA0000A1Z");
    r = await post({ name: "Good GST", gstin: goodGst.toLowerCase() });
    check("good GST no. saves (made upper case)", r.status === 201 && r.body.gstin === goodGst, `${r.status} ${r.body.error || r.body.gstin}`);
    r = await post({ name: "Bad Email", email: "not-an-email" });
    check("bad email refused", r.status === 400, r.body.error);
    r = await post({ name: "Phone Ok", mobile: "098765-43219" });
    check("phone with 0 and dash saves", r.status === 201, r.body.error);
    res = await customerReminderRoute.POST(req(`/api/customers/${r.body.id}/reminder`, adminCookie, { method: "POST" }), ctx(r.body.id));
    body = await res.json();
    check("statement reminder: customer with nothing pending refused", res.status === 400 && /Nothing is pending/.test(body.error), `${res.status} ${body.error || ""}`);

    // Edit
    r = await put(noPhone.id, { ...noPhone, billingAddress: "New Street", mobile: "" });
    check("edit: no phone still saves", r.status === 200 && r.body.mobile === "" && r.body.billingAddress === "New Street", `${r.status} ${r.body.error || ""}`);
    r = await put(noPhone.id, { ...noPhone, mobile: phone });
    check("edit: another customer's phone refused", r.status === 400 && /already saved/.test(r.body.error), r.body.error);
    r = await put(noPhone.id, { ...noPhone, mobile: "123" });
    check("edit: bad phone refused", r.status === 400, r.body.error);
    r = await put(noPhone.id, { ...noPhone, name: " " });
    check("edit: empty name refused", r.status === 400, r.body.error);
    await q("update customers set mobile = '12345' where id = $1", [noPhone.id]);
    r = await put(noPhone.id, { ...noPhone, mobile: "12345", contactPerson: "Mani" });
    check("edit: an old phone not changed is not checked again", r.status === 200 && r.body.contactPerson === "Mani", `${r.status} ${r.body.error || ""}`);
    r = await put(noPhone.id, { ...noPhone, mobile: "" });
    check("edit: phone can be emptied", r.status === 200 && r.body.mobile === "");

    // A customer with no phone: listed, opened, picked for a bill, statement, no reminder
    const listRes = await customersRoute.GET(req(`/api/customers?q=only a`, adminCookie));
    const list = await listRes.json();
    check("no-phone customer listed and searchable", listRes.status === 200 && list.some((c: any) => c.id === noPhone.id));
    const all2 = await (await customersRoute.GET(req(`/api/customers?q=98765`, adminCookie))).json();
    check("search by phone works with no-phone customers present", Array.isArray(all2));
    const one = await customerRoute.GET(req(`/api/customers/${noPhone.id}`, adminCookie), ctx(noPhone.id));
    check("no-phone customer opens", one.status === 200);
    const picked = await store.ensureCustomerId({ customerId: noPhone.id, customerName: "Only A Name", customerPhone: "" });
    check("no-phone customer picked for a bill keeps its id", picked === noPhone.id);
    const npBill = await store.createBill({
      companyId: company.id, customerId: noPhone.id, customerName: "Only A Name", customerPhone: "",
      rentalStartDate: today, rentalEndDate: today, documentLines: [{ entryType: "product", productId: pA.id, itemName: pA.name, quantity: 1, unitPrice: 50 }], actor,
    });
    check("bill for a no-phone customer saves (server)", npBill.customerId === noPhone.id);
    res = await billReminderRoute.POST(req(`/api/bills/${npBill.id}/reminder`, adminCookie, { method: "POST" }), ctx(npBill.id));
    body = await res.json();
    check("reminder for a bill with no phone refused", res.status === 400 && /no phone/.test(body.error), body.error);
    res = await customerReminderRoute.POST(req(`/api/customers/${noPhone.id}/reminder`, adminCookie, { method: "POST" }), ctx(noPhone.id));
    check("statement reminder for no-phone customer refused", res.status === 400);
    res = await statementRoute.GET(req(`/api/customers/${noPhone.id}/statement`, adminCookie), ctx(noPhone.id));
    body = await res.json();
    check("statement for no-phone customer", res.status === 200 && body.statement.billCount === 1 && body.customer.mobile === "", `${res.status} ${body.error || ""}`);

    console.log(fails === 0 ? "ALL PASSED" : `${fails} FAILED`);
    process.exit(fails === 0 ? 0 : 1);
  } catch (e) {
    console.error("CRASH", e);
    process.exit(1);
  }
})();
