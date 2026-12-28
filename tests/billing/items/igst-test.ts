// IGST: bill made for another state, and switching a saved bill between CGST+SGST and IGST. Throwaway copy tns_items only.
import store from "@/lib/db/store";

if (!String(process.env.DATABASE_URL).endsWith("/tns_items")) { console.log("REFUSING: not the test copy"); process.exit(2); }
let fails = 0;
const check = (name: string, ok: boolean, extra = "") => { if (!ok) fails++; console.log(`${ok ? "PASS" : "FAIL"} ${name} ${extra}`); };
const actor = { id: "test", name: "Test Owner", role: "SUPER_ADMIN" };
const err = async (f: () => Promise<any>) => { try { await f(); return ""; } catch (e) { return (e as Error).message; } };
const today = new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10);
const db = (store as any).supabase;

(async () => {
  try {
    const co = (await store.getCompanies()).find((c: any) => c.isActive !== false && (c.gstType === "GST" || c.gstType === "GST_REGISTERED"))!;
    const [pA] = (await store.getProducts()).filter((p: any) => p.isActive !== false && Number(p.availableQuantity) >= 20);
    const mk = (supplyState?: string) => store.createBill({ companyId: co.id, customerName: "IGST Test", customerPhone: "", supplyState,
      rentalStartDate: today, rentalEndDate: today, documentLines: [{ entryType: "product", productId: pA.id, itemName: pA.name, quantity: 10, unitPrice: 100 }], actor });
    const k = await mk("Kerala");
    check("new bill for Kerala: IGST 180", Number(k.igstAmount) === 180 && Number(k.cgstAmount) === 0 && k.grandTotal === 1180, `${k.igstAmount} ${k.cgstAmount}`);
    const t = await mk("Tamil Nadu");
    check("new bill for Tamil Nadu: CGST+SGST", Number(t.cgstAmount) === 90 && Number(t.sgstAmount) === 90 && Number(t.igstAmount) === 0);

    const lines = (await store.getBill(t.id))!.documentLines!.filter((l: any) => l.entryType !== "note").map((l: any) => ({ id: l.id, quantity: l.quantity, unitPrice: l.unitPrice }));
    check("Other state with no state refused", /Choose the customer's state/.test(await err(() => store.changeBillItems(t.id, { lines, supplyState: "__other_state__" }, actor))));
    await store.changeBillItems(t.id, { lines, supplyState: "Karnataka" }, actor);
    const t2 = (await store.getBill(t.id))!;
    check("saved bill switched to IGST", t2.supplyState === "Karnataka" && Number(t2.igstAmount) === 180 && Number(t2.igstRate) === 18 && Number(t2.cgstAmount) === 0 && t2.grandTotal === 1180, `${t2.supplyState} ${t2.igstAmount} ${t2.cgstAmount}`);
    const { data: h } = await db.from("audit_logs").select("details").eq("entity_id", t.id).eq("action", "BILL_ITEMS_CHANGED");
    check("history says the GST change", (h || []).some((x: any) => /state for GST Tamil Nadu → Karnataka \(IGST\)/.test(x.details?.summary || "")), JSON.stringify((h || []).map((x: any) => x.details?.summary)));
    await store.changeBillItems(t.id, { lines, supplyState: "Tamil Nadu" }, actor);
    const t3 = (await store.getBill(t.id))!;
    check("and back to CGST+SGST", t3.supplyState === "Tamil Nadu" && Number(t3.cgstAmount) === 90 && Number(t3.igstAmount) === 0);
    // Nothing sent about the state: the bill keeps its own GST split
    await store.changeBillItems(k.id, { lines: (await store.getBill(k.id))!.documentLines!.filter((l: any) => l.entryType !== "note").map((l: any) => ({ id: l.id, quantity: 12, unitPrice: l.unitPrice })) }, actor);
    const k2 = (await store.getBill(k.id))!;
    check("other edits keep IGST", Number(k2.igstAmount) === 216 && Number(k2.cgstAmount) === 0 && k2.supplyState === "Kerala", `${k2.igstAmount} ${k2.supplyState}`);
    console.log(fails === 0 ? "ALL PASSED" : `${fails} FAILED`);
    process.exit(fails === 0 ? 0 : 1);
  } catch (e) { console.error("CRASH", e); process.exit(1); }
})();
