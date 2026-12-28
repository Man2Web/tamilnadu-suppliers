// Give money back (REFUND / credit note) and TDS cut by the customer. Throwaway copy tns_items only.
import store from "@/lib/db/store";
import booksStore from "@/lib/db/booksStore";
import { buildLedger } from "@/lib/books/banking";
import { buildBooksDashboard } from "@/lib/books/dashboard";

if (!String(process.env.DATABASE_URL).endsWith("/tns_items")) { console.log("REFUSING: not the test copy"); process.exit(2); }
let fails = 0;
const check = (name: string, ok: boolean, extra = "") => { if (!ok) fails++; console.log(`${ok ? "PASS" : "FAIL"} ${name} ${extra}`); };
const actor = { id: "test", name: "Test Owner", role: "SUPER_ADMIN" };
const r2 = (n: number) => Math.round(n * 100) / 100;
const err = async (f: () => Promise<any>) => { try { await f(); return ""; } catch (e) { return (e as Error).message; } };
const today = new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10);

(async () => {
  try {
    const company = (await store.getCompanies()).find((c: any) => c.isActive !== false && c.gstType === "GST")!;
    const [pA] = (await store.getProducts()).filter((p: any) => p.isActive !== false && Number(p.availableQuantity) >= 20);
    const makeDone = async (rate: number) => {
      const b = await store.createBill({ companyId: company.id, customerName: "Money Test", customerPhone: "9" + String(Date.now()).slice(-9),
        rentalStartDate: today, rentalEndDate: today, documentLines: [{ entryType: "product", productId: pA.id, itemName: pA.name, quantity: 10, unitPrice: rate }], actor });
      const g = (await store.getBill(b.id))!;
      await store.createGatePass({ companyId: g.companyId, customerId: g.customerId, customerName: g.customerName, destinationBranch: "Main Branch",
        destinationAddress: g.customerAddress, billId: g.id, expectedReturnDate: g.expectedReturnDate, actor, items: [{ productId: pA.id, itemName: pA.name, quantityDispatched: 10 }] });
      const gp = (await store.getGatePassesByBillId(g.id))[0];
      await store.recordBillReturn(g.id, { returnDate: today, items: gp.items!.map((gi: any) => ({ gatePassItemId: gi.id, productId: gi.productId, itemName: gi.itemName, goodQuantity: gi.quantityDispatched })) }, actor);
      return g.id;
    };

    // ---- Give money back
    const id = await makeDone(100); // 10 x 100 = 1000 + 18% = 1180
    const b0 = (await store.getBill(id))!;
    check("bill total", b0.grandTotal === 1180, String(b0.grandTotal));
    check("no extra paid: give back refused", /nothing to give back/.test(await err(() => store.recordPayment({ billId: id, paymentType: "REFUND", amount: 10, paymentMethod: "CASH", actor }))));
    await store.recordPayment({ billId: id, paymentType: "RENTAL_PAYMENT", amount: 1180, paymentMethod: "CASH", actor });
    await store.closeBill(id, { actor }, actor);
    const line = (await store.getBill(id))!.documentLines!.find((l: any) => l.entryType !== "note")!;
    await store.changeBillItems(id, { lines: [{ id: line.id, quantity: 10, unitPrice: 80 }], allowFinished: true }, actor); // 800 + 18% = 944
    const b1 = (await store.getBill(id))!;
    check("lower total: 236 extra paid", r2(b1.customerCredit) === 236 && b1.balanceDue === 0 && b1.status === "PENDING_SETTLEMENT", `${b1.customerCredit} ${b1.balanceDue} ${b1.status}`);
    check("more than the extra refused", /only ₹236.00 more/.test(await err(() => store.recordPayment({ billId: id, paymentType: "REFUND", amount: 300, paymentMethod: "CASH", actor }))));
    const refund = await store.recordPayment({ billId: id, paymentType: "REFUND", amount: 236, paymentMethod: "UPI", actor });
    check("credit note number", /^CN-\d{6}-\d{3}$/.test(refund.paymentNumber || ""), refund.paymentNumber);
    const b2 = (await store.getBill(id))!;
    check("after giving back: nothing extra, fully paid", Number(b2.customerCredit) === 0 && b2.balanceDue === 0 && b2.paymentStatus === "FULLY_PAID" && r2(b2.amountPaid) === 944, `${b2.customerCredit} ${b2.balanceDue} ${b2.paymentStatus} paid ${b2.amountPaid}`);
    await store.closeBill(id, { actor }, actor);
    check("finished after giving back", (await store.getBill(id))!.status === "CLOSED");

    // Cash book and Home
    const accounts = await booksStore.getMoneyAccounts();
    const pays = await store.getPayments(id);
    const ledger = buildLedger({ accounts, payments: pays });
    const outLine = ledger.find((l) => l.sourceId === refund.id);
    check("cash book: money given back is money out", !!outLine && outLine.moneyOut === 236 && outLine.moneyIn === 0, JSON.stringify(outLine));
    const dash = buildBooksDashboard([b2] as any, pays, { today });
    check("Home: received is net of money given back", r2(dash.thisMonth.received) === 944, JSON.stringify((dash as any).thisMonth));

    // Taking back the credit note on a finished bill opens it again (money to give back again)
    await store.reversePayment(refund.id, "test", actor);
    const b3 = (await store.getBill(id))!;
    check("take back credit note: open again with extra paid", b3.status === "PENDING_SETTLEMENT" && r2(b3.customerCredit) === 236, `${b3.status} ${b3.customerCredit}`);

    // ---- TDS
    const t = await makeDone(100); // 1180
    check("TDS + amount above balance refused", /together/.test(await err(() => store.recordPayment({ billId: t, paymentType: "RENTAL_PAYMENT", amount: 1160, tdsAmount: 40, paymentMethod: "BANK_TRANSFER", actor }))));
    await store.recordPayment({ billId: t, paymentType: "RENTAL_PAYMENT", amount: 1000, tdsAmount: 20, paymentMethod: "BANK_TRANSFER", actor });
    const tb = (await store.getBill(t))!;
    check("payment + TDS settle together", r2(tb.balanceDue) === 160 && r2(tb.amountPaid) === 1020, `${tb.balanceDue} ${tb.amountPaid}`);
    const tps = (await store.getPayments(t)).filter((p: any) => !p.isReversed);
    const tdsRow = tps.find((p: any) => p.paymentType === "TDS")!;
    check("TDS line saved apart", !!tdsRow && tdsRow.amount === 20 && tdsRow.paymentMethod === "TDS" && /^TDS-/.test(tdsRow.paymentNumber || "") && !tdsRow.moneyAccountId, JSON.stringify(tdsRow));
    const tl = buildLedger({ accounts, payments: tps });
    check("cash book: TDS is not money in", !tl.some((l) => l.sourceId === tdsRow.id) && tl.reduce((s, l) => s + l.moneyIn, 0) === 1000);
    const tdash = buildBooksDashboard([tb] as any, tps, { today });
    check("Home: TDS not counted as received", r2((tdash as any).thisMonth.received) === 1000, JSON.stringify((tdash as any).thisMonth));
    check("TDS alone above balance refused", /balance is only/.test(await err(() => store.recordPayment({ billId: t, paymentType: "TDS", amount: 200, actor }))));
    await store.recordPayment({ billId: t, paymentType: "TDS", amount: 10, actor });
    await store.recordPayment({ billId: t, paymentType: "RENTAL_PAYMENT", amount: 150, paymentMethod: "CASH", actor });
    const tc = (await store.getBill(t))!;
    check("TDS alone + rest: fully paid", tc.balanceDue === 0 && tc.paymentStatus === "FULLY_PAID", `${tc.balanceDue} ${tc.paymentStatus}`);
    await store.closeBill(t, { actor }, actor);
    await store.reversePayment(tdsRow.id, "test", actor);
    const td = (await store.getBill(t))!;
    check("take back TDS on finished bill: open again for 20", td.status === "PENDING_SETTLEMENT" && r2(td.balanceDue) === 20, `${td.status} ${td.balanceDue}`);

    const { data: h } = await (store as any).supabase.from("audit_logs").select("action_label").eq("entity_id", t);
    check("history names TDS", (h || []).some((x: any) => x.action_label === "TDS held by customer"));
    const { data: h2 } = await (store as any).supabase.from("audit_logs").select("action_label").eq("entity_id", id);
    check("history names money given back", (h2 || []).some((x: any) => x.action_label === "Money given back"));

    console.log(fails === 0 ? "ALL PASSED" : `${fails} FAILED`);
    process.exit(fails === 0 ? 0 : 1);
  } catch (e) {
    console.error("CRASH", e);
    process.exit(1);
  }
})();
