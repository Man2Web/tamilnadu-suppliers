// Change the company a bill is billed by. Throwaway copy tns_items only.
import { randomUUID } from "crypto";
import store from "@/lib/db/store";
import { checkGstin } from "@/lib/utils/gstin";
// A made-up Karnataka GSTIN with a correct check digit
const KA_GSTIN = [..."0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ"].map((c) => "29ABCDE1234F1Z" + c).find((g) => checkGstin(g).isValid)!;

if (!String(process.env.DATABASE_URL).endsWith("/tns_items")) { console.log("REFUSING: not the test copy"); process.exit(2); }
let fails = 0;
const check = (name: string, ok: boolean, extra = "") => { if (!ok) fails++; console.log(`${ok ? "PASS" : "FAIL"} ${name} ${extra}`); };
const actor = { id: "test", name: "Test Owner", role: "SUPER_ADMIN" };
const err = async (f: () => Promise<any>) => { try { await f(); return ""; } catch (e) { return (e as Error).message; } };
const today = new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10);
const db = (store as any).supabase;

(async () => {
  try {
    const gstCo = (await store.getCompanies()).find((c: any) => c.isActive !== false && (c.gstType === "GST" || c.gstType === "GST_REGISTERED"))!;
    // Two more companies on the copy: one without GST, one GST company in Karnataka, and one switched off
    const plain = await store.createCompany({ ...gstCo, id: undefined, name: "Plain Rentals", gstType: "NON_GST", gstin: null, invoicePrefix: "PLN-", quotationPrefix: "PLQ-", gatePassPrefix: "PLG-", nextInvoiceNo: 1, isActive: true } as any);
    const kar = await store.createCompany({ ...gstCo, id: undefined, name: "Karnataka Branch", state: "Karnataka", stateCode: "29", gstin: KA_GSTIN, invoicePrefix: "KAR-", quotationPrefix: "KAQ-", gatePassPrefix: "KAG-", nextInvoiceNo: 1, isActive: true } as any);
    const off = await store.createCompany({ ...gstCo, id: undefined, name: "Old Firm", gstType: "NON_GST", gstin: null, invoicePrefix: "OLD-", quotationPrefix: "OLQ-", gatePassPrefix: "OLG-", nextInvoiceNo: 1, isActive: false } as any);
    const [pA] = (await store.getProducts()).filter((p: any) => p.isActive !== false && Number(p.availableQuantity) >= 20);
    const b = await store.createBill({ companyId: gstCo.id, customerName: "Company Move", customerPhone: "", supplyState: "Tamil Nadu",
      rentalStartDate: today, rentalEndDate: today, documentLines: [{ entryType: "product", productId: pA.id, itemName: pA.name, quantity: 10, unitPrice: 100 }], actor });
    check("bill without a phone saved", !!b.id && (b.customerPhone || "") === "", JSON.stringify(b.customerPhone));
    const id = b.id;
    const oldNumber = b.billNumber;
    check("with GST: 1180", b.grandTotal === 1180, String(b.grandTotal));
    const g = (await store.getBill(id))!;
    await store.createGatePass({ companyId: g.companyId, customerId: g.customerId, customerName: g.customerName, destinationBranch: "Main Branch",
      destinationAddress: g.customerAddress, billId: id, expectedReturnDate: g.expectedReturnDate, actor, items: [{ productId: pA.id, itemName: pA.name, quantityDispatched: 10 }] });
    await store.recordPayment({ billId: id, paymentType: "ADVANCE", amount: 500, paymentMethod: "CASH", actor });
    const lines = (await store.getBill(id))!.documentLines!.filter((l: any) => l.entryType !== "note").map((l: any) => ({ id: l.id, quantity: l.quantity, unitPrice: l.unitPrice }));

    check("switched-off company refused", /switched off/.test(await err(() => store.changeBillItems(id, { lines, companyId: off.id }, actor))));
    check("refused change kept the number", (await store.getBill(id))!.billNumber === oldNumber);

    // To the company without GST
    await store.changeBillItems(id, { lines, companyId: plain.id }, actor);
    const p1 = (await store.getBill(id))!;
    check("moved: company and number", p1.companyId === plain.id && /^PLN-.*0001$/.test(p1.billNumber) && (p1.companySnapshot as any)?.name === "Plain Rentals", `${p1.billNumber}`);
    check("no GST now: 1000, balance 500", p1.grandTotal === 1000 && Number(p1.totalTax) === 0 && p1.balanceDue === 500, `${p1.grandTotal} ${p1.totalTax} ${p1.balanceDue}`);
    check("tax type follows", String(p1.taxType) === "NON_GST", String(p1.taxType));
    const { data: pays } = await db.from("payments").select("company_id").eq("bill_id", id);
    check("payments moved", (pays || []).length === 1 && pays.every((x: any) => x.company_id === plain.id));
    const { data: gps } = await db.from("gate_passes").select("company_id, company_snapshot").eq("bill_id", id);
    check("gate pass moved", (gps || []).length === 1 && gps[0].company_id === plain.id && gps[0].company_snapshot?.name === "Plain Rentals");
    const { data: seq } = await db.from("document_sequences").select("next_no").eq("company_id", plain.id).eq("doc_type", "INVOICE");
    const { data: plainNow } = await db.from("companies").select("next_invoice_no").eq("id", plain.id).single();
    check("new company's counter moved on", Number(seq?.[0]?.next_no) === 2 || Number(plainNow.next_invoice_no) === 2, `${JSON.stringify(seq)} ${plainNow.next_invoice_no}`);

    // To the Karnataka GST company: supply in Tamil Nadu -> IGST
    await store.changeBillItems(id, { lines, companyId: kar.id }, actor);
    const k1 = (await store.getBill(id))!;
    check("other state: IGST 18%", /^KAR-.*0001$/.test(k1.billNumber) && Number(k1.igstAmount) === 180 && Number(k1.cgstAmount) === 0 && k1.grandTotal === 1180, `${k1.billNumber} igst ${k1.igstAmount} cgst ${k1.cgstAmount} ${k1.grandTotal}`);

    // Back to the first company: a new number in its series; the old number is not used again
    await store.changeBillItems(id, { lines, companyId: gstCo.id }, actor);
    const t1 = (await store.getBill(id))!;
    check("back: CGST+SGST, new number", t1.billNumber !== oldNumber && Number(t1.cgstAmount) === 90 && Number(t1.sgstAmount) === 90 && t1.grandTotal === 1180, `${oldNumber} -> ${t1.billNumber}`);
    const nb = await store.createBill({ companyId: gstCo.id, customerName: "Next One", customerPhone: "9876543219", rentalStartDate: today, rentalEndDate: today,
      documentLines: [{ entryType: "product", productId: pA.id, itemName: pA.name, quantity: 1, unitPrice: 10 }], actor });
    check("old number never given out again", nb.billNumber !== oldNumber && nb.billNumber !== t1.billNumber, `${oldNumber} ${t1.billNumber} ${nb.billNumber}`);

    // Same company sent: nothing changes
    await store.changeBillItems(id, { lines, companyId: gstCo.id }, actor);
    check("same company: number kept", (await store.getBill(id))!.billNumber === t1.billNumber);

    // An e-way bill at the government carries the company and the number: refused with the way out, and possible after it is deleted here
    const ewb = randomUUID();
    const { error: ewErr } = await db.from("eway_bills").insert({ id: ewb, eway_bill_number: "9" + String(Date.now()).slice(-11), bill_id: id, bill_number: t1.billNumber, eway_date: today });
    check("test e-way bill saved", !ewErr, JSON.stringify(ewErr));
    const wayOut = /E-way bill \d+ was made .* cancel it on the government e-way bill website\. Then delete it here in Bills > E-way bills/;
    const other = t1.companyId === plain.id ? gstCo.id : plain.id;
    const r1 = await err(() => store.changeBillItems(id, { lines, companyId: other }, actor));
    const r2 = await err(() => store.changeBillItems(id, { lines, billNumber: "HAND-1" }, actor));
    check("e-way bill: company and number refused, with what to do", wayOut.test(r1) && wayOut.test(r2), `${r1} | ${r2}`);
    await db.from("eway_bills").delete().eq("id", ewb);
    const h1 = await store.changeBillItems(id, { lines, billNumber: "HAND-1" }, actor);
    check("e-way bill deleted: the number can be changed", h1.billNumber === "HAND-1", h1.billNumber);
    await store.changeBillItems(id, { lines, billNumber: t1.billNumber }, actor);

    // Finished bill: staff refused, owner allowed, stays finished when still fully paid (non-GST -> lower total -> extra to give back)
    const { data: h } = await db.from("audit_logs").select("details").eq("entity_id", id).eq("action", "BILL_ITEMS_CHANGED");
    check("history names both companies and numbers", (h || []).some((x: any) => /billed by .* → Plain Rentals, bill number .* → PLN-.*0001/.test(x.details?.summary || "")), JSON.stringify((h || []).map((x: any) => x.details?.summary)));
    console.log(fails === 0 ? "ALL PASSED" : `${fails} FAILED`);
    process.exit(fails === 0 ? 0 : 1);
  } catch (e) { console.error("CRASH", e); process.exit(1); }
})();
