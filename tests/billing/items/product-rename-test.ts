// Rename an item in Products: the new name shows on every quotation, bill, gate pass and return of that item.
// Throwaway copy tns_rename only.
import store from "@/lib/db/store";
import { SupabaseStore } from "@/lib/db/supabaseStore";

if (!String(process.env.DATABASE_URL).endsWith("/tns_rename")) { console.log("REFUSING: not the test copy"); process.exit(2); }
let fails = 0;
const check = (name: string, ok: boolean, extra = "") => { if (!ok) fails++; console.log(`${ok ? "PASS" : "FAIL"} ${name} ${extra}`); };
const actor = { id: "test", name: "Test Owner", role: "SUPER_ADMIN" };
const err = async (f: () => Promise<any>) => { try { await f(); return ""; } catch (e) { return (e as Error).message; } };
const today = new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10);
const db = (store as any).supabase;
const rows = async (table: string, col: string, val: string, cols = "*") => {
  const { data, error } = await db.from(table).select(cols).eq(col, val);
  if (error) throw new Error(`${table}: ${error.message}`);
  return (data || []) as any[];
};
/** A line without its name, to check nothing else on it changed */
const rest = (l: any) => { const { itemName, ...r } = l || {}; void itemName; return JSON.stringify(r); };

(async () => {
  try {
    const co = (await store.getCompanies()).find((c: any) => c.isActive !== false)!;
    const [pA, pB] = (await store.getProducts()).filter((p: any) => p.isActive !== false && Number(p.availableQuantity) >= 20);
    const OLD = pA.name;
    const NEW = `${OLD} Deluxe ${String(Date.now()).slice(-4)}`;
    const B_NAME = pB.name;
    console.log(`renaming "${OLD}" -> "${NEW}" (other item "${B_NAME}")`);

    const lines = [
      { entryType: "product", position: 1, productId: pA.id, itemName: OLD, sizeSpec: "6 ft", quantity: 10, days: 1, unitPrice: 100, amount: 1000, deliveryLocation: "Stage side", notes: "White colour" },
      { entryType: "note", position: 2, text: OLD, itemName: OLD },
      { entryType: "product", position: 3, productId: pB.id, itemName: B_NAME, quantity: 5, days: 1, unitPrice: 50, amount: 250 },
    ];

    // Quotation (left as it is) and a bill with a gate pass and a return (with 1 damaged piece)
    const q = await store.createQuotation({ companyId: co.id, customerName: "Rename Test Q", customerPhone: "", rentalStartDate: today, rentalEndDate: today, actor, documentLines: lines });
    const b = await store.createBill({ companyId: co.id, customerName: "Rename Test B", customerPhone: "", rentalStartDate: today, rentalEndDate: today, actor, documentLines: lines });
    const g = (await store.getBill(b.id))!;
    await store.createGatePass({ companyId: g.companyId, customerId: g.customerId, customerName: g.customerName, destinationBranch: "Main Branch",
      destinationAddress: g.customerAddress, billId: b.id, expectedReturnDate: g.expectedReturnDate, actor,
      items: [{ productId: pA.id, itemName: OLD, quantityDispatched: 10 }, { productId: pB.id, itemName: B_NAME, quantityDispatched: 5 }] });
    const gp = (await store.getGatePassesByBillId(b.id))[0];
    await store.recordBillReturn(b.id, { returnDate: today, items: gp.items!.map((gi: any) => ({
      gatePassItemId: gi.id, productId: gi.productId, itemName: gi.itemName,
      goodQuantity: gi.productId === pA.id ? gi.quantityDispatched - 1 : gi.quantityDispatched,
      damagedQuantity: gi.productId === pA.id ? 1 : 0 })) }, actor);
    const bBefore = (await store.getBill(b.id))!;
    const qBefore = (await store.getQuotation(q.id))!;
    check("setup: bill has a damaged entry for the item", (bBefore.incidents || []).some((i: any) => i.productId === pA.id && i.productName === OLD), JSON.stringify((bBefore.incidents || []).map((i: any) => i.productName)));

    // A second bill whose item row is missing (the item is only in its saved lines), to check the full look-up
    const b2 = await store.createBill({ companyId: co.id, customerName: "Rename Test B2", customerPhone: "", rentalStartDate: today, rentalEndDate: today, actor, documentLines: [lines[0]] });
    await db.from("bill_items").delete().eq("bill_id", b2.id);

    // Special rate, stock history row and purchase lines with the old name
    const rateId = crypto.randomUUID();
    await db.from("customer_rates").insert({ id: rateId, customer_id: g.customerId, customer_name: g.customerName, product_id: pA.id, product_name: OLD, rate: 80 });
    const stockId = crypto.randomUUID();
    await db.from("stock_entries").insert({ id: stockId, product_id: pA.id, product_name: OLD, entry_type: "STOCK_IN", quantity: 1, stock_before: 0, stock_after: 1 });
    const purchaseId = crypto.randomUUID();
    await db.from("purchases").insert({ id: purchaseId, purchase_number: `PUR-RN-${Date.now()}`, vendor_name: "Rename Vendor",
      items: [{ productId: pA.id, itemName: OLD, quantity: 1, rate: 10 }, { productId: pA.id, itemName: "Vendor's own words", quantity: 1, rate: 10 }, { productId: pB.id, itemName: B_NAME, quantity: 1, rate: 10 }] });

    // A failure while renaming on the documents undoes everything (one transaction)
    const real = SupabaseStore.prototype.putNewItemNameOnRecords;
    (SupabaseStore.prototype as any).putNewItemNameOnRecords = async function (this: any, ...args: any[]) {
      await real.apply(this, args as any);
      throw new Error("simulated failure");
    };
    const failMsg = await err(() => store.updateProductDetails(pA.id, { name: NEW }, "Test Owner"));
    (SupabaseStore.prototype as any).putNewItemNameOnRecords = real;
    check("failure gives a plain message", /could not be changed on the old quotations and bills, so nothing was changed/.test(failMsg), failMsg);
    check("failure: item name not changed", (await store.getProduct(pA.id))!.name === OLD);
    check("failure: bill lines not changed", ((await store.getBill(b.id))!.documentLines || []).filter((l: any) => l.productId === pA.id).every((l: any) => l.itemName === OLD));
    check("failure: bill item rows not changed", (await rows("bill_items", "bill_id", b.id)).filter((r) => r.product_id === pA.id).every((r) => r.item_name === OLD));

    // The rename, through the same store method the Products screen uses
    const auditBefore = (await rows("audit_logs", "entity_id", pA.id)).length;
    const saved = await store.updateProductDetails(pA.id, { name: `  ${NEW}  ` }, "Test Owner");
    check("item renamed (trimmed)", saved.name === NEW && (await store.getProduct(pA.id))!.name === NEW, saved.name);

    // Quotation
    const qi = await rows("quotation_items", "quotation_id", q.id);
    check("quotation_items: item has the new name", qi.filter((r) => r.product_id === pA.id).length === 1 && qi.filter((r) => r.product_id === pA.id).every((r) => r.item_name === NEW), JSON.stringify(qi.map((r) => [r.entry_type, r.item_name])));
    check("quotation_items: other item and note untouched", qi.some((r) => r.product_id === pB.id && r.item_name === B_NAME) && qi.some((r) => r.entry_type === "note" && r.item_name === OLD));
    const qAfter = (await store.getQuotation(q.id))!;
    const qa = qAfter.documentLines || [];
    check("quotation lines: item has the new name", qa.filter((l: any) => l.productId === pA.id).length === 1 && qa.filter((l: any) => l.productId === pA.id).every((l: any) => l.itemName === NEW), JSON.stringify(qa.map((l: any) => [l.entryType, l.itemName])));
    check("quotation lines: other item and note untouched", qa.some((l: any) => l.productId === pB.id && l.itemName === B_NAME) && qa.some((l: any) => l.entryType === "note" && l.itemName === OLD && l.text === OLD));
    check("quotation lines: nothing else changed", qa.length === qBefore.documentLines!.length && qa.every((l: any, i: number) => rest(l) === rest(qBefore.documentLines![i])));
    check("quotation totals and status unchanged", qAfter.grandTotal === qBefore.grandTotal && qAfter.status === qBefore.status && qAfter.updatedAt === qBefore.updatedAt, `${qAfter.grandTotal} ${qAfter.status}`);

    // Bill
    const bi = await rows("bill_items", "bill_id", b.id);
    check("bill_items: item has the new name", bi.filter((r) => r.product_id === pA.id).length === 1 && bi.filter((r) => r.product_id === pA.id).every((r) => r.item_name === NEW), JSON.stringify(bi.map((r) => [r.entry_type, r.item_name])));
    check("bill_items: other item and note untouched", bi.some((r) => r.product_id === pB.id && r.item_name === B_NAME) && bi.some((r) => r.entry_type === "note" && r.item_name === OLD));
    const bAfter = (await store.getBill(b.id))!;
    const ba = bAfter.documentLines || [];
    check("bill lines: item has the new name", ba.filter((l: any) => l.productId === pA.id).length === 1 && ba.filter((l: any) => l.productId === pA.id).every((l: any) => l.itemName === NEW), JSON.stringify(ba.map((l: any) => [l.entryType, l.itemName])));
    check("bill lines: other item and note untouched", ba.some((l: any) => l.productId === pB.id && l.itemName === B_NAME) && ba.some((l: any) => l.entryType === "note" && l.itemName === OLD));
    check("bill lines: nothing else changed (size, qty, rate, place, note, returns)", ba.length === bBefore.documentLines!.length && ba.every((l: any, i: number) => rest(l) === rest(bBefore.documentLines![i])));
    check("bill money unchanged", bAfter.grandTotal === bBefore.grandTotal && bAfter.balanceDue === bBefore.balanceDue && bAfter.status === bBefore.status, `${bAfter.grandTotal} ${bAfter.balanceDue}`);
    check("bill damaged entry has the new name", (bAfter.incidents || []).filter((i: any) => i.productId === pA.id).every((i: any) => i.productName === NEW) && (bAfter.incidents || []).some((i: any) => i.productId === pA.id), JSON.stringify((bAfter.incidents || []).map((i: any) => i.productName)));
    const b2After = (await store.getBill(b2.id))!;
    check("bill with no item row: saved lines still get the new name", (b2After.documentLines || []).some((l: any) => l.productId === pA.id && l.itemName === NEW));

    // Gate pass and return
    const gpi = await rows("gate_pass_items", "gate_pass_id", gp.id);
    check("gate_pass_items: item has the new name", gpi.some((r) => r.product_id === pA.id && r.item_name === NEW) && gpi.filter((r) => r.product_id === pA.id).every((r) => r.item_name === NEW), JSON.stringify(gpi.map((r) => r.item_name)));
    check("gate_pass_items: other item untouched", gpi.some((r) => r.product_id === pB.id && r.item_name === B_NAME));
    const gpAfter = (await store.getGatePassesByBillId(b.id))[0];
    check("gate pass read back shows the new name", (gpAfter.items || []).some((i: any) => i.productId === pA.id && i.itemName === NEW));
    const ri = await rows("return_items", "product_id", pA.id);
    check("return_items: item has the new name", ri.length > 0 && ri.every((r) => r.item_name === NEW), JSON.stringify(ri.map((r) => r.item_name)));
    check("return_items: other item untouched", (await rows("return_items", "product_id", pB.id)).every((r) => r.item_name === B_NAME || r.item_name !== NEW));

    // Rate, stock history, purchases
    check("special rate shows the new name", (await rows("customer_rates", "id", rateId))[0]?.product_name === NEW);
    check("stock history row shows the new name", (await rows("stock_entries", "id", stockId))[0]?.product_name === NEW);
    const pItems = (await rows("purchases", "id", purchaseId))[0]?.items || [];
    check("purchase: old name changed, typed name kept, other item kept",
      pItems[0]?.itemName === NEW && pItems[1]?.itemName === "Vendor's own words" && pItems[2]?.itemName === B_NAME, JSON.stringify(pItems.map((i: any) => i.itemName)));

    // History note
    const audits = await rows("audit_logs", "entity_id", pA.id);
    const note = audits.find((a) => a.action === "PRODUCT_RENAMED");
    check("one history note written", audits.length === auditBefore + 1 && !!note, String(audits.length - auditBefore));
    check("history note wording", !!note && note.action_label.startsWith(`Name changed: ${OLD} → ${NEW}; updated on `) && /\d+ quotations?.*\d+ bills?/.test(note.action_label) && note.actor_name === "Test Owner", note?.action_label);
    console.log(`  note: ${note?.action_label}`);

    // Other item's own lines nowhere renamed
    check("other item's quotation and bill rows keep their name",
      (await rows("quotation_items", "product_id", pB.id)).every((r) => r.item_name !== NEW) && (await rows("bill_items", "product_id", pB.id)).every((r) => r.item_name !== NEW));

    // Changing only the rate: no renaming, no new history note
    const before2 = (await rows("audit_logs", "entity_id", pA.id)).length;
    await store.updateProductDetails(pA.id, { defaultRentalRate: Number(pA.defaultRentalRate || 0) + 1 }, "Test Owner");
    check("rate-only edit writes no rename note", (await rows("audit_logs", "entity_id", pA.id)).length === before2);
    check("rate-only edit leaves the bill lines' rate alone", ((await store.getBill(b.id))!.documentLines || []).filter((l: any) => l.productId === pA.id).every((l: any) => l.unitPrice === 100 && l.itemName === NEW));

    // Printouts (the PDF code is someone else's in-progress work: only checked if it loads)
    try {
      const pdf = await import("@/lib/pdf/generator");
      const bpdf = String(pdf.generateBillPDF((await store.getBill(b.id))!).output());
      const qpdf = String(pdf.generateQuotationPDF((await store.getQuotation(q.id))!).output());
      check("bill and quotation printouts show the new name", bpdf.includes(NEW) && qpdf.includes(NEW));
    } catch (e) {
      console.log(`SKIP printout check (PDF code did not load/run: ${(e as Error).message.slice(0, 120)})`);
    }

    console.log(fails === 0 ? "ALL PASSED" : `${fails} FAILED`);
    process.exit(fails === 0 ? 0 : 1);
  } catch (e) { console.error("CRASH", e); process.exit(1); }
})();
