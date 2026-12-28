// Placed at + Note on each item: kept from quotation to bill, on bill page saves and Edit bill, and printed. Throwaway copy tns_items only.
import store from "@/lib/db/store";
import { generateBillPDF, generateQuotationPDF, gatePassInfoFromBill, groupByPlace } from "@/lib/pdf/generator";

if (!String(process.env.DATABASE_URL).endsWith("/tns_items")) { console.log("REFUSING: not the test copy"); process.exit(2); }
let fails = 0;
const check = (name: string, ok: boolean, extra = "") => { if (!ok) fails++; console.log(`${ok ? "PASS" : "FAIL"} ${name} ${extra}`); };
const actor = { id: "test", name: "Test Owner", role: "SUPER_ADMIN" };
const today = new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10);
const prod = (lines: any[]) => (lines || []).filter((l: any) => l.entryType !== "note");
const pdfHas = (doc: any, t: string) => String(doc.output()).includes(t);

(async () => {
  try {
    const co = (await store.getCompanies()).find((c: any) => c.isActive !== false)!;
    const [pA, pB] = (await store.getProducts()).filter((p: any) => p.isActive !== false && Number(p.availableQuantity) >= 20);
    const q = await store.createQuotation({ companyId: co.id, customerName: "Line Notes Test", customerPhone: "", placeOfSupply: "VIT Auditorium", deliveryLocation: "VIT Auditorium",
      rentalStartDate: today, rentalEndDate: today, actor,
      documentLines: [
        { entryType: "product", position: 1, productId: pA.id, itemName: pA.name, quantity: 10, days: 1, unitPrice: 100, amount: 1000, deliveryLocation: "Stage side", notes: "White colour" },
        { entryType: "product", position: 2, productId: pB.id, itemName: pB.name, quantity: 5, days: 1, unitPrice: 50, amount: 250, deliveryLocation: "VIT Auditorium", notes: null },
      ] });
    const ql = prod(q.documentLines!);
    check("quotation keeps Placed at + Note", ql[0].deliveryLocation === "Stage side" && ql[0].notes === "White colour" && !ql[1].notes, JSON.stringify(ql.map((l: any) => [l.deliveryLocation, l.notes])));
    const qpdf = generateQuotationPDF((await store.getQuotation(q.id))!);
    check("quotation PDF: items under place headings, note printed", pdfHas(qpdf, "(Stage side)") && pdfHas(qpdf, "(Other items)") && pdfHas(qpdf, "White colour") && !pdfHas(qpdf, "Placed at:") && !pdfHas(qpdf, "Note: White colour"));
    check("quotation PDF does not repeat the venue", !pdfHas(qpdf, "Placed at: VIT Auditorium"));

    // Saved quotation page: change the note of the first item
    const qd = (await store.getQuotation(q.id))!;
    await store.updateQuotation(q.id, { documentLines: qd.documentLines!.map((l: any) => l.productId === pA.id ? { ...l, notes: "White colour, with bow" } : l) } as any, actor);
    const qe = prod((await store.getQuotation(q.id))!.documentLines!);
    check("quotation edit saves the note", qe.some((l: any) => l.productId === pA.id && l.notes === "White colour, with bow" && l.deliveryLocation === "Stage side"), JSON.stringify(qe.map((l: any) => [l.deliveryLocation, l.notes])));
    await store.updateQuotation(q.id, { documentLines: qd.documentLines } as any, actor);
    await store.setQuotationStatus(q.id, "ISSUED", actor).catch(() => {});
    await store.setQuotationStatus(q.id, "ACCEPTED", actor);
    const bill = await store.convertQuotationToBill(q.id, undefined, { advancePaid: 0, actor });
    const bl = prod((await store.getBill(bill.id))!.documentLines!);
    check("bill made from quotation keeps both", bl.some((l: any) => l.productId === pA.id && l.deliveryLocation === "Stage side" && l.notes === "White colour"), JSON.stringify(bl.map((l: any) => [l.deliveryLocation, l.notes])));

    // Bill page: type a place and a note on the second item
    const b1 = (await store.getBill(bill.id))!;
    const sent = b1.documentLines!.map((l: any) => l.productId === pB.id ? { ...l, deliveryLocation: "Dining hall", pickupLocation: "Dining hall", notes: "Keep 2 spare" } : l);
    await store.saveBillWorkspaceChanges(bill.id, { documentLines: sent }, actor);
    const b2 = (await store.getBill(bill.id))!;
    const l2 = prod(b2.documentLines!).find((l: any) => l.productId === pB.id);
    check("bill page saves Placed at + Note", l2?.deliveryLocation === "Dining hall" && l2?.notes === "Keep 2 spare", JSON.stringify([l2?.deliveryLocation, l2?.notes]));

    // Edit bill (change a quantity): notes and places stay
    await store.changeBillItems(bill.id, { lines: prod(b2.documentLines!).map((l: any) => ({ id: l.id, quantity: l.productId === pA.id ? 12 : l.quantity, unitPrice: l.unitPrice })) }, actor);
    const b3 = (await store.getBill(bill.id))!;
    const l3 = prod(b3.documentLines!);
    check("Edit bill keeps both", l3.some((l: any) => l.productId === pA.id && l.quantity === 12 && l.deliveryLocation === "Stage side" && l.notes === "White colour")
      && l3.some((l: any) => l.productId === pB.id && l.deliveryLocation === "Dining hall" && l.notes === "Keep 2 spare"), JSON.stringify(l3.map((l: any) => [l.quantity, l.deliveryLocation, l.notes])));

    const bpdf = generateBillPDF(b3);
    check("bill PDF: place headings and notes", pdfHas(bpdf, "(Stage side)") && pdfHas(bpdf, "White colour") && pdfHas(bpdf, "(Dining hall)") && pdfHas(bpdf, "Keep 2 spare") && !pdfHas(bpdf, "Placed at:"));

    // Grouping rules: order of first place, same place in other letters joins it, notes stay with the item above, no place last
    const P = (text: string, hall: string) => ({ kind: "product", text, productId: text, hall, note: "", sizeSpec: "", quantity: 1, days: 1, unitPrice: 1, amount: 1 }) as any;
    const N = (text: string) => ({ kind: "note", text, productId: "", hall: "", note: "", sizeSpec: "", quantity: 0, days: 0, unitPrice: 0, amount: 0 }) as any;
    const g = groupByPlace([N("top"), P("a", "Stage"), N("after a"), P("b", ""), P("c", "Entrance"), P("d", "stage")]).map((r: any) => (r.kind === "place" ? `#${r.text}` : r.text));
    check("grouping order", JSON.stringify(g) === JSON.stringify(["top", "#Stage", "a", "after a", "d", "#Entrance", "c", "#Other items", "b"]), JSON.stringify(g));
    const none = [P("a", ""), N("n"), P("b", "")];
    check("no places: printed as typed", groupByPlace(none) === none);
    const gp = gatePassInfoFromBill(b3);
    check("gate pass gets place and note per item", gp.hallByProduct?.[pA.id] === "Stage side" && gp.noteByProduct?.[pA.id] === "White colour" && gp.noteByProduct?.[pB.id] === "Keep 2 spare", JSON.stringify([gp.hallByProduct, gp.noteByProduct]));
    console.log(fails === 0 ? "ALL PASSED" : `${fails} FAILED`);
    process.exit(fails === 0 ? 0 : 1);
  } catch (e) { console.error("CRASH", e); process.exit(1); }
})();
