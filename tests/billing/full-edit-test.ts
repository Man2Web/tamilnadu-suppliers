// "Edit bill" with full freedom: size, item swap, place, note, order, note lines, dates, and taking pieces that were
// already sent off the bill (they come off the delivery challan and go back to stock). Also: the same save sent twice.
// Throwaway copy tns_items only.
import store from "@/lib/db/store";
import { SupabaseStore } from "@/lib/db/supabaseStore";
import { postgresExecutor } from "@/lib/db/postgresClient";
import { IMPORTED_BILL_NOTE } from "@/lib/excel/importedBill";
import { billDatesFromDays, billYearOf, sentCountsByProduct, sentPiecesToTakeOff } from "@/lib/billEdit";

if (!String(process.env.DATABASE_URL).endsWith("/tns_items")) { console.log("REFUSING: not the test copy"); process.exit(2); }
let fails = 0;
const check = (name: string, ok: boolean, extra: unknown = "") => {
  if (!ok) fails++;
  console.log(`${ok ? "PASS" : "FAIL"} ${name}${ok ? "" : ` ${typeof extra === "string" ? extra : JSON.stringify(extra)}`}`);
};
const actor = { id: "test", name: "Test Owner", role: "SUPER_ADMIN" };
const err = async (f: () => Promise<unknown>) => { try { await f(); return ""; } catch (e) { return (e as Error).message; } };
const day = (n: number) => new Date(Date.now() + 5.5 * 3600_000 + n * 86_400_000).toISOString().slice(0, 10);
const plus = (d: string, n: number) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
const uid = () => crypto.randomUUID();
const today = day(0);
const db = postgresExecutor as any;
const rowsOf = async (table: string, col: string, v: string) => ((await db.from(table).select("*").eq(col, v)).data || []) as any[];

