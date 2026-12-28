import store from "@/lib/db/store";
import crypto from "crypto";
if (!String(process.env.DATABASE_URL).endsWith("/tns_fix_quotes")) {
  console.log("Wrong database: this test only runs on tns_fix_quotes");
  process.exit(2);
}

let fails = 0;
const check = (name: string, ok: boolean, extra = "") => {
  if (!ok) fails++;
  console.log(`${ok ? "PASS" : "FAIL"} ${name} ${extra}`);
};
const expectError = async (name: string, fn: () => Promise<unknown>, part: string) => {
  try {
    await fn();
    check(name, false, "no error");
  } catch (e) {
    const m = (e as Error).message;
    check(name, m.includes(part), m);
  }
};
const actor = { id: "t", name: "Test", role: "SUPER_ADMIN" };
const s: any = store;

(async () => {
  const company = (await store.getCompanies())[0];
  const prod = (await store.getProducts())[0];
  const today = new Date().toISOString().slice(0, 10);
  const lines = (qty: number, rate: number) => {
    const items = [{ id: crypto.randomUUID(), entryType: "product", position: 1, productId: prod.id, itemName: prod.name, sizeSpec: "", quantity: qty, days: 1, unitPrice: rate, amount: qty * rate }];
    return { items, documentLines: items };
  };
  const base = (name: string, phone: string, extra: Record<string, unknown> = {}) => ({
    companyId: company.id,
    customerName: name,
    customerPhone: phone,
    customerAddress: "x",
    rentalStartDate: today,
    rentalEndDate: today,
    rentalDays: 1,
    ...lines(2, 100),
    actor,
    ...extra,
  });
  const customersWithPhone = async (digits: string) =>
    (await store.getCustomers()).filter((c) => String(c.mobile).replace(/\D/g, "").endsWith(digits));

  try {
    // ---------------- 1. Same person = same phone ----------------
    const a = await store.createCustomer({ name: "ZZ Same Name", mobile: "91111 11111", billingAddress: "x" });
    await expectError(
      "Customers page: a phone saved for someone else is refused",
      () => store.createCustomer({ name: "ZZ Someone Else", mobile: "+91-9111111111", billingAddress: "x" }),
      "This phone number is already saved for ZZ Same Name."
    );
    const sameName = await store.createCustomer({ name: "ZZ Same Name", mobile: "9222222222", billingAddress: "x" });
    check("Customers page: same name with another phone is a new customer", sameName.id !== a.id);

    const q1 = await store.createQuotation(base("ZZ Same Name", "9333333333"));
    check(
      "same name, new phone: quotation gets a NEW customer (not the old one)",
      q1.customerId !== a.id && q1.customerId !== sameName.id && (await customersWithPhone("9333333333")).length === 1,
      q1.customerId
    );
    const q2 = await store.createQuotation(base("Some Other Name", "091111-11111"));
    check("same phone written differently: same customer", q2.customerId === a.id, q2.customerId);
    const q3 = await store.createQuotation(base("ZZ Same Name", "9111111111", { customerId: a.id }));
    check("picked customer with their own phone is kept", q3.customerId === a.id);
    const q4 = await store.createQuotation(base("ZZ Same Name", "9222222222", { customerId: a.id }));
    check("picked customer but another person's phone: that person, not the picked one", q4.customerId === sameName.id, q4.customerId);
    const before = (await store.getCustomers()).length;
    await expectError(
      "a new customer that cannot be saved stops the save (no unsaved customer id)",
      () => s.ensureCustomerId({ customerName: "N".repeat(400), customerPhone: "9444444444" }),
      ""
    );
    check("nothing saved for the failed customer", (await store.getCustomers()).length === before && (await customersWithPhone("9444444444")).length === 0);
    const billByPhone = await store.createBill(base("Typed Name", "9111111111"));
    check("bill typed with a saved phone: that customer", billByPhone.customerId === a.id);
    await store.cancelBill(billByPhone.id, "test", actor);

    // Phone changed on an OK'd quotation: the bill goes to the person with that phone, and the quotation follows
    const q5 = await store.createQuotation(base("ZZ Phone Change", "9555555555"));
    const firstCustomer = q5.customerId;
    await store.updateQuotation(q5.id, { customerPhone: "9222222222" } as any, actor);
    check("phone changed to a saved customer's phone: quotation moves to that customer", (await store.getQuotation(q5.id))!.customerId === sameName.id);
    await store.updateQuotation(q5.id, { customerPhone: "9666666666" } as any, actor);
    await store.setQuotationStatus(q5.id, "ACCEPTED", actor);
    const b5 = await store.convertQuotationToBill(q5.id, undefined, { advancePaid: 0, actor });
    const newPerson = await customersWithPhone("9666666666");
    check(
      "bill from a quotation whose phone changed: the customer with the new phone",
      newPerson.length === 1 && b5.customerId === newPerson[0].id && b5.customerId !== sameName.id && b5.customerId !== firstCustomer,
      b5.customerId
    );
    check("quotation linked to the same customer as its bill", (await store.getQuotation(q5.id))!.customerId === b5.customerId);
    await store.cancelBill(b5.id, "test", actor);

    // ---------------- 2. Advance cap ----------------
    const nextNo = async () => (await store.getCompany(company.id))!.nextInvoiceNo;
    const noBefore = await nextNo();
    await expectError("bill entry: advance above the total refused", () => store.createBill(base("ZZ Adv", "9777777777", { advancePaid: 999999 })), "The advance cannot be more than the bill total ₹");
    check("refused bill used no bill number (company counter)", (await nextNo()) === noBefore, `${noBefore} -> ${await nextNo()}`);
    await expectError("bill entry: advance below 0 refused", () => store.createBill(base("ZZ Adv", "9777777777", { advancePaid: -5 })), "cannot be less than 0");
    const full = await store.createBill(base("ZZ Adv", "9777777777"));
    const tail = (n: string) => Number(String(n).split("/").pop());
    check("refused bill used no bill number (next bill follows the last one)", tail(full.billNumber) === tail(b5.billNumber) + 1, `${b5.billNumber} -> ${full.billNumber}`);
    const paidInFull = await store.createBill(base("ZZ Adv", "9777777777", { advancePaid: full.grandTotal }));
    check("advance equal to the total is allowed", paidInFull.balanceDue === 0 && paidInFull.advancePaid === full.grandTotal, `${paidInFull.advancePaid}/${paidInFull.grandTotal}`);
    await store.cancelBill(full.id, "test", actor);

    const q6 = await store.createQuotation(base("ZZ Adv Quote", "9888888888"));
    await store.setQuotationStatus(q6.id, "ACCEPTED", actor);
    const billsBefore = (await store.getBills()).length;
    await expectError(
      "make bill from quotation: advance above the total refused",
      () => store.convertQuotationToBill(q6.id, undefined, { advancePaid: q6.grandTotal + 1, actor }),
      `The advance cannot be more than the bill total`
    );
    const q6After = (await store.getQuotation(q6.id))!;
    check("refused: quotation still OK'd, no bill made", q6After.status === "ACCEPTED" && !q6After.convertedBillId && (await store.getBills()).length === billsBefore);
    const b6 = await store.convertQuotationToBill(q6.id, undefined, { advancePaid: q6.grandTotal, actor });
    check("make bill with advance = total works", (await store.getBill(b6.id))!.balanceDue === 0);

    // ---------------- 5. Switched-off company ----------------
    await store.deactivateCompany(company.id, "SUPER_ADMIN");
    try {
      await expectError("switched-off company: no new quotation", () => store.createQuotation(base("ZZ Off", "9999999990")), "This company is switched off.");
      await expectError("switched-off company: no new bill", () => store.createBill(base("ZZ Off", "9999999990")), "This company is switched off.");
      const q7 = q6; // already billed; make another OK'd one is not possible now, so check conversion via a quote made earlier
      void q7;
      const imported = await store.createBill(base("ZZ Old Import", "9999999991", { billNumber: `IMP-${Date.now()}` }));
      check("old bill brought in from Excel (own number) still allowed", !!imported.id, imported.billNumber);
      await store.cancelBill(imported.id, "test", actor);
    } finally {
      await store.activateCompany(company.id, "SUPER_ADMIN");
    }
    check("company switched back on", (await store.getCompany(company.id))!.isActive === true);
  } catch (e) {
    fails++;
    console.log("ERROR", (e as Error).message, String((e as Error).stack || "").split("\n").slice(1, 4).join(" | "));
  } finally {
    console.log(fails ? `${fails} FAILED` : "ALL PASSED");
    process.exit(fails ? 1 : 0);
  }
})();
