// "Change items" on a saved bill, on the throwaway copy tns_items only.
import store from "@/lib/db/store";

if (!String(process.env.DATABASE_URL).endsWith("/tns_items")) { console.log("REFUSING: not the test copy"); process.exit(2); }
let fails = 0;
const check = (name: string, ok: boolean, extra = "") => { if (!ok) fails++; console.log(`${ok ? "PASS" : "FAIL"} ${name} ${extra}`); };
const actor = { id: "test", name: "Test Owner", role: "SUPER_ADMIN" };
const r2 = (n: number) => Math.round(n * 100) / 100;
const err = async (f: () => Promise<any>) => { try { await f(); return ""; } catch (e) { return (e as Error).message; } };

(async () => {
  try {
    const companies = (await store.getCompanies()).filter((c: any) => c.isActive !== false);
    const products = (await store.getProducts()).filter((p: any) => p.isActive !== false && Number(p.availableQuantity) >= 20);
    if (companies.length === 0 || products.length < 3) throw new Error("needs a company and 3 items with stock");
    for (const company of [companies[0], ...companies.slice(1).filter((c: any) => c.gstType !== companies[0].gstType)].slice(0, 2)) {
      console.log(`--- company ${company.name} (${company.gstType})`);
      const [pA, pB, pC] = products;
      const bill0 = await store.createBill({
        companyId: company.id, customerName: "Items Test", customerPhone: "9" + String(Date.now()).slice(-9),
        rentalStartDate: "2026-12-19", rentalEndDate: "2026-12-21",
        documentLines: [
          { entryType: "product", productId: pA.id, itemName: pA.name, quantity: 10, unitPrice: 5 },
          { entryType: "note", text: "Deliver by 8 AM" },
          { entryType: "product", productId: pB.id, itemName: pB.name, quantity: 4, unitPrice: 20 },
        ],
        transportCharges: 300, laborCharges: 200, actor,
      });
      const b0 = (await store.getBill(bill0.id))!;
      const lines0 = b0.documentLines!.filter((l: any) => l.entryType !== "note");
      const days = Number(b0.rentalDuration || b0.rentalDays);
      console.log("days", days, "total", b0.grandTotal);

      // Same lines back: total unchanged (the recalculation matches how the bill was made)
      const same = await store.changeBillItems(b0.id, { lines: lines0.map((l: any) => ({ id: l.id, quantity: l.quantity, unitPrice: l.unitPrice })) }, actor);
      check("no change keeps the same total", r2(same.grandTotal) === r2(b0.grandTotal), `${same.grandTotal} vs ${b0.grandTotal}`);

      // Change qty and rate, add an item, keep the note
      const b1 = await store.changeBillItems(b0.id, { lines: [
        { id: lines0[0].id, quantity: 12, unitPrice: 5 },
        { id: lines0[1].id, quantity: 4, unitPrice: 25 },
        { productId: pC.id, quantity: 3, unitPrice: 10 },
      ] }, actor);
      const g1 = (await store.getBill(b0.id))!;
      const sub = 12 * 5 * days + 4 * 25 * days + 3 * 10 * days;
      check("subtotal follows the new lines", r2(g1.subtotal) === r2(sub), `${g1.subtotal} vs ${sub}`);
      const taxRate = Number(g1.cgstRate || 0) + Number(g1.sgstRate || 0) + Number(g1.igstRate || 0);
      const expected = Math.round((sub + 300 + 200) * (1 + taxRate / 100)); // bill totals are rounded to the rupee
      check("total = (items + transport + labour) + GST", Math.abs(g1.grandTotal - expected) < 0.6, `${g1.grandTotal} vs ${expected} (gst ${taxRate}%)`);
      check("balance follows the total", r2(g1.balanceDue) === r2(g1.grandTotal));
      check("note line kept in place", g1.documentLines![1]?.entryType === "note", JSON.stringify(g1.documentLines!.map((l: any) => l.entryType)));
      check("new item at the end", g1.documentLines![3]?.productId === pC.id);
      check("returned bill matches", r2(b1.grandTotal) === r2(g1.grandTotal));
      const { data: rows } = await (store as any).supabase.from("bill_items").select("id, quantity, unit_price, product_id").eq("bill_id", b0.id);
      check("item rows follow (3 items + note)", (rows || []).filter((r: any) => r.product_id).length === 3, JSON.stringify(rows));
      const hist = await (store as any).supabase.from("audit_logs").select("action, details").eq("entity_id", b0.id).eq("action", "BILL_ITEMS_CHANGED");
      check("history written", (hist.data || []).length === 1, JSON.stringify(hist.data?.[0]?.details?.summary || ""));

      // Bad input refused
      check("part pieces refused", /whole number/.test(await err(() => store.changeBillItems(b0.id, { lines: [{ id: lines0[0].id, quantity: 2.5, unitPrice: 5 }] }, actor))));
      check("negative rate refused", /₹0 or more/.test(await err(() => store.changeBillItems(b0.id, { lines: [{ id: lines0[0].id, quantity: 2, unitPrice: -1 }] }, actor))));
      check("no items refused", /at least one item/.test(await err(() => store.changeBillItems(b0.id, { lines: [] }, actor))));

      // Send 10 of item A, then try to go below 10
      const g2 = (await store.getBill(b0.id))!;
      const lineA = g2.documentLines!.find((l: any) => l.productId === pA.id)!;
      await store.createGatePass({ companyId: g2.companyId, customerId: g2.customerId, customerName: g2.customerName, destinationBranch: "Main Branch",
        destinationAddress: g2.customerAddress, billId: g2.id, expectedReturnDate: g2.expectedReturnDate, actor,
        items: [{ productId: pA.id, itemName: pA.name, quantityDispatched: 10 }] });
      const linesNow = g2.documentLines!.filter((l: any) => l.entryType !== "note");
      const keepOthers = linesNow.filter((l: any) => l.id !== lineA.id).map((l: any) => ({ id: l.id, quantity: l.quantity, unitPrice: l.unitPrice }));
      const below = await err(() => store.changeBillItems(b0.id, { lines: [{ id: lineA.id, quantity: 8, unitPrice: 5 }, ...keepOthers] }, actor));
      check("cannot go below pieces already sent", /already went out on this bill/.test(below), below);
      const removeSent = await err(() => store.changeBillItems(b0.id, { lines: keepOthers }, actor));
      check("cannot remove a line already sent", /already went out on this bill/.test(removeSent), removeSent);
      // Adding more after sending is fine, and Send goods can send the rest
      const b3 = await store.changeBillItems(b0.id, { lines: [{ id: lineA.id, quantity: 15, unitPrice: 5 }, ...keepOthers] }, actor);
      check("more pieces can be added after sending", b3.documentLines!.find((l: any) => l.id === lineA.id)?.quantity === 15);
      await store.createGatePass({ companyId: g2.companyId, customerId: g2.customerId, customerName: g2.customerName, destinationBranch: "Main Branch",
        destinationAddress: g2.customerAddress, billId: g2.id, expectedReturnDate: g2.expectedReturnDate, actor,
        items: [{ productId: pA.id, itemName: pA.name, quantityDispatched: 5 }] });
      check("the extra 5 can be sent on a second trip", true);

      // Payment, then lowering the total below what was paid: allowed, the extra paid is shown to give back
      const g4 = (await store.getBill(b0.id))!;
      await store.recordPayment({ billId: g4.id, paymentType: "RENTAL_PAYMENT", amount: g4.balanceDue, paymentMethod: "CASH", actor });
      const g5 = (await store.getBill(b0.id))!;
      const lines5 = g5.documentLines!.filter((l: any) => l.entryType !== "note");
      await store.changeBillItems(b0.id, { lines: lines5.map((l: any) => ({ id: l.id, quantity: l.quantity, unitPrice: 0 })) }, actor);
      const g6 = (await store.getBill(b0.id))!;
      check("total below money paid: extra paid to give back", g6.customerCredit > 0 && g6.balanceDue === 0, `${g6.customerCredit} ${g6.balanceDue}`);
      await store.changeBillItems(b0.id, { lines: lines5.map((l: any) => ({ id: l.id, quantity: l.quantity, unitPrice: l.unitPrice })) }, actor);
      check("put back: same total as before", r2((await store.getBill(b0.id))!.grandTotal) === r2(g5.grandTotal));
      // Adding more after full payment makes a new balance
      const g7 = await store.changeBillItems(b0.id, { lines: [...lines5.map((l: any) => ({ id: l.id, quantity: l.quantity, unitPrice: l.unitPrice })), { productId: products[3]?.id || pC.id, quantity: 1, unitPrice: 50 }] }, actor);
      check("adding after payment leaves a balance to collect", g7.balanceDue > 0 && g7.paymentStatus === "PARTIALLY_PAID", `${g7.balanceDue} ${g7.paymentStatus}`);
    }

    // Finished and cancelled bills refused
    const anyClosed = (await store.getBills()).find((b: any) => b.status === "CLOSED");
    if (anyClosed) check("finished bill refused", /finished/.test(await err(() => store.changeBillItems(anyClosed.id, { lines: [] }, actor))));
    console.log(fails === 0 ? "ALL PASSED" : `${fails} FAILED`);
    process.exit(fails === 0 ? 0 : 1);
  } catch (e) {
    console.error("CRASH", e);
    process.exit(1);
  }
})();