(async () => {
  try {
    const company = (await store.getCompanies()).find((c: any) => c.isActive !== false)!;
    const newItem = (name: string, sizeSpec: string, rate: number, stock: number) =>
      store.createProduct({ name: `${name} ${uid().slice(0, 6)}`, sizeSpec, unit: "Nos", defaultRentalRate: rate, totalOwnedQuantity: stock, availableQuantity: stock } as any);
    const carpet = await newItem("Red Carpet", "1000 Sq", 10, 100);
    const chair = await newItem("Chair", "Big", 5, 200);
    const sofa = await newItem("Sofa", "3 seat", 50, 20);

    const stock = async (id: string) => {
      const p = (await store.getProduct(id))!;
      return { a: p.availableQuantity, r: p.rentedQuantity, d: p.damagedQuantity, m: p.missingQuantity, o: p.totalOwnedQuantity };
    };
    const same = (x: unknown, y: unknown) => JSON.stringify(x) === JSON.stringify(y);
    const balanced = (s: any) => s.o === s.a + s.r + s.d + s.m;

    type L = { p: any; q: number; rate?: number; place?: string; note?: string } | { text: string };
    const makeBill = async (lines: L[], extra: any = {}) => {
      const b = await store.createBill({
        companyId: company.id, customerName: "Full Edit Test", customerPhone: "9" + String(Math.random()).slice(2, 11),
        billDate: today, rentalStartDate: day(-2), rentalEndDate: today,
        documentLines: lines.map((l) =>
          "text" in l
            ? { id: uid(), entryType: "note", text: l.text }
            : { id: uid(), entryType: "product", productId: l.p.id, itemName: l.p.name, sizeSpec: l.p.sizeSpec, quantity: l.q, unitPrice: l.rate ?? l.p.defaultRentalRate, deliveryLocation: l.place, notes: l.note }
        ),
        actor, ...extra,
      });
      return b.id;
    };
    const get = async (id: string) => (await store.getBill(id))!;
    /** The list the box sends: every line of the bill, in order */
    const list = async (id: string) =>
      (await get(id)).documentLines!.map((l: any) =>
        l.entryType === "note"
          ? { id: l.id, entryType: "note" as const, text: l.text }
          : { id: l.id, productId: l.productId, sizeSpec: l.sizeSpec ?? "", deliveryLocation: l.deliveryLocation ?? "", notes: l.notes ?? "", quantity: l.quantity, unitPrice: l.unitPrice, days: l.days }
      ) as any[];
    const save = (id: string, lines: any[], more: any = {}) => store.changeBillItems(id, { lines, fullList: true, ...more }, actor);
    const send = (id: string, items: [any, number][], more: any = {}) =>
      store.createGatePass({ companyId: company.id, billId: id, actor, items: items.map(([p, q]) => ({ productId: p.id, itemName: p.name, sizeSpec: p.sizeSpec, quantityDispatched: q })), ...more });
    const comeBack = async (id: string, gpId: string, items: [any, { good?: number; damaged?: number; missing?: number }][]) => {
      const gp = (await store.getGatePass(gpId))!;
      return store.recordBillReturn(id, {
        returnDate: today, gatePassId: gpId,
        items: items.map(([p, n]) => ({
          gatePassItemId: gp.items!.find((i) => i.productId === p.id)!.id, productId: p.id, itemName: p.name,
          goodQuantity: n.good || 0, damagedQuantity: n.damaged || 0, missingQuantity: n.missing || 0,
          damageChargeDecision: "ADD_CHARGE", damageChargeAmount: n.damaged ? 500 : 0, missingChargeDecision: "ADD_CHARGE", missingChargeAmount: n.missing ? 300 : 0,
        })),
      }, actor);
    };
    const lastChange = async (id: string) => {
      const logs = (await rowsOf("audit_logs", "entity_id", id)).filter((l) => l.action === "BILL_ITEMS_CHANGED");
      logs.sort((a, b) => Date.parse(b.created_at || b.timestamp) - Date.parse(a.created_at || a.timestamp));
      const d = logs[0]?.details;
      return { count: logs.length, text: String((typeof d === "string" ? JSON.parse(d) : d)?.summary || "") };
    };
    /** bill_items rows say the same as the bill's lines, in the same order */
    const rowsAgree = async (id: string) => {
      const b = await get(id);
      const rows = (await rowsOf("bill_items", "bill_id", id)).sort((x, y) => x.position - y.position);
      const pick = (l: any) => [l.id, l.entryType ?? l.entry_type, l.productId ?? l.product_id ?? "", (l.sizeSpec ?? l.size_spec) || "", Number(l.quantity || 0), Number(l.amount || 0), l.notes || "", l.text || ""];
      return same(b.documentLines!.map((l: any) => { const p = pick(l); p[2] = l.productId || ""; return p; }), rows.map((r) => { const p = pick(r); p[2] = r.product_id || ""; return p; }));
    };
    const subtotalRight = (b: any) => Math.abs(Number(b.subtotal) - b.documentLines.filter((l: any) => l.entryType !== "note").reduce((s: number, l: any) => s + l.quantity * l.unitPrice * l.days, 0)) < 0.01;

    // ---------------------------------------------------------------- 1. Not sent yet: every part of a line
    {
      const id = await makeBill([{ p: carpet, q: 10 }, { text: "Come by 6 am" }, { p: chair, q: 20, place: "Stage" }]);
      const L = await list(id);
      let b = await save(id, L.map((l) => (l.productId === carpet.id ? { ...l, sizeSpec: "1200 Sq" } : l)));
      check("size changed on the bill", b.documentLines![0].sizeSpec === "1200 Sq", b.documentLines![0]);
      check("size on the item list stays", (await store.getProduct(carpet.id))!.sizeSpec === "1000 Sq");
      check("history says the size in plain words", (await lastChange(id)).text.includes(`${carpet.name} size 1000 Sq → 1200 Sq`), (await lastChange(id)).text);
      check("item rows follow the size", await rowsAgree(id));
      const total1 = b.grandTotal;

      const L2 = await list(id);
      b = await save(id, L2.map((l) => (l.productId === chair.id ? { ...l, deliveryLocation: "Entrance", notes: "White cover, with bow" } : l)));
      const c1 = b.documentLines!.find((l: any) => l.productId === chair.id)!;
      check("placed at and note changed", c1.deliveryLocation === "Entrance" && c1.notes === "White cover, with bow", c1);
      const t2 = (await lastChange(id)).text;
      check("history says place and note", t2.includes("placed at Stage → Entrance") && t2.includes('note added: "White cover, with bow"'), t2);
      check("size, place and note do not change the total", b.grandTotal === total1, [b.grandTotal, total1]);

      const L3 = await list(id);
      b = await save(id, [L3[2], L3[0], L3[1]]);
      check("order saved", same(b.documentLines!.map((l: any) => l.id), [L3[2].id, L3[0].id, L3[1].id]) && same((await get(id)).documentLines!.map((l) => l.position), [1, 2, 3]));
      check("history says the order changed", (await lastChange(id)).text.includes("order of the lines changed"));
      check("item rows follow the order", await rowsAgree(id));

      const L4 = await list(id);
      const noteId = uid();
      b = await save(id, [L4[0], { id: noteId, entryType: "note", text: "Bring extra rope" }, L4[1], { ...L4[2], text: "Come by 5 am" }]);
      check("note line added and changed", b.documentLines![1].text === "Bring extra rope" && b.documentLines![3].text === "Come by 5 am", b.documentLines);
      check("note rows follow", await rowsAgree(id));
      const t4 = (await lastChange(id)).text;
      check("history says the note lines", t4.includes('note line added: "Bring extra rope"') && t4.includes('note line "Come by 6 am" → "Come by 5 am"'), t4);
      b = await save(id, (await list(id)).filter((l) => l.id !== noteId));
      check("note line removed", b.documentLines!.length === 3 && (await rowsAgree(id)));
      check("an emptied note line is removed", (await save(id, (await list(id)).map((l) => (l.entryType === "note" ? { ...l, text: "  " } : l)))).documentLines!.length === 2);

      // swap, not sent
      b = await save(id, (await list(id)).map((l) => (l.productId === chair.id ? { ...l, productId: sofa.id, sizeSpec: "5 seat", unitPrice: 60 } : l)));
      const sw = b.documentLines!.find((l: any) => l.productId === sofa.id)!;
      check("item swapped, place and note kept", sw.itemName === sofa.name && sw.sizeSpec === "5 seat" && sw.unitPrice === 60 && sw.deliveryLocation === "Entrance" && sw.quantity === 20, sw);
      check("swap: total worked out again", subtotalRight(b) && (await rowsAgree(id)));
      check("history says the swap", (await lastChange(id)).text.includes(`${chair.name} (Big) × 20 changed to ${sofa.name} (5 seat) × 20`), (await lastChange(id)).text);

      b = await save(id, (await list(id)).filter((l) => l.productId !== sofa.id));
      check("item that was not sent deleted", b.documentLines!.length === 1 && subtotalRight(b) && (await rowsAgree(id)));
      const last = await err(async () => save(id, []));
      check("last item cannot be deleted", /at least one item.*cancel the bill/.test(last), last);
      check("a list with only a note is refused too", /at least one item/.test(await err(() => save(id, [{ id: uid(), entryType: "note", text: "x" }]))));
      check("too long a size is refused in plain words", /size for .* is too long/.test(await err(async () => save(id, (await list(id)).map((l) => ({ ...l, sizeSpec: "x".repeat(101) }))))));
      check("nothing moved in stock", same(await stock(carpet.id), { a: 100, r: 0, d: 0, m: 0, o: 100 }) && (await rowsOf("inventory_movements", "product_id", carpet.id)).every((m) => m.reference_type !== "BILL"));
    }

    // ---------------------------------------------------------------- 2. The item list's size follows only lines that still have the old size
    {
      const p = await newItem("Backdrop", "10x10", 30, 10);
      const hand = await makeBill([{ p, q: 1 }]);
      const plain = await makeBill([{ p, q: 1 }]);
      await save(hand, (await list(hand)).map((l) => ({ ...l, sizeSpec: "12x14" })));
      await store.updateProductDetails(p.id, { sizeSpec: "10x12" } as any, "Test");
      check("size typed on the bill stays when the item's size changes", (await get(hand)).documentLines![0].sizeSpec === "12x14" && (await rowsOf("bill_items", "bill_id", hand))[0].size_spec === "12x14");
      check("a bill that still had the old size follows", (await get(plain)).documentLines![0].sizeSpec === "10x12");
    }

    // ---------------------------------------------------------------- 3. Delete an item that was sent
    {
      const before = { c: await stock(carpet.id), h: await stock(chair.id) };
      const id = await makeBill([{ p: carpet, q: 40 }, { p: chair, q: 20 }]);
      const gp = await send(id, [[carpet, 40], [chair, 20]], { vehicleNumber: "TN 23 A 1", driverName: "Ravi" });
      check("sent: 40 out", same(await stock(carpet.id), { ...before.c, a: before.c.a - 40, r: before.c.r + 40 }));
      const without = (await list(id)).filter((l) => l.productId !== carpet.id);
      let caught: any = null;
      try { await save(id, without); } catch (e) { caught = e; }
      check("needs a yes first", caught?.code === "SENT_ITEMS" && caught.sentItems[0].toStock === 40 && /40 .* already went out on this bill.*Yes, put them back in stock/.test(caught.message), caught?.message);
      check("no yes: nothing changed", (await get(id)).documentLines!.length === 2 && (await stock(carpet.id)).r === before.c.r + 40);
      const b = await save(id, without, { putSentBack: true });
      check("deleted: 40 back in godown, owned the same", same(await stock(carpet.id), before.c), await stock(carpet.id));
      check("the other item stays out", (await stock(chair.id)).r === before.h.r + 20);
      const g = (await store.getGatePass(gp.id))!;
      check("delivery challan has only the chairs", g.items!.length === 1 && g.items![0].productId === chair.id && g.items![0].quantityDispatched === 20, g.items);
      check("status and counts worked out again", b.status === "OUT_ON_RENT" && b.totalDispatched === 20, [b.status, b.totalDispatched]);
      const mv = (await rowsOf("inventory_movements", "reference_id", id)).filter((m) => m.reference_type === "BILL");
      check("stock history row in plain words", mv.length === 1 && mv[0].quantity_change === 40 && mv[0].balance_after === before.c.a && mv[0].notes === `Taken off bill ${b.billNumber}: 40 back in stock`, mv);
      const t = (await lastChange(id)).text;
      check("history says what went back", t.includes(`removed ${carpet.name} (1000 Sq) × 40`) && t.includes(`40 ${carpet.name} taken off delivery challan ${gp.gatePassNumber} and put back in stock`), t);

      // reduce below what was sent, then send again
      await save(id, (await list(id)).map((l) => ({ ...l, quantity: 15 })), { putSentBack: true });
      check("reduced: 5 back in stock, 15 out", (await stock(chair.id)).a === before.h.a - 15 && (await store.getGatePass(gp.id))!.items![0].quantityDispatched === 15);
      await save(id, (await list(id)).map((l) => ({ ...l, quantity: 25 })));
      check("raising the number moves no stock", (await stock(chair.id)).r === before.h.r + 15);
      check("cannot send more than the bill has left", /at most 10 more/.test(await err(() => send(id, [[chair, 11]]))));
      const gp2 = await send(id, [[chair, 10]]);
      check("the rest can be sent", (await stock(chair.id)).r === before.h.r + 25);

      // two delivery challans: newest first
      await save(id, (await list(id)).map((l) => ({ ...l, quantity: 12 })), { putSentBack: true });
      const g1 = await store.getGatePass(gp.id);
      check("two delivery challans: newest emptied and removed, the first keeps 12", (await store.getGatePass(gp2.id)) === null && g1!.items![0].quantityDispatched === 12, g1?.items);
      check("history says the delivery challan is gone", (await lastChange(id)).text.includes(`delivery challan ${gp2.gatePassNumber} removed, nothing is left on it`), (await lastChange(id)).text);

      // swap the only item left: nothing is out any more, the bill is Booked again
      const s0 = await stock(sofa.id);
      const b5 = await save(id, (await list(id)).map((l) => ({ ...l, productId: sofa.id, sizeSpec: sofa.sizeSpec, unitPrice: 50, quantity: 4 })), { putSentBack: true });
      check("swap of a sent item: old one back in stock", same(await stock(chair.id), before.h), await stock(chair.id));
      check("swap: new one not sent yet", same(await stock(sofa.id), s0) && (await store.getGatePassesByBillId(id)).length === 0);
      check("bill is Booked again", b5.status === "ACTIVE" && b5.totalDispatched === 0 && b5.totalReturnedGood === 0, [b5.status, b5.totalDispatched]);

      // send, return and finish on the edited bill
      const gp3 = await send(id, [[sofa, 4]]);
      await comeBack(id, gp3.id, [[sofa, { good: 4 }]]);
      const b6 = await get(id);
      check("sent again and all back", b6.status === "PENDING_SETTLEMENT" && same(await stock(sofa.id), s0), b6.status);
      await store.recordPayment({ billId: id, paymentType: "RENTAL_PAYMENT", amount: b6.balanceDue, paymentMethod: "CASH", actor });
      await store.closeBill(id, { actor }, actor);
      check("edited bill can be finished", (await get(id)).status === "CLOSED");
      check("item rows still agree", await rowsAgree(id));
    }

    // ---------------------------------------------------------------- 4. Partly back
    {
      const c0 = await stock(carpet.id);
      const id = await makeBill([{ p: carpet, q: 40 }, { p: chair, q: 10 }]);
      const gp = await send(id, [[carpet, 40], [chair, 10]]);
      await comeBack(id, gp.id, [[carpet, { good: 30 }]]);
      let b = await save(id, (await list(id)).map((l) => (l.productId === carpet.id ? { ...l, quantity: 35 } : l)), { putSentBack: true });
      let gi = (await store.getGatePass(gp.id))!.items!.find((i) => i.productId === carpet.id)!;
      check("partly back: pieces still out go first", gi.quantityDispatched === 35 && gi.quantityReturned === 30 && (await stock(carpet.id)).r === c0.r + 5, gi);
      b = await save(id, (await list(id)).map((l) => (l.productId === carpet.id ? { ...l, quantity: 20 } : l)), { putSentBack: true });
      gi = (await store.getGatePass(gp.id))!.items!.find((i) => i.productId === carpet.id)!;
      check("then the ones already back, stock not counted twice", gi.quantityDispatched === 20 && gi.quantityReturned === 20 && same(await stock(carpet.id), c0), [gi, await stock(carpet.id)]);
      check("counts on the bill follow", b.totalDispatched === 30 && b.totalReturnedGood === 20 && b.status === "PARTIALLY_RETURNED", [b.totalDispatched, b.totalReturnedGood, b.status]);
      b = await save(id, (await list(id)).filter((l) => l.productId !== carpet.id));
      check("all back already: deleted without asking, no stock change", same(await stock(carpet.id), c0) && b.documentLines!.length === 1);
      check("chairs still out: the bill does not look all back", b.status === "OUT_ON_RENT" && b.totalReturnedGood === 0 && b.totalDispatched === 10, [b.status, b.totalReturnedGood, b.totalDispatched]);
      const inList = (await store.getBills()).find((x) => x.id === id)!;
      check("bills list says the same", inList.status === b.status && inList.totalDispatched === 10, inList.status);
      await comeBack(id, gp.id, [[chair, { good: 10 }]]);
      check("chairs come back", (await get(id)).status === "PENDING_SETTLEMENT");
    }

    // ---------------------------------------------------------------- 5. Damaged and missing pieces stay
    {
      const c0 = await stock(carpet.id);
      const id = await makeBill([{ p: carpet, q: 20 }, { p: chair, q: 10 }]);
      const gp = await send(id, [[carpet, 20], [chair, 10]]);
      await comeBack(id, gp.id, [[carpet, { good: 10, damaged: 3, missing: 2 }]]);
      const b0 = await get(id);
      const b = await save(id, (await list(id)).filter((l) => l.productId !== carpet.id), { putSentBack: true });
      const s = await stock(carpet.id);
      check("damaged item deleted: 5 out go back, 3 damaged and 2 missing stay counted", same(s, { a: c0.a - 5, r: c0.r, d: c0.d + 3, m: c0.m + 2, o: c0.o }) && balanced(s), s);
      const gi = (await store.getGatePass(gp.id))!.items!.find((i) => i.productId === carpet.id)!;
      check("delivery challan keeps the 5 damaged / missing", gi.quantityDispatched === 5 && gi.quantityDamaged === 3 && gi.quantityMissing === 2 && gi.quantityReturned === 0, gi);
      check("damage list and charges stay", b.incidents!.length === 2 && b.approvedDamageCharges === 500 && b.approvedMissingCharges === 300 && b.approvedDamageCharges === b0.approvedDamageCharges, b.incidents);
      check("counts: 15 on the papers, 5 accounted", b.totalDispatched === 15 && b.totalDamaged === 3 && b.totalMissing === 2 && b.status === "PARTIALLY_RETURNED", [b.totalDispatched, b.status]);
      // the bill page's own save keeps those counts
      const w = await store.saveBillWorkspaceChanges(id, { documentLines: (await get(id)).documentLines, notes: "checked" }, actor);
      check("bill page save keeps the counts and charges", w.status === "PARTIALLY_RETURNED" && (await get(id)).approvedDamageCharges === 500, w.status);
      await comeBack(id, gp.id, [[chair, { good: 10 }]]);
      const b2 = await get(id);
      check("rest comes back: ready to settle", b2.status === "PENDING_SETTLEMENT", b2.status);
      await store.recordPayment({ billId: id, paymentType: "RENTAL_PAYMENT", amount: b2.balanceDue, paymentMethod: "CASH", actor });
      await store.closeBill(id, { actor }, actor);
      check("finished with damage of a deleted item", (await get(id)).status === "CLOSED");
      // Finished bill: staff refused; owner can swap, finished bill with nothing out moves no stock
      const L = await list(id);
      check("finished bill: staff refused", /Only the owner or admin/.test(await err(() => save(id, L.map((l) => ({ ...l, sizeSpec: "Small" }))))));
      const f = await save(id, L.map((l) => ({ ...l, sizeSpec: "Small", notes: "ok" })), { allowFinished: true });
      check("finished bill: size and note changed, stays finished", f.status === "CLOSED" && f.documentLines![0].sizeSpec === "Small" && f.balanceDue === 0, f.status);
      const h0 = await stock(chair.id);
      const f2 = await save(id, (await list(id)).map((l) => ({ ...l, quantity: 6 })), { allowFinished: true });
      check("finished bill, fewer pieces: money to give back, so it opens again", f2.status !== "CLOSED" && f2.customerCredit > 0 && same(await stock(chair.id), h0), [f2.status, f2.customerCredit]);
    }

    // ---------------------------------------------------------------- 6. The same item on two lines
    {
      const h0 = await stock(chair.id);
      const id = await makeBill([{ p: chair, q: 10, place: "Stage" }, { p: chair, q: 6, place: "Hall" }]);
      const gp = await send(id, [[chair, 12]]);
      const L = await list(id);
      await save(id, [L[0], { ...L[1], quantity: 3 }]);
      check("two lines: 13 still cover the 12 sent, nothing asked", (await stock(chair.id)).r === h0.r + 12);
      await save(id, [L[0]], { putSentBack: true });
      check("two lines: one removed, only 2 come off", (await stock(chair.id)).r === h0.r + 10 && (await store.getGatePass(gp.id))!.items![0].quantityDispatched === 10);
      await save(id, [{ ...L[0], sizeSpec: "Small" }]);
      check("size corrected on a sent item shows on its delivery challan", (await store.getGatePass(gp.id))!.items![0].sizeSpec === "Small");
      await comeBack(id, gp.id, [[chair, { good: 10 }]]);
      check("two lines: all back in the end", same(await stock(chair.id), h0));
    }

    // ---------------------------------------------------------------- 7. Sent more than the stock showed
    {
      const p = await newItem("Fan", "", 20, 5);
      const id = await makeBill([{ p, q: 8 }, { p: chair, q: 1 }]);
      await send(id, [[p, 8]]);
      await save(id, (await list(id)).filter((l) => l.productId !== p.id), { putSentBack: true });
      const s = await stock(p.id);
      check("sent beyond stock, then taken off: counts still add up", s.r === 0 && s.a === 8 && s.o === 8 && balanced(s), s);
    }

    // ---------------------------------------------------------------- 8. One Date, and the Days on the item lines
    {
      const start = day(-2);
      const id = await makeBill([{ p: chair, q: 10 }, { p: sofa, q: 1 }]);
      const b0 = await get(id);
      const by = (b: any) => [String(b.rentalStartDate).slice(0, 10), String(b.expectedReturnDate).slice(0, 10), b.rentalDuration];
      const dayOf = (p: any, days: number) => async () => (await list(id)).map((l) => (l.productId === p.id ? { ...l, days } : l));
      const gp = await send(id, [[chair, 10]]);
      const backBy = async () => String((await store.getGatePass(gp.id))!.expectedReturnDate).slice(0, 10);

      let b = await save(id, await list(id));
      check("nothing changed: the bill keeps the dates it has", same(by(b), by(b0)), [by(b0), by(b)]);
      b = await save(id, await dayOf(sofa, 7)());
      check("the longest Days decides the last day", same(by(b), [start, plus(start, 6), 7]) && subtotalRight(b), by(b));
      check("each line keeps its own Days", same(b.documentLines!.map((l: any) => l.days), [2, 7]), b.documentLines!.map((l: any) => l.days));
      check("delivery challan return date follows", (await backBy()) === plus(start, 6), await backBy());
      check("history says the return date and days", /return by \d+ \w+ \d{4} → \d+ \w+ \d{4}; days 2 → 7/.test((await lastChange(id)).text), (await lastChange(id)).text);
      b = await save(id, await dayOf(sofa, 3)());
      check("fewer Days: back earlier", same(by(b), [start, plus(start, 2), 3]) && (await backBy()) === plus(start, 2), by(b));
      b = await save(id, await list(id), { dates: { fromDate: plus(start, 5) } });
      check("a new Date moves the whole rental, Days stay", same(by(b), [plus(start, 5), plus(start, 7), 3]) && same(b.documentLines!.map((l: any) => l.days), [2, 3]) && subtotalRight(b), by(b));
      check("date of supply follows the Date", String(b.supplyDate).slice(0, 10) === plus(start, 5), b.supplyDate);
      b = await save(id, await list(id), { dates: { fromDate: start } });
      check("and back again", same(by(b), [start, plus(start, 2), 3]), by(b));
      check("a date that does not exist refused", /correct date/.test(await err(async () => save(id, await list(id), { dates: { fromDate: "2026-02-31" } }))));

      // extra days added on the bill page
      await store.amendBill(id, { reason: "Kept longer", additionalRentalDays: 3 }, actor);
      const am = await get(id);
      const perDay = 10 * 5 + 1 * 50;
      check("Add extra days: 3 days and their rent", am.additionalRentalDays === 3 && am.additionalRentalCharges === 3 * perDay && same(by(am), [start, plus(start, 5), 3]), [am.additionalRentalCharges, by(am)]);
      b = await save(id, await list(id));
      check("an edit that leaves the dates alone keeps the extra days", b.additionalRentalDays === 3 && b.additionalRentalCharges === 3 * perDay && same(by(b), by(am)), [b.additionalRentalDays, by(b)]);
      b = await save(id, await list(id), { dates: { extraDays: 1 } });
      check("extra days 3 to 1: rent and return date follow", b.additionalRentalDays === 1 && b.additionalRentalCharges === perDay && same(by(b), [start, plus(start, 3), 3]) && subtotalRight(b), [b.additionalRentalCharges, by(b)]);
      b = await save(id, await dayOf(sofa, 4)());
      check("Days longer with 1 extra day: both counted", same(by(b), [start, plus(start, 4), 4]) && b.additionalRentalDays === 1, by(b));
      b = await save(id, await list(id), { dates: { extraDays: 0 } });
      check("extra days taken off", b.additionalRentalDays === 0 && b.additionalRentalCharges === 0 && same(by(b), [start, plus(start, 3), 4]), [b.additionalRentalCharges, by(b)]);
      check("extra days cannot start here", /Add extra days/.test(await err(async () => save(id, await list(id), { dates: { extraDays: 2 } }))));
      check("half a day refused", /whole number/.test(await err(async () => save(id, await list(id), { dates: { extraDays: 1.5 } }))));

      // A page opened before there was one Date still sends its to date
      const noDays = async () => (await list(id)).map((l) => { const { days, ...rest } = l; void days; return rest; });
      b = await save(id, await noDays(), { dates: { toDate: plus(start, 6) } });
      check("an old page's to date still works", same(by(b), [start, plus(start, 6), 6]) && subtotalRight(b), by(b));
      check("its to date before the from date is refused", /to date cannot be before the from date/.test(await err(async () => save(id, await list(id), { dates: { toDate: plus(start, -1) } }))));

      // bill date: only inside the year of the number
      const year = billYearOf(today);
      const other = today === year.start ? plus(today, 1) : plus(today, -1);
      b = await save(id, await list(id), { dates: { billDate: other } });
      check("bill date changed, number stays", String(b.billDate).slice(0, 10) === other && b.billNumber === b0.billNumber);
      const badYear = await err(async () => save(id, await list(id), { dates: { billDate: plus(year.start, -1) } }));
      check("bill date in another year refused in plain words", badYear.includes(`is for the year ${year.label}`), badYear);
      check("same rule on screen and server", same([billDatesFromDays(am, { longestBefore: 3, longestNow: 4, extraDays: 1 }).to, billDatesFromDays(am, { longestBefore: 3, longestNow: 3 }).changed], [plus(start, 4), false]));
    }

    // ---------------------------------------------------------------- 9. The same save twice (double press, or a retry after a lost reply)
    {
      const id = await makeBill([{ p: carpet, q: 20 }, { p: chair, q: 5 }, { text: "First note" }]);
      await send(id, [[carpet, 20]]);
      const c0 = await stock(carpet.id);
      const L = await list(id);
      const newLine = { id: uid(), productId: sofa.id, sizeSpec: "2 seat", deliveryLocation: "Stage", notes: "Gold", quantity: 3, unitPrice: 50, days: 2 };
      const data = {
        lines: [newLine, { ...L[1], sizeSpec: "Small" }, { ...L[0], quantity: 12 }, L[2], { id: uid(), entryType: "note", text: "Second note" }],
        fullList: true, putSentBack: true, dates: { toDate: plus(day(-2), 3) },
        charges: { transportCharges: 100, loadingCharges: 0, laborCharges: 0, discountAmount: 10, extraCharges: [{ label: "Generator", amount: 200 }] },
      };
      // Two servers' worth of stores at the same moment, on separate connections
      const [one, two] = await Promise.all([new SupabaseStore().changeBillItems(id, data as any, actor), new SupabaseStore().changeBillItems(id, data as any, actor)]);
      const b = await get(id);
      check("pressed twice: both answers are the same bill", one.grandTotal === two.grandTotal && one.billNumber === two.billNumber && same(one.documentLines!.map((l) => l.id), two.documentLines!.map((l) => l.id)));
      check("new item and new note are there once", b.documentLines!.filter((l) => l.productId === sofa.id).length === 1 && b.documentLines!.length === 5 && (await rowsOf("bill_items", "bill_id", id)).length === 5, b.documentLines!.length);
      const c1 = await stock(carpet.id);
      check("stock moved once", c1.a === c0.a + 8 && c1.r === c0.r - 8 && (await rowsOf("inventory_movements", "reference_id", id)).filter((m) => m.reference_type === "BILL").length === 1, c1);
      check("history has it once", (await lastChange(id)).count === 1, (await lastChange(id)).count);
      const upd = (await rowsOf("bills", "id", id))[0].updated_at;
      const three = await store.changeBillItems(id, data as any, actor);
      check("sent a third time later: nothing changes", three.grandTotal === b.grandTotal && same(await stock(carpet.id), c1) && (await lastChange(id)).count === 1 && same((await rowsOf("bills", "id", id))[0].updated_at, upd));
      check("rows agree", await rowsAgree(id));

      // swap twice, delete twice
      const swap = { lines: (await list(id)).map((l) => (l.productId === carpet.id ? { ...l, productId: sofa.id, sizeSpec: "", quantity: 1, unitPrice: 50 } : l)), fullList: true, putSentBack: true };
      await Promise.all([1, 2, 3].map(() => new SupabaseStore().changeBillItems(id, swap as any, actor)));
      const c2 = await stock(carpet.id);
      check("swap pressed three times: the 12 go back once", c2.a === c0.a + 20 && c2.r === c0.r - 20 && (await get(id)).documentLines!.length === 5, c2);

      // company change twice: one new number
      const other = await store.createCompany({ name: `Second Co ${uid().slice(0, 5)}`, displayName: "Second Co", gstType: "NON_GST", state: "Tamil Nadu", address: "x", phone: "9000000000", placeOfSupply: "Vellore", invoicePrefix: "SC-", quotationPrefix: "SCQ-", gatePassPrefix: "SCG-" } as any);
      const move = { lines: await list(id), fullList: true, companyId: other.id };
      const [m1, m2] = await Promise.all([1, 2].map(() => new SupabaseStore().changeBillItems(id, move as any, actor)));
      check("company changed twice: one new bill number", m1.billNumber === m2.billNumber && m1.companyId === other.id, [m1.billNumber, m2.billNumber]);

      // an id of another bill's line is never taken over
      const other2 = await makeBill([{ p: chair, q: 1 }]);
      const theirs = (await list(other2))[0].id;
      await save(id, [...(await list(id)), { id: theirs, productId: chair.id, quantity: 2, unitPrice: 5, days: 1 }]);
      check("another bill's line is not touched", (await list(other2))[0].quantity === 1 && (await rowsOf("bill_items", "bill_id", other2)).length === 1);
    }

    // ---------------------------------------------------------------- 10. Taking off while goods are being sent / coming back at the same moment
    {
      const h0 = await stock(chair.id);
      const id = await makeBill([{ p: chair, q: 30 }, { p: sofa, q: 1 }]);
      const gp = await send(id, [[chair, 10]]);
      const L = await list(id);
      const res = await Promise.allSettled([
        new SupabaseStore().changeBillItems(id, { lines: L.map((l) => (l.productId === chair.id ? { ...l, quantity: 8 } : l)), fullList: true, putSentBack: true } as any, actor),
        send(id, [[chair, 20]]),
        comeBack(id, gp.id, [[chair, { good: 4 }]]),
      ]);
      const s = await stock(chair.id);
      const counts = sentCountsByProduct(await store.getGatePassesByBillId(id)).get(chair.id)!;
      check("at the same moment: stock and delivery challans still agree", s.r - h0.r === counts.out && balanced(s) && s.o === h0.o && counts.sent <= 8, [res.map((r) => r.status), s, counts]);
    }

    // ---------------------------------------------------------------- 11. Old imported bill
    {
      const id = await makeBill([{ p: carpet, q: 5 }], { billNumber: `OLD-${uid().slice(0, 6)}`, notes: `${IMPORTED_BILL_NOTE} from book 3`, billDate: "2024-06-10", rentalStartDate: "2024-06-10", rentalEndDate: "2024-06-12" });
      const c0 = await stock(carpet.id);
      check("old bill: staff refused", /Only the owner or admin can edit an old bill/.test(await err(async () => save(id, await list(id)))));
      const b0 = await get(id);
      const b = await save(id, (await list(id)).map((l) => ({ ...l, sizeSpec: "800 Sq", quantity: 4 })), { allowFinished: true });
      check("old bill: owner can edit, no stock change, number and note stay", b.documentLines![0].sizeSpec === "800 Sq" && same(await stock(carpet.id), c0) && b.billNumber === b0.billNumber && b.notes === b0.notes);
      await store.recordPayment({ billId: id, paymentType: "RENTAL_PAYMENT", amount: b.balanceDue, paymentMethod: "CASH", actor });
      await store.closeBill(id, { actor }, actor);
      check("old bill can be finished without sending goods", (await get(id)).status === "CLOSED");
    }

    // ---------------------------------------------------------------- 12. An older screen that sends only items
    {
      const id = await makeBill([{ p: carpet, q: 3 }, { text: "Stay here" }, { p: chair, q: 4 }]);
      const L = (await list(id)).filter((l) => l.entryType !== "note").map((l) => ({ id: l.id, quantity: l.quantity, unitPrice: l.unitPrice }));
      const b = await store.changeBillItems(id, { lines: [L[1], { ...L[0], quantity: 2 }, { productId: sofa.id, quantity: 1, unitPrice: 50 }] }, actor);
      check("notes and order stay, new item at the end", same(b.documentLines!.map((l: any) => (l.entryType === "note" ? l.text : l.productId)), [carpet.id, "Stay here", chair.id, sofa.id]) && b.documentLines![0].quantity === 2, b.documentLines);
    }

    // A note added on the bill page itself has an id like "note-1766900000000-ab12", not a UUID
    {
      const id = await makeBill([{ p: carpet, q: 3 }]);
      const pageNote = { id: "note-1766900000000-ab12", entryType: "note", position: 2, text: "From the page", itemName: "From the page", quantity: 0, days: 0, unitPrice: 0, amount: 0 };
      await store.saveBillWorkspaceChanges(id, { documentLines: [...(await get(id)).documentLines!, pageNote] }, actor);
      const L = await list(id);
      const one: any[] = L.map((l) => (l.entryType === "note" ? { ...l, text: "Changed in the box" } : { ...l, sizeSpec: "Mini" }));
      const e1 = await err(() => save(id, one));
      const b1 = await get(id);
      check("a note added on the bill page can be changed in the box", e1 === "" && b1.documentLines!.length === 2 && b1.documentLines![1].text === "Changed in the box" && (await rowsAgree(id)), e1 || b1.documentLines);
      const proper = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
      check("the page's note gets a proper id when the box saves", b1.documentLines!.every((l) => proper.test(l.id)) && (await rowsOf("bill_items", "bill_id", id)).every((r) => proper.test(r.id)), b1.documentLines!.map((l) => l.id));
      const e2 = await err(() => save(id, one));
      check("the same save again adds no second note", e2 === "" && (await get(id)).documentLines!.length === 2 && (await lastChange(id)).count === 1, e2 || (await get(id)).documentLines);
      // Typed on the page, box opened before the page saved it: the box is the first to send this id
      const two = [...(await list(id)), { id: "note-1766900000001-cd34", entryType: "note", text: "Not saved yet" }];
      const historyBefore = (await lastChange(id)).count;
      const e3 = [await err(() => save(id, two)), await err(() => save(id, two))].join("");
      check("a page note the server has not seen is added once, one history line", e3 === "" && (await lastChange(id)).count === historyBefore + 1 && (await get(id)).documentLines!.length === 3 && (await rowsAgree(id)), e3 || (await get(id)).documentLines);
    }

    // ---------------------------------------------------------------- 13. Through the real API route, as it is and inside the "one press, one save" request key
    {
      process.env.SESSION_SECRET = "full-edit-test-only-secret-0123456789abcdefghijklmnop"; // never the real one
      const { SESSION_COOKIE_NAME, createSessionToken } = await import("@/lib/auth/session");
      const { withRequestKey } = await import("@/lib/idempotency/server");
      const { NextRequest } = await import("next/server.js");
      const route: any = await import("@/app/api/bills/[id]/items/route");
      const cookieFor = async (role: string, permissions?: string[]) => {
        let user: any = (await store.getUsers()).find((u: any) => u.role === role && u.status === "ACTIVE" && !permissions);
        if (!user) {
          const { data, error } = await db.from("users").insert({ email: `full-edit-${uid()}@example.test`, password_hash: "x", name: `Test ${role}`, role, status: "ACTIVE", permissions: permissions || [] }).select().single();
          if (error) throw new Error(JSON.stringify(error));
          user = await store.getUser(data.id);
        }
        const session = await store.createSession(user.id, "full-edit-test", "127.0.0.1");
        return `${SESSION_COOKIE_NAME}=${encodeURIComponent(await createSessionToken(user, session.id))}`;
      };
      const owner = await cookieFor("SUPER_ADMIN");
      const biller = await cookieFor("BILLING", ["bills:view", "bills:amend"]);
      const viewer = await cookieFor("BILLING", ["bills:view"]);
      const post = async (handler: any, id: string, body: unknown, cookie = owner, key?: string) => {
        const res: Response = await handler(
          new NextRequest(`http://localhost/api/bills/${id}/items`, { method: "POST", body: JSON.stringify(body), headers: { "content-type": "application/json", cookie, ...(key ? { "Idempotency-Key": key } : {}) } }),
          { params: Promise.resolve({ id }) }
        );
        return { status: res.status, body: (await res.json()) as any };
      };
      for (const [how, handler] of [["route", route.POST], ["route with request key", withRequestKey(route.POST)]] as [string, any][]) {
        const h0 = await stock(chair.id);
        const id = await makeBill([{ p: chair, q: 10 }, { p: sofa, q: 1 }]);
        await send(id, [[chair, 10]]);
        const L = await list(id);
        const body: any = { fullList: true, lines: [{ ...L[0], quantity: 6, sizeSpec: "Small" }, L[1], { id: uid(), entryType: "note", text: "Gate 2" }] };
        check(`${how}: no permission is refused`, (await post(handler, id, body, viewer, uid())).status === 403);
        const ask = await post(handler, id, body, owner, uid());
        check(`${how}: asks first (409, code and pieces)`, ask.status === 409 && ask.body.code === "SENT_ITEMS" && ask.body.sentItems[0].toStock === 4, ask);
        const yes = { ...body, putSentBack: true };
        const key = uid();
        const both = await Promise.all([post(handler, id, yes, owner, key), post(handler, id, yes, owner, key)]);
        check(`${how}: "Yes" pressed twice saves once`, both.every((r) => r.status === 200 && r.body.bill.documentLines.length === 3), both.map((r) => [r.status, r.body.error]));
        const late = await post(handler, id, yes, owner, key);
        check(`${how}: tried again after a lost reply, the same bill`, late.status === 200 && late.body.bill.grandTotal === both[0].body.bill.grandTotal, late.status);
        check(`${how}: stock moved once, one history line`, (await stock(chair.id)).r === h0.r + 6 && (await stock(chair.id)).a === h0.a - 6 && (await lastChange(id)).count === 1, await stock(chair.id));
        const bad = await post(handler, id, { ...yes, dates: { fromDate: day(0), toDate: day(-3) } }, owner, uid());
        check(`${how}: wrong dates come back in plain words`, bad.status === 400 && bad.body.error === "The to date cannot be before the from date.", bad);
      }
      const old = await makeBill([{ p: carpet, q: 5 }], { billNumber: `OLD-${uid().slice(0, 6)}`, notes: `${IMPORTED_BILL_NOTE} from book 3` });
      const oldBody = { fullList: true, lines: (await list(old)).map((l) => ({ ...l, sizeSpec: "Old size" })) };
      check("old bill: billing staff refused, owner allowed", (await post(route.POST, old, oldBody, biller)).status === 400 && (await post(route.POST, old, oldBody)).status === 200);
      const plain = await makeBill([{ p: carpet, q: 5 }]);
      check("open bill: billing staff with the right may edit", (await post(route.POST, plain, { fullList: true, lines: (await list(plain)).map((l) => ({ ...l, sizeSpec: "New" })) }, biller)).status === 200);
    }

    // ---------------------------------------------------------------- 13b. "Deliveries due": pieces still to send, item by item
    {
      // The bills list carries this count: "Deliveries due" reads it from there
      const left = async (id: string) => (await store.getBills()).find((b) => b.id === id)?.piecesLeftToSend;
      const id = await makeBill([{ p: carpet, q: 6 }, { p: chair, q: 10 }, { text: "Bring keys" }]);
      check("left to send: all, before sending", (await left(id)) === 16, (await left(id)));
      await send(id, [[carpet, 6]]);
      check("left to send: the chairs only", (await left(id)) === 10, (await left(id)));
      const l = await list(id);
      await save(id, [...l, { productId: sofa.id, quantity: 2, unitPrice: 50, days: 1, sizeSpec: "", deliveryLocation: "", notes: "" }]);
      check("left to send: an item added later counts too", (await left(id)) === 12, (await left(id)));
      await send(id, [[chair, 10], [sofa, 2]]);
      check("left to send: nothing, all sent", (await left(id)) === 0, (await left(id)));
    }
    // ---------------------------------------------------------------- 14. The rule itself
    {
      const c = { name: "x", sent: 40, out: 10, back: 25, lost: 5 };
      check("rule: out first, then back, damaged stay", same(sentPiecesToTakeOff(c, 0), { toStock: 10, alreadyBack: 25, lostStay: 5 }) && same(sentPiecesToTakeOff(c, 35), { toStock: 5, alreadyBack: 0, lostStay: 0 }) && same(sentPiecesToTakeOff(c, 60), { toStock: 0, alreadyBack: 0, lostStay: 0 }));
    }
  } catch (e) {
    fails++;
    console.log("FAIL stopped early:", (e as Error).stack);
  }
  console.log(fails === 0 ? "ALL PASSED" : `${fails} FAILED`);
  process.exit(fails === 0 ? 0 : 1);
})();
