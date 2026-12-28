// Every saving route of the app, through its real handler with a real sign-in: the same press sent twice at the same
// moment and once more later must save ONE time and give the same reply. Throwaway copy tns_idem only.
import * as XLSX from "xlsx";
import { applyMigration, asOwner, check, load, nextPhone, ROOT, run, today } from "./helpers";
import { ALLOWED, savingRoutes, WAITING } from "./routes-list";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Any = any;
type Adds = Record<string, number>;
interface Case {
  /** "bills/[id]/payments POST" */
  route: string;
  what: string;
  id?: string;
  body?: Any;
  form?: () => FormData;
  /** What ONE save changes: rows per table, pieces in the godown (stock) and out (rented), numbers used. Nothing else may change. */
  adds: Adds;
  /** What the new press later adds, when that is not the same again (the customer is already saved by then). */
  addsAgain?: Adds;
  /** A new press later (new key): more = saved again, refused = plain-words no, same = fine but nothing more. */
  next: "more" | "refused" | "same";
}

run("saving routes", async () => {
  applyMigration();
  const kit = await load();
  const { store, modulesStore, booksStore, q, one, company, product, billInput, bill, quote, send, returnAll, pay, readyToFinish } = kit;
  const { createSessionToken, SESSION_COOKIE_NAME } = await import("@/lib/auth/session");
  const boss = (await q("select id from users where role = 'SUPER_ADMIN' and status = 'ACTIVE' limit 1"))[0].id;
  const cookieFor = async (userId: string) => {
    const user = await store.getUser(userId);
    const session = await store.createSession(userId, "test", "127.0.0.1");
    return { cookie: `${SESSION_COOKIE_NAME}=${await createSessionToken({ ...user, mustChangePassword: false }, session.id)}`, session };
  };
  const { cookie } = await cookieFor(boss);
  await q("update users set must_change_password = false where id = $1", [boss]);

  const tables = (await q("select table_name t from information_schema.tables where table_schema = 'public' and table_type = 'BASE TABLE' and table_name not in ('request_keys', 'login_rate_limits') order by 1")).map((r) => r.t);
  const countSql = tables.map((t: string) => `select '${t}' k, count(*)::numeric n from "${t}"`).join(" union all ") +
    " union all select 'stock', coalesce(sum(available_quantity), 0) from products" +
    " union all select 'rented', coalesce(sum(rented_quantity), 0) from products" +
    " union all select 'numbers', (select coalesce(sum(next_no), 0) from document_sequences) + (select coalesce(sum(next_quotation_no + next_gate_pass_no), 0) from companies)";
  const snapshot = async () => Object.fromEntries((await q(countSql)).map((r) => [r.k, Number(r.n)])) as Adds;
  const change = (a: Adds, b: Adds) => Object.fromEntries(Object.keys(b).filter((k) => b[k] !== a[k]).map((k) => [k, b[k] - a[k]])) as Adds;
  const same = (a: Adds, b: Adds) => JSON.stringify(Object.entries(a).sort()) === JSON.stringify(Object.entries(b).sort());

  const modules = new Map<string, Any>();
  const press = async (c: Case, key: string | null) => {
    const [file, method] = c.route.split(" ");
    const headers: Record<string, string> = { cookie };
    if (!c.form) headers["content-type"] = "application/json";
    if (key) headers["Idempotency-Key"] = key;
    const req = new Request(`http://localhost/api/${file.replace("[id]", c.id || "")}`, { method, headers, body: c.form ? c.form() : c.body === undefined ? undefined : JSON.stringify(c.body) });
    const res: Response = await modules.get(file)[method](req, { params: Promise.resolve({ id: c.id }) });
    return { status: res.status, ok: res.ok, text: await res.text(), replay: res.headers.get("Idempotent-Replay") === "true" };
  };

  const done = new Set<string>();
  const test = async (c: Case) => {
    done.add(c.route);
    const file = c.route.split(" ")[0];
    if (!modules.has(file)) modules.set(file, await import(`${ROOT}/src/app/api/${file}/route`));
    const before = await snapshot();
    const key = crypto.randomUUID();
    const two = await Promise.all([press(c, key), press(c, key)]);
    const later = await press(c, key);
    const once = change(before, await snapshot());
    const ok = two[0].ok && [two[1], later].every((r) => r.status === two[0].status && r.text === two[0].text);
    const worked = two.filter((r) => !r.replay).length === 1 && later.replay;
    check(`${c.route}: ${c.what}, pressed twice and sent again = saved once`, ok && worked && same(once, c.adds), {
      changed: once, expected: c.adds, replies: [...two, later].map((r) => `${r.status}${r.replay ? " again" : ""} ${r.text.slice(0, 120)}`),
    });
    const mid = await snapshot();
    const fresh = await press(c, crypto.randomUUID());
    const more = change(mid, await snapshot());
    const right =
      c.next === "refused" ? fresh.status >= 400 && fresh.status < 500 && same(more, {}) && !/duplicate key|constraint|SQL/i.test(fresh.text)
      : c.next === "same" ? fresh.ok && same(more, {})
      : fresh.ok && same(more, c.addsAgain || c.adds);
    check(`${c.route}: a new press later = ${c.next === "more" ? "saved again" : c.next === "same" ? "nothing more" : "refused"}`, right && !fresh.replay, { changed: more, reply: `${fresh.status} ${fresh.text.slice(0, 160)}` });
    return two[0].text ? JSON.parse(two[0].text) : null;
  };

  const LOG = { audit_logs: 1 };
  const reason = { reason: "Idempotency test" };

  // ---------- quotations ----------
  const p = await product(1000);
  const form = (over: Any = {}) => ({ ...billInput(p, 5), ...over });
  // A new customer typed on a quotation or bill is saved in Customers with it (only once)
  const quotation = { quotations: 1, quotation_branches: 1, quotation_items: 1, numbers: 1, ...LOG };
  const newBill = { bills: 1, bill_branches: 1, bill_items: 1, numbers: 1 };
  await test({ route: "quotations POST", what: "new quotation", body: form(), adds: { ...quotation, customers: 1 }, addsAgain: quotation, next: "more" });
  const qn = await quote(p, 5);
  await test({ route: "quotations/[id] PUT", what: "change a quotation", id: qn.id, body: { customerName: "Idem Changed" }, adds: LOG, next: "same" });
  await test({ route: "quotations/[id] PATCH", what: "customer said OK", id: qn.id, body: { status: "ACCEPTED" }, adds: LOG, next: "same" });
  await test({ route: "quotations/[id]/convert POST", what: "make the bill", id: qn.id, body: {}, adds: { ...newBill, audit_logs: 2 }, next: "refused" });
  const q2 = await quote(p, 5);
  await test({ route: "quotations/[id]/revise POST", what: "new version of a quotation", id: q2.id, body: { ...form(), revisionReason: "test" }, adds: LOG, next: "same" });

  // ---------- bills ----------
  await test({ route: "bills POST", what: "new bill", body: form(), adds: { ...newBill, ...LOG, customers: 1 }, addsAgain: { ...newBill, ...LOG }, next: "more" });
  await test({ route: "bills POST", what: "new bill with an advance", body: form({ advancePaid: 100, paymentMethod: "CASH" }), adds: { ...newBill, payments: 1, audit_logs: 2, customers: 1 }, addsAgain: { ...newBill, payments: 1, audit_logs: 2 }, next: "more" });
  const b1 = await bill(p, 5);
  await test({ route: "bills/[id] PUT", what: "change the notes", id: b1.id, body: { notes: "Idem note" }, adds: LOG, next: "more" });
  await test({ route: "bills/[id] PATCH", what: "change the notes", id: b1.id, body: { notes: "Idem note 2" }, adds: LOG, next: "more" });
  await test({ route: "bills/[id]/parties POST", what: "change Billed to", id: b1.id, body: { customerName: "Idem New Name", customerPhone: b1.customerPhone }, adds: LOG, next: "same" });
  await test({ route: "bills/[id]/sent POST", what: "bill given to the customer", id: b1.id, adds: LOG, next: "same" });
  await test({ route: "bills/[id]/reminder POST", what: "payment reminder", id: b1.id, adds: LOG, next: "more" });
  await test({ route: "bills/[id]/payments POST", what: "take ₹50", id: b1.id, body: { amount: 50, paymentType: "RENTAL_PAYMENT", paymentMethod: "CASH", paymentDate: today }, adds: { payments: 1, ...LOG }, next: "more" });
  await test({ route: "bills/[id]/payments POST", what: "take ₹90 with ₹10 TDS", id: b1.id, body: { amount: 90, tdsAmount: 10, paymentType: "RENTAL_PAYMENT", paymentMethod: "CASH", paymentDate: today }, adds: { payments: 2, audit_logs: 2 }, next: "more" });
  {
    const left = (await store.getBill(b1.id)).balanceDue;
    await test({ route: "bills/[id]/payments POST", what: "take all that is left", id: b1.id, body: { amount: left, paymentType: "RENTAL_PAYMENT", paymentMethod: "UPI", paymentDate: today }, adds: { payments: 1, ...LOG }, next: "refused" });
    check("the bill is paid exactly", (await store.getBill(b1.id)).balanceDue === 0 && Number((await store.getBill(b1.id)).customerCredit || 0) === 0);
  }
  const wrongPay = await pay(await bill(p, 5), 70);
  await test({ route: "payments/[id]/reverse POST", what: "take back a payment", id: wrongPay.id, body: reason, adds: LOG, next: "refused" });
  await test({ route: "bills/[id]/dispatch POST", what: "send 5 pieces", id: b1.id, body: { items: [{ productId: p.id, quantity: 5 }] }, adds: { gate_passes: 1, gate_pass_items: 1, inventory_movements: 1, numbers: 1, stock: -5, rented: 5, ...LOG }, next: "refused" });
  await test({ route: "bills/[id]/amend POST", what: "2 more days", id: b1.id, body: { additionalRentalDays: 2, reason: "Kept longer" }, adds: LOG, next: "more" });
  {
    const gi = (await store.getGatePassesByBillId(b1.id))[0].items[0];
    await test({
      route: "bills/[id]/returns POST", what: "5 pieces come back", id: b1.id,
      body: { returnDate: today, items: [{ gatePassItemId: gi.id, productId: p.id, itemName: p.name, goodQuantity: 5 }] },
      adds: { returns: 1, return_items: 1, inventory_movements: 1, stock: 5, rented: -5, ...LOG }, next: "refused",
    });
  }
  const { b: b2 } = await readyToFinish();
  await test({ route: "bills/[id]/close POST", what: "finish the bill", id: b2.id, body: {}, adds: LOG, next: "same" });
  await test({ route: "bills/[id]/reopen POST", what: "open it again", id: b2.id, body: reason, adds: LOG, next: "refused" });
  await store.closeBill(b2.id, {}, { id: boss, name: "T", role: "SUPER_ADMIN" });
  await test({ route: "bills/[id]/cancel POST", what: "delete a finished bill", id: b2.id, body: reason, adds: LOG, next: "refused" });
  const b3 = await bill(p, 5);
  await test({ route: "bills/[id]/cancel POST", what: "cancel an open bill", id: b3.id, body: reason, adds: LOG, next: "refused" });
  await test({ route: "whatsapp/share POST", what: "bill sent on WhatsApp", body: { documentType: "BILL", documentId: (await bill(p, 5)).id, phone: "9876543210" }, adds: LOG, next: "same" });
  {
    // The bill editing screen: tested as soon as its route is wrapped (see WAITING in routes-list.ts)
    const b4 = await bill(p, 5);
    const line = (await store.getBill(b4.id)).documentLines[0];
    if (!WAITING.includes("bills/[id]/items POST") || savingRoutes().find((r) => r.route === "bills/[id]/items POST")?.wrapped) {
      await test({ route: "bills/[id]/items POST", what: "edit the items", id: b4.id, body: { lines: [{ id: line.id, quantity: 7, unitPrice: 100 }] }, adds: LOG, next: "same" });
    } else console.log("NOTE bills/[id]/items POST is not wrapped yet, so it is not tested here");
  }

  // ---------- customers, companies, people ----------
  const cust = await test({ route: "customers POST", what: "new customer", body: { name: "Idem Customer", mobile: nextPhone() }, adds: { customers: 1 }, next: "refused" });
  await test({ route: "customers POST", what: "new customer without a phone", body: { name: "Idem No Phone" }, adds: { customers: 1 }, next: "more" });
  await test({ route: "customers/[id] PUT", what: "change a customer", id: cust.id, body: { name: "Idem Customer 2" }, adds: LOG, next: "same" });
  {
    const owing = await bill(p, 5);
    const c = await store.getBill(owing.id);
    let id = c.customerId;
    if (!id || !(await store.getCustomer(id))) {
      id = cust.id;
      await q("update bills set customer_id = $1 where id = $2", [id, owing.id]);
    }
    await store.markBillSent(owing.id, { id: boss, name: "T", role: "SUPER_ADMIN" });
    await test({ route: "customers/[id]/reminder POST", what: "remind the customer", id, adds: LOG, next: "more" });
  }
  const rate = await test({ route: "customer-rates POST", what: "special rate", body: { customerId: cust.id, customerName: cust.name, productId: p.id, productName: p.name, rate: 8 }, adds: { customer_rates: 1 }, next: "same" });
  await test({ route: "customer-rates/[id] DELETE", what: "remove the special rate", id: rate.id, adds: { customer_rates: -1 }, next: "same" });
  const co = await test({ route: "companies POST", what: "new company", body: { name: "Idem Company", displayName: "Idem Company", invoicePrefix: "IDC", quotationPrefix: "IDQ", gatePassPrefix: "IDG", gstType: "NON_GST", address: "Test street", phone: "9876543210", state: "Tamil Nadu" }, adds: { companies: 1, numbers: 2 }, next: "refused" });
  await test({ route: "companies/[id] PUT", what: "change a company", id: co.id, body: { address: "Other street" }, adds: LOG, next: "same" });
  await test({ route: "companies/[id] DELETE", what: "delete a company", id: co.id, adds: { companies: -1, numbers: -2 }, next: "same" });
  const typedPassword = `Idem-${Date.now()}-pw`;
  const user = await test({ route: "users POST", what: "new account", body: { name: "Idem User", username: `idem${Date.now()}`, password: typedPassword, role: "EMPLOYEE", permissions: ["products:view"] }, adds: { users: 1 }, next: "refused" });
  await test({ route: "users/[id] PUT", what: "change an account", id: user.id, body: { name: "Idem User 2" }, adds: {}, next: "same" });
  await test({ route: "users/[id] PATCH", what: "set a new password", id: user.id, body: { action: "reset-password", password: `${typedPassword}2` }, adds: {}, next: "same" });
  {
    // On / off is the one that would undo itself if it ran twice
    await test({ route: "users/[id] PATCH", what: "switch an account off", id: user.id, body: { action: "toggle-status" }, adds: {}, next: "same" });
    check("users/[id] PATCH: off (one press), then on again (new press)", (await store.getUser(user.id)).status === "ACTIVE");
  }
  const { session } = await cookieFor(user.id);
  await test({ route: "admin/sessions/[id]/reject POST", what: "sign a person out", id: session.id, adds: {}, next: "refused" });
  await q("delete from sessions where user_id = $1", [user.id]);
  await test({ route: "users/[id] DELETE", what: "delete an account", id: user.id, adds: { users: -1 }, next: "refused" });
  await test({ route: "shortcuts PUT", what: "save my shortcuts", body: { shortcuts: [{ key: "q", href: "/quotations/create" }] }, adds: {}, next: "same" });

  // ---------- items and stock ----------
  const stamp = Date.now();
  const p2 = await test({ route: "products POST", what: "new item with 20 in stock", body: { name: `Idem New ${stamp}`, defaultRentalRate: 5, totalOwnedQuantity: 20 }, adds: { products: 1, stock_entries: 1, inventory_movements: 1, stock: 20 }, next: "refused" });
  const quick = await test({ route: "products/quick POST", what: "new item from the bill screen", body: { name: `Idem Quick ${stamp}`, rate: 5, quantity: 10 }, adds: { products: 1, stock_entries: 1, inventory_movements: 1, stock: 10 }, next: "same" });
  await test({ route: "products PUT", what: "change an item", body: { id: p2.id, defaultRentalRate: 6 }, adds: {}, next: "same" });
  await test({ route: "products/[id] PUT", what: "change an item", id: p2.id, body: { defaultRentalRate: 7 }, adds: {}, next: "same" });
  await test({ route: "products/[id] PATCH", what: "change an item", id: p2.id, body: { defaultRentalRate: 8 }, adds: {}, next: "same" });
  const unused = await store.createProduct({ name: `Idem Unused ${stamp}` });
  await test({ route: "products/[id] DELETE", what: "delete an unused item", id: unused.id, adds: { products: -1 }, next: "refused" });
  await test({ route: "stock-entries POST", what: "10 pieces in", body: { productId: p2.id, entryType: "STOCK_IN", quantity: 10 }, adds: { stock_entries: 1, inventory_movements: 1, stock: 10 }, next: "more" });
  await test({ route: "stock-entries/count POST", what: "55 counted", body: { counts: [{ productId: p2.id, counted: 55 }] }, adds: { stock_entries: 1, inventory_movements: 1, stock: 15 }, next: "same" });
  await test({ route: "categories POST", what: "new category", body: { name: `Idem Cat ${stamp}` }, adds: { categories: 1 }, next: "refused" });
  await test({ route: "categories PATCH", what: "rename a category", body: { from: `Idem Cat ${stamp}`, to: `Idem Dog ${stamp}` }, adds: {}, next: "refused" });

  // ---------- purchases, vendors, expenses, bank ----------
  const vendor = await test({ route: "vendors POST", what: "new vendor", body: { name: `Idem Vendor ${stamp}` }, adds: { vendors: 1 }, next: "more" });
  await test({ route: "vendors/[id] PUT", what: "change a vendor", id: vendor.id, body: { name: `Idem Vendor ${stamp}`, supplies: "Chairs" }, adds: {}, next: "same" });
  const buy = { vendorId: vendor.id, vendorName: vendor.name, companyId: company.id, purchaseDate: today, items: [{ productId: p2.id, itemName: p2.name, quantity: 4, rate: 100, gstRate: 0 }] };
  await test({ route: "purchases POST", what: "purchase added to stock and paid", body: { ...buy, addToStock: true, paidNow: { amount: 400, paidThrough: "CASH" } }, adds: { purchases: 1, vendor_payments: 1, stock_entries: 1, inventory_movements: 1, stock: 4 }, next: "more" });
  const pur = await modulesStore.createPurchase(buy);
  await test({ route: "purchases/[id] PUT", what: "change a purchase", id: pur.id, body: { vendorId: vendor.id, vendorName: vendor.name, notes: "Idem" }, adds: {}, next: "same" });
  await test({ route: "purchases/[id] POST", what: "add to stock", id: pur.id, body: { action: "add-to-stock" }, adds: { stock_entries: 1, inventory_movements: 1, stock: 4 }, next: "refused" });
  await test({ route: "purchases/[id] POST", what: "take out of stock", id: pur.id, body: { action: "undo-stock" }, adds: { stock_entries: 1, inventory_movements: 1, stock: -4 }, next: "refused" });
  const vp = await test({ route: "vendor-payments POST", what: "pay the vendor in full", body: { purchaseId: pur.id, amount: 400, paidThrough: "CASH", paymentDate: today }, adds: { vendor_payments: 1 }, next: "refused" });
  await test({ route: "vendor-payments/[id] DELETE", what: "delete the payment", id: vp.id, adds: { vendor_payments: -1 }, next: "refused" });
  await test({ route: "purchases/[id] DELETE", what: "delete the purchase", id: pur.id, adds: { purchases: -1 }, next: "refused" });
  const spare = await modulesStore.saveVendor({ name: `Idem Spare ${stamp}` });
  await test({ route: "vendors/[id] DELETE", what: "delete a vendor", id: spare.id, adds: { vendors: -1 }, next: "same" });
  const spent = { category: "FUEL", amount: 250, paidThrough: "CASH", expenseDate: today, companyId: company.id };
  const ex = await test({ route: "expenses POST", what: "₹250 diesel", body: spent, adds: { expenses: 1 }, next: "more" });
  await test({ route: "expenses/[id] PUT", what: "change an expense", id: ex.id, body: { ...spent, amount: 260 }, adds: {}, next: "same" });
  await test({ route: "expenses/[id] DELETE", what: "delete an expense", id: ex.id, adds: { expenses: -1 }, next: "refused" });
  const acc = await test({ route: "banking/accounts POST", what: "new account", body: { name: `Idem Bank ${stamp}`, kind: "BANK", accountLast4: "1234" }, adds: { money_accounts: 1 }, next: "refused" });
  await test({ route: "banking/accounts/[id] PUT", what: "change an account", id: acc.id, body: { name: `Idem Bank ${stamp}`, kind: "BANK", accountLast4: "4321" }, adds: {}, next: "same" });
  const me = await test({ route: "banking/entries POST", what: "owner puts ₹1,000 in", body: { entryType: "OWNER_IN", amount: 1000, toAccountId: acc.id, entryDate: today }, adds: { money_entries: 1 }, next: "more" });
  await test({ route: "banking/entries/[id] DELETE", what: "delete the entry", id: me.id, adds: { money_entries: -1 }, next: "refused" });
  const acc2 = await booksStore.saveMoneyAccount({ name: `Idem Cash ${stamp}`, kind: "CASH" });
  await test({ route: "banking/accounts/[id] DELETE", what: "remove an account", id: acc2.id, adds: { money_accounts: -1 }, next: "refused" });

  // ---------- e-way bills, files, years, old records ----------
  const eway = { ewayBillNumber: String(stamp).slice(-12).padStart(12, "3"), ewayDate: today, billId: b1.id };
  const ew = await test({ route: "eway-bills POST", what: "new e-way bill", body: eway, adds: { eway_bills: 1 }, next: "refused" });
  await test({ route: "eway-bills/[id] PUT", what: "change an e-way bill", id: ew.id, body: { ...eway, vehicleNumber: "TN72AB1234" }, adds: {}, next: "same" });
  await test({ route: "eway-bills/[id] DELETE", what: "delete an e-way bill", id: ew.id, adds: { eway_bills: -1 }, next: "same" });
  const upload = () => {
    const f = new FormData();
    f.set("entityType", "BILL");
    f.set("entityId", b1.id);
    f.set("file", new File([new Uint8Array(200_000).fill(7)], "photo.png", { type: "image/png" }));
    return f;
  };
  const att = await test({ route: "attachments POST", what: "photo on a bill", form: upload, adds: { attachments: 1 }, next: "more" });
  await test({ route: "attachments/[id] DELETE", what: "delete a photo", id: att.id, adds: { attachments: -1 }, next: "same" });
  const fy = await test({ route: "financial-years POST", what: "new year", body: { label: "2040-41", startDate: "2040-04-01", endDate: "2041-03-31" }, adds: { financial_years: 1 }, next: "refused" });
  await test({ route: "financial-years/[id] DELETE", what: "delete a year", id: fy.id, adds: { financial_years: -1 }, next: "same" });
  const book = () => {
    const wb = XLSX.utils.book_new();
    const sheet = (name: string, rows: unknown[][]) => XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(rows), name);
    sheet("Customers", [["Name", "Mobile"], ["Idem Import", "9500012345"]]);
    sheet("Bills", [
      ["Bill Number", "Bill Date", "Customer Name", "Customer Mobile", "Item Name", "Quantity", "Days", "Rate", "GST %"],
      [`IDEM-${stamp}`, "15/03/2025", "Idem Import", "9500012345", "Spoon", 10, 1, 10, 0],
    ]);
    sheet("Payments", [["Bill Number", "Payment Date", "Amount", "Method"], [`IDEM-${stamp}`, "16/03/2025", 50, "Cash"]]);
    const f = new FormData();
    f.set("action", "execute");
    f.set("defaultCompanyId", company.id);
    f.set("file", new File([new Uint8Array(XLSX.write(wb, { type: "buffer", bookType: "xlsx" }))], "old.xlsx"));
    return f;
  };
  await test({ route: "records/import POST", what: "old records", form: book, adds: { customers: 1, bills: 1, bill_branches: 1, bill_items: 1, payments: 1, audit_logs: 2 }, next: "refused" });

  // ---------- nothing left out, nothing secret kept ----------
  const all = savingRoutes().map((r) => r.route).filter((r) => !ALLOWED.includes(r));
  const missing = all.filter((r) => !done.has(r) && !WAITING.includes(r));
  check(`every saving route of the app is tested here (${done.size} of ${all.length})`, missing.length === 0, missing);
  check("no password or password code is kept with the replies", asOwner("-c", `select count(*) from request_keys where response_body ~* 'password_?hash|scrypt' or response_body like '%${typedPassword}%' or body_hash like '%${typedPassword}%'`) === "0");
  check("no key is left half done", (await one("select count(*) from request_keys where state <> 'done'")) === 0);
  const odd = await one("select count(*) from products where available_quantity < 0 or total_owned_quantity <> available_quantity + rented_quantity + damaged_quantity + missing_quantity + reserved_quantity + maintenance_quantity");
  check("stock adds up for every item", odd === 0, odd);
  void quick; void returnAll; void send;
});
