// TDS held as a %: the TDS line says the %, and the bill settles. Throwaway copy tns_items only.
import store from "@/lib/db/store";

if (!String(process.env.DATABASE_URL).endsWith("/tns_items")) { console.log("REFUSING: not the test copy"); process.exit(2); }
let fails = 0;
const check = (name: string, ok: boolean, extra = "") => { if (!ok) fails++; console.log(`${ok ? "PASS" : "FAIL"} ${name} ${extra}`); };
const actor = { id: "test", name: "Test Owner", role: "SUPER_ADMIN" };
const today = new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10);

(async () => {
  try {
    const co = (await store.getCompanies()).find((c: any) => c.isActive !== false && (c.gstType === "GST" || c.gstType === "GST_REGISTERED"))!;
    const [pA] = (await store.getProducts()).filter((p: any) => p.isActive !== false && Number(p.availableQuantity) >= 20);
    const b = await store.createBill({ companyId: co.id, customerName: "TDS Pct Test", customerPhone: "", rentalStartDate: today, rentalEndDate: today,
      documentLines: [{ entryType: "product", productId: pA.id, itemName: pA.name, quantity: 10, unitPrice: 1000 }], actor });
    check("bill 10,000 + GST = 11,800", b.grandTotal === 11800, String(b.grandTotal));
    // Screen: 2% of 10,000 (before GST) = 200; money received = 11,800 - 200 = 11,600
    const pay = await store.recordPayment({ billId: b.id, paymentType: "RENTAL_PAYMENT", amount: 11600, tdsAmount: 200, tdsPercent: 2, paymentMethod: "BANK_TRANSFER", actor });
    const pays = await store.getPayments(b.id);
    const t = pays.find((p: any) => p.paymentType === "TDS");
    check("TDS line of 200 says 2%", !!t && Number(t.amount) === 200 && t.notes === `TDS 2% held from payment ${pay.paymentNumber}`, JSON.stringify(t?.notes));
    const b2 = (await store.getBill(b.id))!;
    check("bill fully settled", Number(b2.balanceDue) === 0, String(b2.balanceDue));
    // A bad % is ignored in the words, not saved as nonsense
    const c = await store.createBill({ companyId: co.id, customerName: "TDS Pct Test 2", customerPhone: "", rentalStartDate: today, rentalEndDate: today,
      documentLines: [{ entryType: "product", productId: pA.id, itemName: pA.name, quantity: 1, unitPrice: 1000 }], actor });
    const pay2 = await store.recordPayment({ billId: c.id, paymentType: "RENTAL_PAYMENT", amount: 1000, tdsAmount: 20, tdsPercent: "abc", paymentMethod: "CASH", actor });
    const t2 = (await store.getPayments(c.id)).find((p: any) => p.paymentType === "TDS");
    check("no % given: plain words", t2?.notes === `TDS held from payment ${pay2.paymentNumber}`, JSON.stringify(t2?.notes));
    console.log(fails === 0 ? "ALL PASSED" : `${fails} FAILED`);
    process.exit(fails === 0 ? 0 : 1);
  } catch (e) { console.error("CRASH", e); process.exit(1); }
})();
