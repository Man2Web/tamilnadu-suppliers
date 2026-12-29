// "Edit bill": items + charges + discount, after goods are back and on a finished bill. Throwaway copy tns_items only.
import store from "@/lib/db/store";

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
    const [pA, pB] = (await store.getProducts()).filter((p: any) => p.isActive !== false && Number(p.availableQuantity) >= 20);
    const bill0 = await store.createBill({
      companyId: company.id, customerName: "Edit Test", customerPhone: "9" + String(Date.now()).slice(-9),
      rentalStartDate: today, rentalEndDate: today,
      documentLines: [
        { entryType: "product", productId: pA.id, itemName: pA.name, quantity: 10, unitPrice: 5 },
        { entryType: "product", productId: pB.id, itemName: pB.name, quantity: 4, unitPrice: 20 },
      ],
      transportCharges: 300, laborCharges: 200, extraCharges: [{ id: "c1", label: "Generator", amount: 150 }], actor,
    });
    const id = bill0.id;
    const b0 = (await store.getBill(id))!;
    const days = Number(b0.rentalDuration || b0.rentalDays);
    const gst = (Number(b0.cgstRate) || 0) + (Number(b0.sgstRate) || 0) + (Number(b0.igstRate) || 0);
    const lines = () => store.getBill(id).then((b) => b!.documentLines!.filter((l: any) => l.entryType !== "note"));
    const keep = async (over: Record<string, number> = {}) =>
      (await lines()).map((l: any) => ({ id: l.id, quantity: l.quantity, unitPrice: over[l.productId] ?? l.unitPrice }));

    // Send everything, all back good
    await store.createGatePass({ companyId: b0.companyId, customerId: b0.customerId, customerName: b0.customerName, destinationBranch: "Main Branch",
      destinationAddress: b0.customerAddress, billId: id, expectedReturnDate: b0.expectedReturnDate, actor,
      items: [{ productId: pA.id, itemName: pA.name, quantityDispatched: 10 }, { productId: pB.id, itemName: pB.name, quantityDispatched: 4 }] });
    const gp = (await store.getGatePassesByBillId(id))[0];
    await store.recordBillReturn(id, { returnDate: today, items: gp.items!.map((gi: any) => ({ gatePassItemId: gi.id, productId: gi.productId, itemName: gi.itemName, goodQuantity: gi.quantityDispatched })) }, actor);
    const back = (await store.getBill(id))!;
    check("all goods back", back.status === "PENDING_SETTLEMENT", back.status);

    // 1. Items can now be changed after the goods are back (rate fix)
    const e1 = await store.changeBillItems(id, { lines: await keep({ [pA.id]: 6 }) }, actor);
    const sub1 = (10 * 6 + 4 * 20) * days;
    check("rate fixed after goods are back", r2(e1.subtotal) === r2(sub1), `${e1.subtotal} vs ${sub1}`);
    check("charges kept when the screen sends none", Number(e1.transportCharges) === 300 && Number(e1.otherCharges) === 150);

    // 2. Charges and discount
    const e2 = await store.changeBillItems(id, { lines: await keep(), charges: { transportCharges: 500, loadingCharges: 0, laborCharges: 200, discountAmount: 100, extraCharges: [{ label: "Generator rent", amount: 200 }] } }, actor);
    const g2 = (await store.getBill(id))!;
    const exp2 = Math.round((sub1 + 500 + 200 + 200 - 100) * (1 + gst / 100));
    check("total = (items + charges - discount) + GST", Math.abs(g2.grandTotal - exp2) < 0.6, `${g2.grandTotal} vs ${exp2}`);
    check("charges saved", g2.transportCharges === 500 && g2.discountAmount === 100 && g2.otherCharges === 200, JSON.stringify([g2.transportCharges, g2.discountAmount, g2.otherCharges]));
    check("named charge saved", g2.extraCharges?.[0]?.label === "Generator rent" && g2.extraCharges?.length === 1, JSON.stringify(g2.extraCharges));
    check("returned bill = saved bill", r2(e2.grandTotal) === r2(g2.grandTotal));
    check("stage unchanged", g2.status === "PENDING_SETTLEMENT", g2.status);
    const big = await err(async () => store.changeBillItems(id, { lines: await keep(), charges: { discountAmount: 999999 } }, actor));
    check("discount above the bill refused", /more than the items and charges/.test(big), big);
    const neg = await err(async () => store.changeBillItems(id, { lines: await keep(), charges: { transportCharges: -5 } }, actor));
    check("negative charge refused", /₹0 or more/.test(neg), neg);

    // 3. Pay and finish
    await store.recordPayment({ billId: id, paymentType: "RENTAL_PAYMENT", amount: 1000, paymentMethod: "CASH", actor });
    const mid = (await store.getBill(id))!;
    await store.recordPayment({ billId: id, paymentType: "RENTAL_PAYMENT", amount: mid.balanceDue, paymentMethod: "CASH", actor });
    await store.closeBill(id, { actor }, actor);
    const fin = (await store.getBill(id))!;
    check("bill finished", fin.status === "CLOSED" && fin.balanceDue === 0, `${fin.status} ${fin.balanceDue}`);

    // 4. Finished bill: staff (no allowFinished) refused
    const staff = await err(async () => store.changeBillItems(id, { lines: await keep() }, actor));
    check("finished bill: staff refused", /Only the owner or admin/.test(staff), staff);

    // 5. Finished bill, same total (rename a charge): stays finished
    await store.changeBillItems(id, { lines: await keep(), charges: { transportCharges: 500, laborCharges: 200, discountAmount: 100, extraCharges: [{ label: "Generator hire", amount: 200 }] }, allowFinished: true }, actor);
    const f5 = (await store.getBill(id))!;
    check("same total: stays finished", f5.status === "CLOSED" && r2(f5.grandTotal) === r2(fin.grandTotal), `${f5.status} ${f5.grandTotal}`);
    check("same total: charge renamed", f5.extraCharges?.[0]?.label === "Generator hire");

    // 6. Finished bill, lower than paid: allowed now; the bill opens again to give the extra back, and cannot be finished before that
    await store.changeBillItems(id, { lines: await keep({ [pA.id]: 1 }), allowFinished: true }, actor);
    const f6 = (await store.getBill(id))!;
    check("finished: lower than paid opens it to give money back", f6.status === "PENDING_SETTLEMENT" && f6.customerCredit > 0 && f6.balanceDue === 0, `${f6.status} credit ${f6.customerCredit}`);
    const closeCredit = await err(() => store.closeBill(id, { actor }, actor));
    check("cannot finish while extra paid is not given back", /Give it back first/.test(closeCredit), closeCredit);
    // put it back as it was and finish again
    await store.changeBillItems(id, { lines: await keep({ [pA.id]: 6 }), allowFinished: true }, actor);
    const f6b = (await store.getBill(id))!;
    check("put back: total as before, nothing extra", r2(f6b.grandTotal) === r2(fin.grandTotal) && Number(f6b.customerCredit || 0) === 0, `${f6b.grandTotal} ${f6b.customerCredit}`);
    await store.closeBill(id, { actor }, actor);

    // 7. Finished bill, higher total: opens again with the balance to collect, then pay and finish again
    const e7 = await store.changeBillItems(id, { lines: await keep(), charges: { transportCharges: 700, laborCharges: 200, discountAmount: 100, extraCharges: [{ label: "Generator hire", amount: 200 }] }, allowFinished: true }, actor);
    const f7 = (await store.getBill(id))!;
    const extra = Math.round(200 * (1 + gst / 100));
    check("higher total: balance to collect", Math.abs(f7.balanceDue - extra) < 1.01, `${f7.balanceDue} vs ~${extra}`);
    check("higher total: bill opened again at the right stage", f7.status === "PENDING_SETTLEMENT", f7.status);
    check("returned bill shows the balance", r2(Number(e7.balanceDue)) === r2(f7.balanceDue));
    const closeEarly = await err(() => store.closeBill(id, { actor }, actor));
    check("cannot finish before the payment", /Take the payment first/.test(closeEarly), closeEarly);
    await store.recordPayment({ billId: id, paymentType: "RENTAL_PAYMENT", amount: f7.balanceDue, paymentMethod: "CASH", actor });
    await store.closeBill(id, { actor }, actor);
    check("paid and finished again", (await store.getBill(id))!.status === "CLOSED");

    // 8. Lower after taking back a payment: allowed; bill opens again for the new balance
    const pays = (await store.getPayments(id)).filter((p: any) => !p.isReversed);
    const first = pays.find((p: any) => Number(p.amount) === 1000)!;
    await store.reversePayment(first.id, "edit test", actor);
    const tb = (await store.getBill(id))!;
    check("take back on a finished bill opens it for the payment", tb.status === "PENDING_SETTLEMENT" && r2(tb.balanceDue) === 1000, `${tb.status} ${tb.balanceDue}`);
    const e8 = await store.changeBillItems(id, { lines: await keep(), charges: { transportCharges: 300, laborCharges: 200, discountAmount: 100, extraCharges: [{ label: "Generator hire", amount: 200 }] }, allowFinished: true }, actor);
    const f8 = (await store.getBill(id))!;
    const paid8 = r2(Number(f8.amountPaid) + Number(f8.advancePaid));
    check("after take back: lower total saved", r2(f8.grandTotal) < r2(fin.grandTotal), `${f8.grandTotal} < ${fin.grandTotal}`);
    check("after take back: balance = total - paid", r2(f8.balanceDue) === r2(f8.grandTotal - paid8), `${f8.balanceDue} ${f8.grandTotal} ${paid8}`);
    check("after take back: open for the payment", f8.status === "PENDING_SETTLEMENT" && e8.balanceDue > 0, f8.status);

    // 9. History
    const { data: hist } = await (store as any).supabase.from("audit_logs").select("action, action_label, details").eq("entity_id", id).order("created_at");
    const labels = (hist || []).map((h: any) => h.action_label);
    check("history: finished bill edits", labels.filter((l: string) => l === "Finished bill edited").length === 3 && labels[labels.length - 1] === "Bill edited", JSON.stringify(labels));
    check("history: opened again 3 times", labels.filter((l: string) => l === "Bill opened again").length === 3, JSON.stringify(labels));
    const sum = (hist || []).find((h: any) => h.action_label === "Finished bill edited")?.details?.summary || "";
    check("history says what changed", /charge names changed/.test(sum), sum);
    const t7 = (hist || []).find((h: any) => /To and Fro Transport Charges ₹500\.00 → ₹700\.00/.test(h.details?.summary || ""))?.details?.summary || "";
    check("history: transport change in words", /To and Fro Transport Charges ₹500\.00 → ₹700\.00/.test(t7), t7);

    console.log(fails === 0 ? "ALL PASSED" : `${fails} FAILED`);
    process.exit(fails === 0 ? 0 : 1);
  } catch (e) {
    console.error("CRASH", e);
    process.exit(1);
  }
})();
