import store from "@/lib/db/store";
if (!String(process.env.DATABASE_URL).endsWith("/tns_fix_bills")) process.exit(2);
let fails = 0;
const check = (n: string, ok: boolean, x = "") => { if (!ok) fails++; console.log(`${ok ? "PASS" : "FAIL"} ${n} ${x}`); };
const sum = (p: any) => p.availableQuantity + p.rentedQuantity + p.damagedQuantity + p.missingQuantity + (p.reservedQuantity || 0) + (p.maintenanceQuantity || 0);
const actor = { id: "t", name: "Test", role: "SUPER_ADMIN" };
(async () => {
  try {
    const company = (await store.getCompanies())[0];
    const prod: any = await store.createProduct({ name: "ZZ Over Test", categoryId: undefined, defaultRentalRate: 10, totalOwnedQuantity: 2, availableQuantity: 2, damagedQuantity: 0, rentedQuantity: 0, missingQuantity: 0, reservedQuantity: 0, maintenanceQuantity: 0, unit: "pcs" } as any);
    const cust: any = await store.createCustomer({ name: "ZZ Test Customer", phone: "9000000000", address: "Vellore" } as any);
    const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date());
    const bill: any = await store.createBill({ companyId: company.id, customerId: cust.id, customerName: cust.name, customerPhone: "9000000000", customerAddress: "Vellore",
      rentalStartDate: today, rentalEndDate: today, rentalDays: 1, actor,
      documentLines: [{ entryType: "product", position: 1, productId: prod.id, itemName: prod.name, quantity: 5, days: 1, unitPrice: 10, amount: 50 }] });
    await store.createGatePass({ companyId: company.id, customerId: cust.id, customerName: cust.name, billId: bill.id, destinationBranch: "Main Branch", destinationAddress: "Vellore", actor,
      items: [{ productId: prod.id, itemName: prod.name, quantityDispatched: 5 }] });
    let p: any = await store.getProduct(prod.id);
    check("send 5 of 2: owned raised to 5", p.totalOwnedQuantity === 5 && p.rentedQuantity === 5 && p.availableQuantity === 0, `${p.totalOwnedQuantity}/${p.availableQuantity}/${p.rentedQuantity}`);
    check("send: counts add up", p.totalOwnedQuantity === sum(p));
    const b: any = await store.getBill(bill.id);
    const gp = (await store.getGatePassesByBillId(bill.id))[0] as any;
    await store.recordBillReturn(bill.id, { gatePassId: gp.id, returnDate: today, items: [{ productId: prod.id, itemName: prod.name, goodQuantity: 5, damagedQuantity: 0, missingQuantity: 0 }] }, actor);
    p = await store.getProduct(prod.id);
    check("all back: owned 5, ready 5, none on rent", p.totalOwnedQuantity === 5 && p.availableQuantity === 5 && p.rentedQuantity === 0, `${p.totalOwnedQuantity}/${p.availableQuantity}/${p.rentedQuantity}`);
    check("return: counts add up", p.totalOwnedQuantity === sum(p));
    void b;
  } catch (e) { fails++; console.log("ERROR", (e as Error).message, String((e as Error).stack).split("\n").slice(1, 4).join(" | ")); }
  console.log(fails ? `${fails} FAILED` : "ALL PASSED"); process.exit(fails ? 1 : 0);
})();
