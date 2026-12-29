// Delete a finished bill. Throwaway copy tns_items only.
import store from "@/lib/db/store";
import { buildBooksDashboard } from "@/lib/books/dashboard";

if (!String(process.env.DATABASE_URL).endsWith("/tns_items")) { console.log("REFUSING: not the test copy"); process.exit(2); }
let fails = 0;
const check = (name: string, ok: boolean, extra = "") => { if (!ok) fails++; console.log(`${ok ? "PASS" : "FAIL"} ${name} ${extra}`); };
const actor = { id: "test", name: "Test Owner", role: "SUPER_ADMIN" };
const err = async (f: () => Promise<any>) => { try { await f(); return ""; } catch (e) { return (e as Error).message; } };
const today = new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10);

(async () => {
  try {
    const company = (await store.getCompanies()).find((c: any) => c.isActive !== false && c.gstType === "GST")!;
    const [pA] = (await store.getProducts()).filter((p: any) => p.isActive !== false && Number(p.availableQuantity) >= 20);
    const b = await store.createBill({ companyId: company.id, customerName: "Delete Test", customerPhone: "9" + String(Date.now()).slice(-9),
      rentalStartDate: today, rentalEndDate: today, documentLines: [{ entryType: "product", productId: pA.id, itemName: pA.name, quantity: 10, unitPrice: 100 }], actor });
    const id = b.id;
    // An open bill whose goods are out: deleted with its payment, and the pieces are back in stock
    const free = async () => Number((await store.getProducts()).find((p: any) => p.id === pA.id)!.availableQuantity);
    const o = await store.createBill({ companyId: company.id, customerName: "Delete Open", customerPhone: "8" + String(Date.now()).slice(-9),
      rentalStartDate: today, rentalEndDate: today, documentLines: [{ entryType: "product", productId: pA.id, itemName: pA.name, quantity: 6, unitPrice: 100 }], actor });
    const og = (await store.getBill(o.id))!;
    const freeBefore = await free();
    await store.createGatePass({ companyId: og.companyId, customerId: og.customerId, customerName: og.customerName, destinationBranch: "Main Branch",
      destinationAddress: og.customerAddress, billId: o.id, expectedReturnDate: og.expectedReturnDate, actor, items: [{ productId: pA.id, itemName: pA.name, quantityDispatched: 6 }] });
    await store.recordPayment({ billId: o.id, paymentType: "SECURITY_DEPOSIT", amount: 300, paymentMethod: "CASH", actor });
    await store.recordPayment({ billId: o.id, paymentType: "RENTAL_PAYMENT", amount: 200, paymentMethod: "CASH", actor });
    const freeOut = await free();
    await store.deleteFinishedBill(o.id, "Made by mistake", actor);
    const od = (await store.getBill(o.id))!;
    check("open bill deleted: cancelled, nothing paid or held", od.status === "CANCELLED" && Number(od.amountPaid) === 0 && Number(od.securityDepositHeld) === 0, `${od.status} ${od.amountPaid} ${od.securityDepositHeld}`);
    check("open bill deleted: the 6 pieces out are back in stock", freeOut === freeBefore - 6 && (await free()) === freeBefore, `${freeBefore} ${freeOut} ${await free()}`);
    const o2 = await err(() => store.deleteFinishedBill(o.id, "again", actor));
    check("open bill deleted twice: stock goes back once", /already deleted/.test(o2) && (await free()) === freeBefore, o2);
    const g = (await store.getBill(id))!;
    await store.createGatePass({ companyId: g.companyId, customerId: g.customerId, customerName: g.customerName, destinationBranch: "Main Branch",
      destinationAddress: g.customerAddress, billId: id, expectedReturnDate: g.expectedReturnDate, actor, items: [{ productId: pA.id, itemName: pA.name, quantityDispatched: 10 }] });
    const gp = (await store.getGatePassesByBillId(id))[0];
    await store.recordBillReturn(id, { returnDate: today, items: gp.items!.map((gi: any) => ({ gatePassItemId: gi.id, productId: gi.productId, itemName: gi.itemName, goodQuantity: gi.quantityDispatched })) }, actor);
    await store.recordPayment({ billId: id, paymentType: "SECURITY_DEPOSIT", amount: 500, paymentMethod: "CASH", actor });
    await store.recordPayment({ billId: id, paymentType: "RENTAL_PAYMENT", amount: 1000, tdsAmount: 20, paymentMethod: "UPI", actor });
    await store.recordPayment({ billId: id, paymentType: "RENTAL_PAYMENT", amount: 160, paymentMethod: "CASH", actor });
    await store.recordPayment({ billId: id, paymentType: "DEPOSIT_REFUND", amount: 500, paymentMethod: "CASH", actor });
    await store.closeBill(id, { actor }, actor);
    const stockBefore = (await store.getProducts()).find((p: any) => p.id === pA.id)!.availableQuantity;
    check("needs a reason", /why this bill is being deleted/.test(await err(() => store.deleteFinishedBill(id, " ", actor))));
    await store.deleteFinishedBill(id, "Same bill made twice", actor);
    const d = (await store.getBill(id))!;
    check("moved to cancelled with reason", d.status === "CANCELLED" && /Deleted: Same bill made twice/.test(d.cancelReason || ""), `${d.status} ${d.cancelReason}`);
    const pays = await store.getPayments(id);
    check("all 5 payment entries taken back", pays.length === 5 && pays.every((p: any) => p.isReversed), pays.map((p: any) => `${p.paymentType}:${p.isReversed}`).join(","));
    check("nothing paid or held now", Number(d.amountPaid) === 0 && Number(d.securityDepositHeld) === 0, `${d.amountPaid} ${d.securityDepositHeld}`);
    const stockAfter = (await store.getProducts()).find((p: any) => p.id === pA.id)!.availableQuantity;
    check("stock not changed", stockAfter === stockBefore, `${stockBefore} -> ${stockAfter}`);
    const dash = buildBooksDashboard([d] as any, pays, { today });
    check("Home: not counted as billed or received", dash.thisMonth.billed === 0 && dash.thisMonth.received === 0, JSON.stringify(dash.thisMonth));
    check("cannot delete twice", /already deleted/.test(await err(() => store.deleteFinishedBill(id, "again", actor))));
    check("payments on it cannot be changed", /cancelled/.test(await err(() => store.recordPayment({ billId: id, paymentType: "RENTAL_PAYMENT", amount: 10, paymentMethod: "CASH", actor }))));
    const { data: h } = await (store as any).supabase.from("audit_logs").select("action_label, details").eq("entity_id", id).eq("action", "BILL_DELETED");
    check("history says deleted and what was taken back", (h || []).length === 1 && /5 payment entries taken back \(₹1,160\.00 received\)\. Stock not changed\./.test(h[0].details.summary), h?.[0]?.details?.summary);
    console.log(fails === 0 ? "ALL PASSED" : `${fails} FAILED`);
    process.exit(fails === 0 ? 0 : 1);
  } catch (e) { console.error("CRASH", e); process.exit(1); }
})();
