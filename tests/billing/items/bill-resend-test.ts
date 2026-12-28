// Edit items on a bill (delete, change how many / days / rate, add), then send it again. Throwaway copy tns_items only.
import store from "@/lib/db/store";
import { generateBillPDF } from "@/lib/pdf/generator";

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
    const [pA, pB, pC] = (await store.getProducts()).filter((p: any) => p.isActive !== false && Number(p.availableQuantity) >= 20);
    const bill0 = await store.createBill({
      companyId: company.id, customerName: "Resend Test", customerPhone: "9" + String(Date.now()).slice(-9),
      rentalStartDate: today, rentalEndDate: today,
      documentLines: [
        { entryType: "product", productId: pA.id, itemName: pA.name, quantity: 10, unitPrice: 5 },
        { entryType: "product", productId: pB.id, itemName: pB.name, quantity: 4, unitPrice: 20 },
      ],
      actor,
    });
    const id = bill0.id;
    const lines = () => store.getBill(id).then((b) => b!.documentLines!.filter((l: any) => l.entryType !== "note"));

    // A Draft (never sent) bill: changes do not ask to send again
    const l0 = await lines();
    await store.changeBillItems(id, { lines: l0.map((l: any) => ({ id: l.id, quantity: l.quantity, unitPrice: l.unitPrice + 1 })) }, actor);
    let b = (await store.getBill(id))!;
    check("draft bill changed: no send-again mark", !b.sentAt && !b.changedAfterSentAt, `${b.sentAt} ${b.changedAfterSentAt}`);

    // Send it
    const s1 = await store.markBillSent(id, actor);
    check("first send recorded", !s1.alreadySent && Boolean(s1.sentAt));
    const s1b = await store.markBillSent(id, actor);
    check("second press without changes keeps the first time", s1b.alreadySent === true && s1b.sentAt === s1.sentAt);

    // Edit items: delete B, change A (how many, days, rate), add C with 2 days
    const l1 = await lines();
    const a = l1.find((l: any) => l.productId === pA.id)!;
    const e1 = await store.changeBillItems(id, {
      lines: [
        { id: a.id, quantity: 12, unitPrice: 7, days: 3 },
        { productId: pC.id, quantity: 5, unitPrice: 10, days: 2 },
      ],
    }, actor);
    const l2 = await lines();
    const a2 = l2.find((l: any) => l.productId === pA.id)!;
    const c2 = l2.find((l: any) => l.productId === pC.id)!;
    check("item deleted", !l2.some((l: any) => l.productId === pB.id), JSON.stringify(l2.map((l: any) => l.itemName)));
    check("item changed: how many, days, rate", a2.quantity === 12 && a2.days === 3 && a2.unitPrice === 7 && r2(a2.amount) === 252, JSON.stringify([a2.quantity, a2.days, a2.unitPrice, a2.amount]));
    check("new item with its own days", c2 && c2.days === 2 && r2(c2.amount) === 100, JSON.stringify(c2 && [c2.days, c2.amount]));
    check("total worked out again", r2(e1.subtotal) === 352, String(e1.subtotal));
    b = (await store.getBill(id))!;
    check("sent bill changed: asks to send again", Boolean(b.sentAt) && Boolean(b.changedAfterSentAt), `${b.sentAt} ${b.changedAfterSentAt}`);

    // Bad days refused
    const bad = await err(() => store.changeBillItems(id, { lines: [{ id: a.id, quantity: 12, unitPrice: 7, days: 0 }] }, actor));
    check("0 days refused", /days/.test(bad), bad);
    const bad2 = await err(() => store.changeBillItems(id, { lines: [{ id: a.id, quantity: 12, unitPrice: 7, days: 2.5 }] }, actor));
    check("half day refused", /whole number/.test(bad2), bad2);

    // Days left out: the line keeps its days
    await store.changeBillItems(id, { lines: (await lines()).map((l: any) => ({ id: l.id, quantity: l.quantity, unitPrice: l.unitPrice })) }, actor);
    const l3 = await lines();
    check("days kept when not sent", l3.find((l: any) => l.productId === pA.id)!.days === 3);

    // Printout shows the new lines
    const pdf = String(generateBillPDF((await store.getBill(id))!).output());
    check("new bill prints the changes", pdf.includes("252.00") && pdf.includes("100.00"));

    // Send again
    const s2 = await store.markBillSent(id, actor);
    b = (await store.getBill(id))!;
    check("send again records a new send", s2.sentAgain === true && !s2.alreadySent && s2.sentAt !== s1.sentAt, JSON.stringify(s2));
    check("send again clears the mark", !b.changedAfterSentAt && b.sentAt === s2.sentAt);
    const s3 = await store.markBillSent(id, actor);
    check("pressing again later changes nothing", s3.alreadySent === true);

    // Billed to change after sending also asks to send again
    await store.changeBillParties(id, { customerName: "Resend Test Pvt Ltd", customerPhone: b.customerPhone, customerAddress: b.customerAddress, customerGstin: "", shipToName: "", shipToAddress: "" } as any, actor);
    b = (await store.getBill(id))!;
    check("Billed to changed after sending: asks to send again", Boolean(b.changedAfterSentAt));
    await store.markBillSent(id, actor);
    b = (await store.getBill(id))!;
    check("sent again after Billed to change", !b.changedAfterSentAt);

    console.log(fails === 0 ? "ALL PASSED" : `${fails} FAILED`);
    process.exit(fails === 0 ? 0 : 1);
  } catch (e) { console.error("CRASH", e); process.exit(1); }
})();
