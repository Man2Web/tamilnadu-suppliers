// Billed to / Shipped to on a bill: saved on create, changed later, checked, recorded and printed. Throwaway copy tns_items only.
import store from "@/lib/db/store";
import { generateBillPDF } from "@/lib/pdf/generator";

if (!String(process.env.DATABASE_URL).endsWith("/tns_items")) { console.log("REFUSING: not the test copy"); process.exit(2); }
let fails = 0;
const check = (name: string, ok: boolean, extra = "") => { if (!ok) fails++; console.log(`${ok ? "PASS" : "FAIL"} ${name} ${extra}`); };
const actor = { id: "test", name: "Test Owner", role: "SUPER_ADMIN" };
const err = async (f: () => Promise<any>) => { try { await f(); return ""; } catch (e) { return (e as Error).message; } };
const today = new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10);
const db = (store as any).supabase;
const pdfHas = (b: any, t: string) => String(generateBillPDF(b).output()).includes(t);

(async () => {
  try {
    const co = (await store.getCompanies()).find((c: any) => c.isActive !== false)!;
    const [pA] = (await store.getProducts()).filter((p: any) => p.isActive !== false && Number(p.availableQuantity) >= 20);
    const mk = (extra: any) => store.createBill({ companyId: co.id, customerName: "Ravi Kumar", customerPhone: "9876543210", customerAddress: "12 Gandhi Road, Vellore",
      rentalStartDate: today, rentalEndDate: today, documentLines: [{ entryType: "product", productId: pA.id, itemName: pA.name, quantity: 2, unitPrice: 100 }], actor, ...extra });
    const a = await mk({ shipToName: "VIT University", shipToAddress: "Main Auditorium, Katpadi" });
    const a1 = (await store.getBill(a.id))!;
    check("new bill keeps Shipped to", a1.shipToName === "VIT University" && a1.shipToAddress === "Main Auditorium, Katpadi", JSON.stringify([a1.shipToName, a1.shipToAddress]));
    check("bill prints Shipped to name and address", pdfHas(a1, "VIT UNIVERSITY") && pdfHas(a1, "Main Auditorium, Katpadi") && pdfHas(a1, "RAVI KUMAR"));

    const b = await mk({});
    const b0 = (await store.getBill(b.id))!;
    check("no Shipped to: empty, prints the customer", !b0.shipToName && !b0.shipToAddress && pdfHas(b0, "12 Gandhi Road, Vellore"));
    const base = { customerName: "Ravi Kumar", customerPhone: "9876543210", customerAddress: "12 Gandhi Road, Vellore", customerGstin: "" };
    check("empty Billed to name refused", /Billed to name/.test(await err(() => store.changeBillParties(b.id, { ...base, customerName: "  " }, actor))));
    check("short phone refused", /10-digit/.test(await err(() => store.changeBillParties(b.id, { ...base, customerPhone: "12345" }, actor))));
    check("wrong GST no. refused", /GST no\./.test(await err(() => store.changeBillParties(b.id, { ...base, customerGstin: "33ABCDE1234F1Z0" }, actor))));
    await store.changeBillParties(b.id, { ...base, customerName: "Sri Ram Traders", customerGstin: "29ABCDE1234F1ZW", shipToName: "Ravi Kumar", shipToAddress: "Wedding hall, Arcot Road" }, actor);
    const b1 = (await store.getBill(b.id))!;
    check("Billed to and Shipped to changed", b1.customerName === "Sri Ram Traders" && b1.customerGstin === "29ABCDE1234F1ZW" && b1.shipToAddress === "Wedding hall, Arcot Road", JSON.stringify([b1.customerName, b1.customerGstin, b1.shipToName, b1.shipToAddress]));
    const cust = b1.customerId ? (await store.getCustomers()).find((c: any) => c.id === b1.customerId) : null;
    check("customer's saved name stays", !cust || cust.name === "Ravi Kumar", cust?.name);
    const { data: h } = await db.from("audit_logs").select("details, action_label").eq("entity_id", b.id).eq("action", "BILL_PARTIES_CHANGED");
    check("history says what changed", (h || []).some((x: any) => /Billed to name Ravi Kumar → Sri Ram Traders/.test(x.details?.summary || "") && /Shipped to address empty → Wedding hall, Arcot Road/.test(x.details?.summary || "")), JSON.stringify((h || []).map((x: any) => x.details?.summary)));
    check("bill prints new names", pdfHas(b1, "SRI RAM TRADERS") && pdfHas(b1, "Wedding hall, Arcot Road") && pdfHas(b1, "GSTIN : 29ABCDE1234F1ZW"));
    // Same as Billed to again
    await store.changeBillParties(b.id, { customerName: "Sri Ram Traders", customerPhone: "9876543210", customerAddress: "12 Gandhi Road, Vellore", customerGstin: "29ABCDE1234F1ZW", shipToName: "", shipToAddress: "" }, actor);
    const b2 = (await store.getBill(b.id))!;
    check("Same as Billed to clears Shipped to", !b2.shipToName && !b2.shipToAddress);
    // Nothing changed: no new history line
    const before = (await db.from("audit_logs").select("id").eq("entity_id", b.id).eq("action", "BILL_PARTIES_CHANGED")).data?.length;
    await store.changeBillParties(b.id, { customerName: "Sri Ram Traders", customerPhone: "9876543210", customerAddress: "12 Gandhi Road, Vellore", customerGstin: "29ABCDE1234F1ZW", shipToName: "", shipToAddress: "" }, actor);
    const after = (await db.from("audit_logs").select("id").eq("entity_id", b.id).eq("action", "BILL_PARTIES_CHANGED")).data?.length;
    check("no change, no history line", before === after, `${before} ${after}`);

    // Finished bill: owner/admin only; cancelled: never
    await store.updateBill(b.id, { status: "PAID" } as any, actor);
    check("finished bill refused without owner/admin", /owner or admin/.test(await err(() => store.changeBillParties(b.id, { ...base, customerName: "X Y" }, actor))));
    await store.changeBillParties(b.id, { ...base, customerName: "Final Name", allowFinished: true }, actor);
    check("finished bill changed by owner", (await store.getBill(b.id))!.customerName === "Final Name");
    await store.updateBill(a.id, { status: "CANCELLED" } as any, actor);
    check("cancelled bill refused", /cancelled/.test(await err(() => store.changeBillParties(a.id, { ...base, allowFinished: true }, actor))));
    console.log(fails === 0 ? "ALL PASSED" : `${fails} FAILED`);
    process.exit(fails === 0 ? 0 : 1);
  } catch (e) { console.error("CRASH", e); process.exit(1); }
})();
