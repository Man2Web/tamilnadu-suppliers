// Two people (or two tabs) do the same thing at the same moment, WITHOUT a request key:
// the app's own rules must still let only one through. Throwaway copy tns_idem only.
import { applyMigration, both, check, err, load, nextPhone, owner, run, today } from "./helpers";

const r2 = (n: number) => Math.round(n * 100) / 100;
const oneOnly = (r: string[]) => r.filter((m) => m === "").length === 1;
const plain = (r: string[]) => r.every((m) => !/duplicate key|constraint|aborted|deadlock|syntax|SQL|already exists/i.test(m));

run("own rules", async () => {
  applyMigration();
  const { store, modulesStore, booksStore, q, one, company, product, billInput, bill, quote, send, returnAll, pay, readyToFinish } = await load();
  const logs = (id: string, action: string) => one("select count(*) from audit_logs where entity_id = $1 and action = $2", [id, action]);

  // ---------- money ----------
  {
    const b = await bill(await product());
    const total = (await store.getBill(b.id)).balanceDue;
    const r = await both(() => pay(b, total), () => pay(b, total));
    const paid = await one("select coalesce(sum(amount),0) from payments where bill_id = $1 and not is_reversed", [b.id]);
    const after = await store.getBill(b.id);
    check("two full payments at once: only one is taken", oneOnly(r) && paid === total, { r, paid, total });
    check("two full payments at once: the refusal is about the balance", r.some((m) => /balance is only|Nothing is left/.test(m)) && plain(r), r);
    check("two full payments at once: bill shows it paid once", after.balanceDue === 0 && r2(after.customerCredit || 0) === 0 && r2(after.amountPaid) === total, [after.balanceDue, after.customerCredit, after.amountPaid]);
  }
  {
    const b = await bill(await product());
    const total = (await store.getBill(b.id)).balanceDue;
    const part = r2(total * 0.6);
    const r = await both(() => pay(b, part), () => pay(b, part));
    const paid = await one("select coalesce(sum(amount),0) from payments where bill_id = $1", [b.id]);
    const after = await store.getBill(b.id);
    check("two payments that together are too much: one refused", oneOnly(r) && paid === part && plain(r), { r, paid });
    check("two payments: balance = total less what was taken", r2(after.balanceDue) === r2(total - part), [after.balanceDue, total, part]);
  }
  {
    // Different bills at the same moment: both must work, each with its own receipt number
    const bills = [await bill(await product()), await bill(await product()), await bill(await product()), await bill(await product())];
    const r = await Promise.all(bills.map((b) => err(() => pay(b, 10))));
    const numbers = await one("select count(distinct payment_number) from payments where bill_id = any($1)", [bills.map((b) => b.id)]);
    check("payments on four bills at once: all four saved with own numbers", r.every((m) => m === "") && numbers === 4, { r, numbers });
  }
  {
    const b = await bill(await product());
    const p = await pay(b, 100);
    const r = await both(() => store.reversePayment(p.id, "typed twice", owner), () => store.reversePayment(p.id, "typed twice", owner));
    check("take back a payment twice: once only", oneOnly(r) && r.some((m) => /already taken back/.test(m)), r);
    check("take back a payment twice: one line in the history", (await logs(b.id, "PAYMENT_REVERSED")) === 1);
    check("take back a payment twice: nothing counted as paid", (await store.getBill(b.id)).amountPaid === 0);
  }
  {
    const b = await bill(await product());
    await pay(b, 500, { paymentType: "SECURITY_DEPOSIT" });
    const r = await both(() => pay(b, 500, { paymentType: "DEPOSIT_REFUND" }), () => pay(b, 500, { paymentType: "DEPOSIT_REFUND" }));
    const given = await one("select count(*) from payments where bill_id = $1 and payment_type = 'DEPOSIT_REFUND'", [b.id]);
    check("give the deposit back twice: once only", oneOnly(r) && given === 1, { r, given });
  }

  // ---------- quotation to bill ----------
  {
    const p = await product();
    const qn = await quote(p);
    await store.setQuotationStatus(qn.id, "ACCEPTED", owner);
    const r = await both(() => store.convertQuotationToBill(qn.id, undefined, { actor: owner }), () => store.convertQuotationToBill(qn.id, undefined, { actor: owner }));
    check("make a bill from one quotation twice: one bill", oneOnly(r) && (await one("select count(*) from bills where source_quotation_id = $1", [qn.id])) === 1 && plain(r), r);
    const later = await err(() => store.convertQuotationToBill(qn.id, undefined, { actor: owner }));
    check("make a bill again later: refused in plain words", /already/.test(later) && plain([later]), later);
  }
  {
    // Bills made at the same moment: no number used twice, none skipped
    const p = await product(500);
    const made = await Promise.all([1, 2, 3, 4].map(() => bill(p, 5)));
    check("four bills at once: four different numbers", new Set(made.map((b) => b.billNumber)).size === 4, made.map((b) => b.billNumber));
  }

  // ---------- goods ----------
  {
    const p = await product(100);
    const b = await bill(p, 10);
    const r = await both(() => send(b, p, 10), () => send(b, p, 10));
    const after = await store.getProduct(p.id);
    check("send the same goods twice: once only", oneOnly(r) && r.some((m) => /already been sent/.test(m)), r);
    check("send the same goods twice: stock moved once", after.availableQuantity === 90 && after.rentedQuantity === 10 && after.totalOwnedQuantity === 100, [after.availableQuantity, after.rentedQuantity]);
    const back = await both(() => returnAll(b), () => returnAll(b));
    const home = await store.getProduct(p.id);
    check("goods coming back twice: once only", oneOnly(back) && home.availableQuantity === 100 && home.rentedQuantity === 0, { back, available: home.availableQuantity });
    check("goods coming back twice: one return", (await one("select count(*) from returns where gate_pass_id in (select id from gate_passes where bill_id = $1)", [b.id])) === 1);
  }

  {
    // A busy minute: new bills with an advance, payments, goods out and goods back all at the same moment.
    // Nobody may block anybody for good ("Someone else was changing the same record").
    const p = await product(5000);
    const old = await Promise.all(Array.from({ length: 6 }, () => bill(p, 10)));
    for (const b of old.slice(0, 3)) await send(b, p, 10);
    const before = await one("select count(*) from payments");
    const r = await Promise.all([
      ...[1, 2, 3, 4].map(() => err(() => store.createBill({ ...billInput(p, 5), advancePaid: 100, paymentMethod: "CASH", actor: owner }))),
      ...old.map((b) => err(() => pay(b, 50))),
      ...old.map((b) => err(() => pay(b, 60, { tdsAmount: 5 }))),
      ...old.slice(0, 3).map((b) => err(() => returnAll(b))),
      ...old.slice(3).map((b) => err(() => send(b, p, 10))),
    ]);
    const after = await store.getProduct(p.id);
    check("22 saves of all kinds at once: every one goes through", r.every((m) => m === ""), r.filter(Boolean));
    check("22 saves at once: money and stock are right", (await one("select count(*) from payments")) - before === 22 && after.availableQuantity === 4970 && after.rentedQuantity === 30, [after.availableQuantity, after.rentedQuantity]);
    let off = 0;
    for (const b of old) if (r2((await store.getBill(b.id)).amountPaid) !== 115) off++;
    check("22 saves at once: every bill shows all its payments", off === 0, `${off} of 6`);
  }

  // ---------- bill status ----------
  {
    const { b } = await readyToFinish();
    const r = await both(() => store.closeBill(b.id, {}, owner), () => store.closeBill(b.id, {}, owner));
    check("finish a bill twice: finished, one line in the history", (await store.getBill(b.id)).status === "CLOSED" && (await logs(b.id, "BILL_CLOSED")) === 1 && plain(r), { r, logs: await logs(b.id, "BILL_CLOSED") });
    const o = await both(() => store.reopenBill(b.id, "check", owner), () => store.reopenBill(b.id, "check", owner));
    check("open a finished bill again twice: once only", oneOnly(o) && (await logs(b.id, "BILL_REOPENED")) === 1, { o, logs: await logs(b.id, "BILL_REOPENED") });
    await store.closeBill(b.id, {}, owner);
    const d = await both(() => store.deleteFinishedBill(b.id, "wrong bill", owner), () => store.deleteFinishedBill(b.id, "wrong bill", owner));
    check("delete a finished bill twice: once only", oneOnly(d) && (await logs(b.id, "BILL_DELETED")) === 1 && d.some((m) => /already deleted/.test(m)), { d, logs: await logs(b.id, "BILL_DELETED") });
  }
  {
    const b = await bill(await product());
    const r = await both(() => store.cancelBill(b.id, "not needed", owner), () => store.cancelBill(b.id, "not needed", owner));
    check("cancel a bill twice: once only", oneOnly(r) && (await logs(b.id, "BILL_CANCELLED")) === 1 && r.some((m) => /already cancelled/.test(m)), { r, logs: await logs(b.id, "BILL_CANCELLED") });
  }
  {
    // Cancel while someone takes money or sends the goods: never a cancelled bill with money or goods on it
    let money = 0, goods = 0, open = 0;
    const seen: string[] = [];
    for (let i = 0; i < 4; i++) {
      const p = await product();
      const b1 = await bill(p);
      seen.push(...(await both(() => store.cancelBill(b1.id, "not needed", owner), () => pay(b1, 100))));
      const s1 = (await store.getBill(b1.id)).status;
      if (s1 === "CANCELLED" && (await one("select count(*) from payments where bill_id = $1 and not is_reversed", [b1.id])) > 0) money++;
      const b2 = await bill(p);
      seen.push(...(await both(() => store.cancelBill(b2.id, "not needed", owner), () => send(b2, p, 10))));
      const s2 = (await store.getBill(b2.id)).status;
      const out = await one("select count(*) from gate_passes where bill_id = $1", [b2.id]);
      if (s2 === "CANCELLED" && out > 0) goods++;
      if (s2 !== "CANCELLED" && out === 0) open++;
    }
    check("cancel + payment at the same moment: never a cancelled bill with money on it", money === 0, `${money} of 4`);
    check("cancel + send goods at the same moment: never a cancelled bill with goods out", goods === 0 && open === 0, `${goods} of 4`);
    check("cancel at the same moment: refusals in plain words", plain(seen), seen);
  }
  {
    // Finish while a payment is taken back: never finished with money still to pay
    let wrong = 0;
    for (let i = 0; i < 3; i++) {
      const { b } = await readyToFinish();
      const last = (await q("select id from payments where bill_id = $1 order by created_at desc limit 1", [b.id]))[0];
      await both(() => store.closeBill(b.id, {}, owner), () => store.reversePayment(last.id, "cheque came back", owner));
      const after = await store.getBill(b.id);
      if (after.status === "CLOSED" && after.balanceDue > 0) wrong++;
    }
    check("finish + take back payment at the same moment: never finished with money to pay", wrong === 0, `${wrong} of 3`);
  }

  // ---------- stock, purchases, vendors, books ----------
  {
    const p = await product(20);
    const r = await both(() => modulesStore.saveStockCount({ counts: [{ productId: p.id, counted: 35 }], createdBy: "t" }), () => modulesStore.saveStockCount({ counts: [{ productId: p.id, counted: 35 }], createdBy: "t" }));
    const after = await store.getProduct(p.id);
    check("stock count saved twice: 35 is 35", after.availableQuantity === 35 && after.totalOwnedQuantity === 35 && (await one("select count(*) from stock_entries where product_id = $1", [p.id])) === 2, { r, a: after.availableQuantity });
  }
  {
    const p = await product(0);
    const mk = (extra: object = {}) => modulesStore.createPurchase({ vendorName: "Idem Vendor", companyId: company.id, purchaseDate: today, items: [{ productId: p.id, itemName: p.name, quantity: 10, rate: 50, gstRate: 0, amount: 500 }], createdBy: "t", ...extra });
    const pur = await mk();
    const add = await both(() => modulesStore.addPurchaseToStock(pur.id, "t"), () => modulesStore.addPurchaseToStock(pur.id, "t"));
    check("add a purchase to stock twice: once only", oneOnly(add) && (await store.getProduct(p.id)).availableQuantity === 10, add);
    const undo = await both(() => modulesStore.undoPurchaseStock(pur.id, "t"), () => modulesStore.undoPurchaseStock(pur.id, "t"));
    check("take a purchase out of stock twice: once only", oneOnly(undo) && (await store.getProduct(p.id)).availableQuantity === 0, undo);
    const pays = await both(() => booksStore.createVendorPayment({ purchaseId: pur.id, amount: 500, paidThrough: "CASH", paymentDate: today }), () => booksStore.createVendorPayment({ purchaseId: pur.id, amount: 500, paidThrough: "CASH", paymentDate: today }));
    check("pay a purchase in full twice: once only, plain words", oneOnly(pays) && pays.some((m) => /already fully paid/.test(m)), pays);
    const [a, b, c] = [await mk(), await mk(), await mk()];
    const three = await Promise.all([a, b, c].map((x) => err(() => booksStore.createVendorPayment({ purchaseId: x.id, amount: 100, paidThrough: "CASH", paymentDate: today }))));
    check("pay three purchases at once: all three saved", three.every((m) => m === ""), three);
    const buys = await Promise.all([1, 2, 3].map(() => err(() => mk())));
    check("three purchases at once: all three saved", buys.every((m) => m === ""), buys);
    const exp = await Promise.all([1, 2, 3].map(() => err(() => booksStore.createExpense({ category: "FUEL", amount: 10, paidThrough: "CASH", expenseDate: today, companyId: company.id }))));
    check("three expenses at once: all three saved", exp.every((m) => m === ""), exp);
    let paidGone = 0;
    for (let i = 0; i < 3; i++) {
      const d = await mk();
      await both(() => modulesStore.deletePurchase(d.id), () => booksStore.createVendorPayment({ purchaseId: d.id, amount: 100, paidThrough: "CASH", paymentDate: today }));
      const there = await one("select count(*) from purchases where id = $1", [d.id]);
      const paid = await one("select count(*) from vendor_payments where purchase_id = $1", [d.id]);
      if (!there && paid) paidGone++;
    }
    check("delete a purchase while it is being paid: never a payment for a purchase that is gone", paidGone === 0, `${paidGone} of 3`);
    const del = await mk();
    const dd = await both(() => modulesStore.deletePurchase(del.id), () => modulesStore.deletePurchase(del.id));
    check("delete a purchase twice: once only, plain words", dd.filter((m) => m === "").length >= 1 && plain(dd) && (await one("select count(*) from purchases where id = $1", [del.id])) === 0, dd);
  }

  // ---------- lists ----------
  {
    const mobile = nextPhone();
    const r = await both(() => store.createCustomer({ name: "Same Phone A", mobile }), () => store.createCustomer({ name: "Same Phone B", mobile }));
    check("two customers with one phone at once: only one", oneOnly(r) && (await one("select count(*) from customers where mobile = $1", [mobile])) === 1 && plain(r), r);
    const acc = `Same Account ${Date.now()}`;
    const ac = await both(() => booksStore.saveMoneyAccount({ name: acc, kind: "CASH" }), () => booksStore.saveMoneyAccount({ name: acc, kind: "CASH" }));
    check("two bank accounts with one name at once: only one", oneOnly(ac) && (await one("select count(*) from money_accounts where name = $1", [acc])) === 1 && plain(ac), ac);
    const name = `Same Item ${Date.now()}`;
    const i = await both(() => store.createProduct({ name, sizeSpec: "Big" }), () => store.createProduct({ name, sizeSpec: "Big" }));
    check("two items with one name and size at once: only one", oneOnly(i) && (await one("select count(*) from products where name = $1", [name])) === 1 && plain(i), i);
  }
});
