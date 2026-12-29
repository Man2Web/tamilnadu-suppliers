// Changes in Companies, Customers, Products and Vendors show on old bills, quotations and other copies too.
// Owner's rules: bill numbers and GSTINs on old bills never change; a copy changed on purpose on one bill is kept.
// Throwaway copy tns_reflect only.
import store from "@/lib/db/store";
import { SupabaseStore } from "@/lib/db/supabaseStore";
import modulesStore from "@/lib/db/modulesStore";
import { REFLECT_FAILED_MESSAGE } from "@/lib/db/reflectChanges";
import { checkGstin } from "@/lib/utils/gstin";
import { generateBillPDF, generateQuotationPDF } from "@/lib/pdf/generator";
import pg from "pg";

if (!String(process.env.DATABASE_URL).endsWith("/tns_reflect")) { console.log("REFUSING: not the test copy"); process.exit(2); }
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
const one = async (table: string, id: string) => (await rows(table, "id", id))[0];
const notes = async (entityId: string, action: string) => (await rows("audit_logs", "entity_id", entityId)).filter((a) => a.action === action);
/** A valid GSTIN: the first 14 characters plus the check character that makes it pass */
const gstinFrom = (first14: string) => {
  for (const c of "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ") if (checkGstin(first14 + c).isValid) return first14 + c;
  throw new Error(`no GSTIN for ${first14}`);
};
const rnd = () => String(Date.now()).slice(-6) + String(Math.floor(Math.random() * 90 + 10));
const pdfText = (doc: any) => String(doc.output());
/** Money and numbers of a bill / quotation that must never change */
const money = (d: any) => JSON.stringify([d.billNumber || d.quotationNumber, d.grandTotal, d.subtotal, d.totalTax, d.balanceDue, d.amountPaid, d.status, d.taxType, d.updatedAt]);
// Table owner (the local macOS user over the socket), only to add / drop a check that forces a write to fail
const raw = new pg.Client({ host: "/tmp", database: "tns_reflect" });

(async () => {
  try {
    await raw.connect();
    const co = (await store.getCompanies()).find((c: any) => c.isActive !== false && (c.gstType === "GST" || c.gstType === "GST_REGISTERED"))!;
    const OLD_GSTIN = co.gstin!;
    const tag = rnd();
    const other = await store.createCompany({ ...co, id: undefined, name: `Other Rentals ${tag}`, displayName: `Other Rentals ${tag}`, gstType: "NON_GST", gstin: null,
      address: "99 Other Street, Chennai", invoicePrefix: `OB${tag}-`, quotationPrefix: `OQ${tag}-`, gatePassPrefix: `OG${tag}-`, nextInvoiceNo: 1, isActive: true } as any);
    const [pA, pB] = (await store.getProducts()).filter((p: any) => p.isActive !== false && Number(p.availableQuantity) >= 30);
    console.log(`company "${co.name}" (${OLD_GSTIN}), other company "${other.name}", items "${pA.name}" / "${pB.name}"`);

    // ---------------------------------------------------------------- setup: one customer's documents
    const C_PHONE = `98${tag.slice(0, 8)}`;
    const C_NAME = `Reflect Ravi ${tag}`;
    const C_ADDR = "12 Gandhi Road, Vellore";
    const C_GSTIN = gstinFrom("33ABCDE1234F1Z");
    const OLD_SIZE = `6f${tag.slice(-4)}`; // short, so it prints on one line in the Size column
    await store.updateProductDetails(pA.id, { sizeSpec: OLD_SIZE }, "Test Owner");
    const lines = [
      { entryType: "product", productId: pA.id, itemName: pA.name, sizeSpec: OLD_SIZE, quantity: 4, days: 1, unitPrice: 100 },
      { entryType: "product", productId: pA.id, itemName: pA.name, sizeSpec: "Typed 7 ft", quantity: 2, days: 1, unitPrice: 150 },
      { entryType: "note", itemName: OLD_SIZE, text: OLD_SIZE },
      { entryType: "product", productId: pB.id, itemName: pB.name, sizeSpec: OLD_SIZE, quantity: 3, days: 1, unitPrice: 50 },
    ];
    const mkBill = (companyId: string, extra: any = {}) => store.createBill({ companyId, customerName: C_NAME, customerPhone: C_PHONE, customerAddress: C_ADDR,
      customerGstin: C_GSTIN, rentalStartDate: today, rentalEndDate: today, actor, documentLines: lines, ...extra });
    const b1 = await mkBill(co.id, { shipToName: "VIT University", shipToAddress: "Main Auditorium, Katpadi" });
    const customerId = (await store.getBill(b1.id))!.customerId!;
    const q1 = await store.createQuotation({ companyId: co.id, customerId, customerName: C_NAME, customerPhone: C_PHONE, customerAddress: C_ADDR, customerGstin: C_GSTIN,
      rentalStartDate: today, rentalEndDate: today, actor, documentLines: lines });
    const b2 = await mkBill(other.id, { customerId });
    const bOwn = await mkBill(co.id, { customerId });
    await store.changeBillParties(bOwn.id, { customerName: "Sri Ram Traders", customerPhone: "9123456780", customerAddress: "Hall Road, Katpadi", customerGstin: C_GSTIN }, actor);
    const bNameOnly = await mkBill(co.id, { customerId });
    await store.changeBillParties(bNameOnly.id, { customerName: "Ravi & Sons", customerPhone: C_PHONE, customerAddress: C_ADDR, customerGstin: C_GSTIN }, actor);
    // Another customer with the same name and address (another phone, so another customer)
    const bD = await store.createBill({ companyId: co.id, customerName: C_NAME, customerPhone: `97${tag.slice(0, 8)}`, customerAddress: C_ADDR,
      rentalStartDate: today, rentalEndDate: today, actor, documentLines: [lines[0]] });
    const g1 = (await store.getBill(b1.id))!;
    await store.createGatePass({ companyId: g1.companyId, customerId: g1.customerId, customerName: g1.customerName, destinationBranch: "Main Branch",
      destinationAddress: g1.customerAddress, billId: b1.id, expectedReturnDate: g1.expectedReturnDate, actor,
      items: [{ productId: pA.id, itemName: pA.name, sizeSpec: OLD_SIZE, quantityDispatched: 4 }, { productId: pB.id, itemName: pB.name, sizeSpec: OLD_SIZE, quantityDispatched: 3 }] });
    const gp = (await store.getGatePassesByBillId(b1.id))[0];
    await store.recordPayment({ billId: b1.id, paymentType: "ADVANCE", amount: 500, paymentMethod: "CASH", actor });
    const pay = (await rows("payments", "bill_id", b1.id))[0];
    const rate = await modulesStore.saveCustomerRate({ customerId, customerName: C_NAME, productId: pB.id, productName: pB.name, rate: 45 });
    check("setup: bills, quotation, delivery challan, payment and special rate of one customer",
      !!customerId && b2.companyId === other.id && (await store.getBill(bOwn.id))!.customerName === "Sri Ram Traders" && !!gp && !!pay && !!rate.id && (await store.getBill(bD.id))!.customerId !== customerId);

    const docIds = { bills: [b1.id, b2.id, bOwn.id, bNameOnly.id, bD.id], quotations: [q1.id] };
    const snap = async () => ({
      bills: Object.fromEntries(await Promise.all(docIds.bills.map(async (id) => [id, (await store.getBill(id))!]))),
      quotations: Object.fromEntries(await Promise.all(docIds.quotations.map(async (id) => [id, (await store.getQuotation(id))!]))),
    });
    const start = await snap();

    // ================================================================ 1. Company: bill number prefix and details
    console.log("--- company");
    const NEW_ADDR = `7 Fort Road ${tag}, Vellore`;
    const NEW_PHONE = "9443012345";
    const NEW_GSTIN = gstinFrom("33ZZZZZ9999Z1Z");
    const NEW_PREFIX = `RF${tag}-`;
    const companyEdit = { ...co, address: NEW_ADDR, phone: NEW_PHONE, bankName: "Indian Bank", bankAccountNo: "6012345678", gstin: NEW_GSTIN, invoicePrefix: NEW_PREFIX };

    // A failure while putting the details on old bills undoes everything
    const realCo = SupabaseStore.prototype.putNewCompanyDetailsOnRecords;
    (SupabaseStore.prototype as any).putNewCompanyDetailsOnRecords = async function (this: any, ...args: any[]) {
      await realCo.apply(this, args as any);
      throw new Error("simulated failure");
    };
    const coFail = await err(() => store.updateCompany(co.id, companyEdit as any, "SUPER_ADMIN", "Test Owner"));
    (SupabaseStore.prototype as any).putNewCompanyDetailsOnRecords = realCo;
    check("company failure: plain message", coFail === REFLECT_FAILED_MESSAGE, coFail);
    const coAfterFail = (await store.getCompany(co.id))!;
    check("company failure: company not changed", coAfterFail.address === co.address && coAfterFail.gstin === OLD_GSTIN && coAfterFail.invoicePrefix === co.invoicePrefix);
    check("company failure: old bill not changed", (await store.getBill(b1.id))!.companySnapshot?.address === co.address);
    check("company failure: no history note", (await notes(co.id, "COMPANY_DETAILS_CHANGED")).length === 0);

    const coNotesBefore = (await notes(co.id, "COMPANY_DETAILS_CHANGED")).length;
    const savedCo = await store.updateCompany(co.id, companyEdit as any, "SUPER_ADMIN", "Test Owner");
    check("company saved with new address, GSTIN and prefix", savedCo.address === NEW_ADDR && savedCo.gstin === NEW_GSTIN && savedCo.invoicePrefix === NEW_PREFIX);
    const afterCo = await snap();
    for (const [label, d] of [["bill", afterCo.bills[b1.id]], ["quotation", afterCo.quotations[q1.id]], ["bill with own Billed to", afterCo.bills[bOwn.id]]] as const) {
      const s: any = d.companySnapshot || {};
      check(`company: ${label} shows the new address, phone and bank`, s.address === NEW_ADDR && s.phone === NEW_PHONE && s.bankName === "Indian Bank" && s.bankAccountNo === "6012345678", JSON.stringify([s.address, s.phone, s.bankName]));
      check(`company: ${label} keeps the old GSTIN, GST type and state`, s.gstin === OLD_GSTIN && s.gstType === (start as any)[label === "quotation" ? "quotations" : "bills"][d.id].companySnapshot.gstType && s.state === co.state, s.gstin);
    }
    check("company: bill numbers unchanged", docIds.bills.every((id) => afterCo.bills[id].billNumber === start.bills[id].billNumber) && afterCo.quotations[q1.id].quotationNumber === start.quotations[q1.id].quotationNumber);
    check("company: money, status, tax type and last-changed time unchanged", [...docIds.bills.map((id) => [afterCo.bills[id], start.bills[id]]), [afterCo.quotations[q1.id], start.quotations[q1.id]]].every(([a, b]) => money(a) === money(b)));
    check("company: other company's bill untouched", JSON.stringify(afterCo.bills[b2.id].companySnapshot) === JSON.stringify(start.bills[b2.id].companySnapshot));
    const gpSnap = (await one("gate_passes", gp.id)).company_snapshot || {};
    check("company: delivery challan shows the new address and phone, old GSTIN", gpSnap.address === NEW_ADDR && gpSnap.phone === NEW_PHONE && gpSnap.gstin === OLD_GSTIN && gpSnap.bankName === undefined, JSON.stringify(gpSnap));
    const billPdf = pdfText(generateBillPDF(afterCo.bills[b1.id]));
    check("company: printed old bill shows the new address and the old GSTIN", billPdf.includes(NEW_ADDR) && billPdf.includes(OLD_GSTIN) && !billPdf.includes(NEW_GSTIN) && !billPdf.includes(String(co.address)));
    check("company: printed old quotation shows the new address", pdfText(generateQuotationPDF(afterCo.quotations[q1.id])).includes(NEW_ADDR));
    const newBill = await store.createBill({ companyId: co.id, customerName: "New Prefix Test", customerPhone: "", rentalStartDate: today, rentalEndDate: today, actor, documentLines: [lines[0]] });
    check("company: a new bill uses the new prefix and the new GSTIN", newBill.billNumber.startsWith(NEW_PREFIX) && (newBill.companySnapshot as any)?.gstin === NEW_GSTIN, newBill.billNumber);
    const coNotes = await notes(co.id, "COMPANY_DETAILS_CHANGED");
    check("company: one history note", coNotes.length === coNotesBefore + 1 && /^Company details changed \(.*address.*\); updated on \d+ bills?, \d+ quotations? and \d+ delivery challans? \(GSTIN on old bills kept\)$/.test(coNotes[0]?.action_label || ""), coNotes[0]?.action_label);
    console.log(`  note: ${coNotes[0]?.action_label}`);
    await store.updateCompany(co.id, { ...savedCo } as any, "SUPER_ADMIN", "Test Owner");
    await store.updateCompany(co.id, { isActive: true }, "SUPER_ADMIN", "Test Owner");
    check("company: saving again without changes writes no note", (await notes(co.id, "COMPANY_DETAILS_CHANGED")).length === coNotesBefore + 1);

    // ================================================================ 2. Customer: name, phone, address
    console.log("--- customer");
    const N_NAME = `Ravi Kumar Traders ${tag}`;
    const N_PHONE = `96${tag.slice(0, 8)}`;
    const N_ADDR = "45 Officers Line, Vellore";
    const N_GSTIN = gstinFrom("33PQRST5678K1Z");
    const custEdit = { name: N_NAME, mobile: N_PHONE, billingAddress: N_ADDR, gstin: N_GSTIN };
    const beforeCust = await snap();

    // A real write failure half way (quotations refuse the new name): the bills already changed are undone too
    await raw.query(`ALTER TABLE quotations ADD CONSTRAINT reflect_test_block CHECK (customer_name <> '${N_NAME}') NOT VALID`);
    const custFail = await err(() => store.updateCustomer(customerId, custEdit as any, "Test Owner"));
    await raw.query(`ALTER TABLE quotations DROP CONSTRAINT reflect_test_block`);
    check("customer failure: plain message", custFail === REFLECT_FAILED_MESSAGE, custFail);
    check("customer failure: customer not changed", (await store.getCustomer(customerId))!.name === C_NAME);
    check("customer failure: bills written before the failure are undone", (await store.getBill(b1.id))!.customerName === C_NAME && (await store.getBill(b2.id))!.customerName === C_NAME);

    await store.updateCustomer(customerId, custEdit as any, "Test Owner");
    const afterCust = await snap();
    const cust = (await store.getCustomer(customerId))!;
    check("customer saved", cust.name === N_NAME && cust.mobile === N_PHONE && cust.billingAddress === N_ADDR && cust.gstin === N_GSTIN);
    // Every company has its own customers: a change to one is not a change to the other company's customer
    const own2 = afterCust.bills[b2.id];
    check("customer: other company's bill and customer untouched", own2.customerId !== customerId && own2.customerName === C_NAME && own2.customerPhone === C_PHONE && own2.customerAddress === C_ADDR, JSON.stringify([own2.customerName, own2.customerPhone]));
    for (const [label, d] of [["bill", afterCust.bills[b1.id]], ["quotation", afterCust.quotations[q1.id]]] as const) {
      check(`customer: ${label} shows the new name, phone and address`, d.customerName === N_NAME && d.customerPhone === N_PHONE && d.customerAddress === N_ADDR, JSON.stringify([d.customerName, d.customerPhone, d.customerAddress]));
      check(`customer: ${label} keeps the old GST no.`, d.customerGstin === C_GSTIN, String(d.customerGstin));
    }
    check("customer: Shipped to untouched", afterCust.bills[b1.id].shipToName === "VIT University" && afterCust.bills[b1.id].shipToAddress === "Main Auditorium, Katpadi");
    const own = afterCust.bills[bOwn.id];
    check("customer: bill whose Billed to was changed on purpose keeps it", own.customerName === "Sri Ram Traders" && own.customerPhone === "9123456780" && own.customerAddress === "Hall Road, Katpadi", JSON.stringify([own.customerName, own.customerPhone, own.customerAddress]));
    const nameOnly = afterCust.bills[bNameOnly.id];
    check("customer: bill with only the name changed on purpose keeps that name, phone and address follow", nameOnly.customerName === "Ravi & Sons" && nameOnly.customerPhone === N_PHONE && nameOnly.customerAddress === N_ADDR, JSON.stringify([nameOnly.customerName, nameOnly.customerPhone, nameOnly.customerAddress]));
    check("customer: other customer with the same name and address untouched", JSON.stringify([afterCust.bills[bD.id].customerName, afterCust.bills[bD.id].customerPhone, afterCust.bills[bD.id].customerAddress]) === JSON.stringify([beforeCust.bills[bD.id].customerName, beforeCust.bills[bD.id].customerPhone, beforeCust.bills[bD.id].customerAddress]));
    check("customer: money, numbers, status and last-changed time unchanged", [...docIds.bills.map((id) => [afterCust.bills[id], beforeCust.bills[id]]), [afterCust.quotations[q1.id], beforeCust.quotations[q1.id]]].every(([a, b]) => money(a) === money(b)));
    check("customer: company details on the bills unchanged", docIds.bills.every((id) => JSON.stringify(afterCust.bills[id].companySnapshot) === JSON.stringify(beforeCust.bills[id].companySnapshot)));
    check("customer: payment, delivery challan and special rate show the new name",
      (await one("payments", pay.id)).customer_name === N_NAME && (await one("gate_passes", gp.id)).customer_name === N_NAME && (await one("customer_rates", rate.id)).customer_name === N_NAME);
    check("customer: printed old bill shows the new name", pdfText(generateBillPDF(afterCust.bills[b1.id])).includes(N_NAME.toUpperCase()));
    const custNotes = await notes(customerId, "CUSTOMER_DETAILS_CHANGED");
    check("customer: one history note", custNotes.length === 1 && /^Customer details changed \(name, phone, address\); updated on \d+ bills, \d+ quotations?, 1 payment, 1 delivery challan and 1 special rate \(GST no\. on old bills kept\)$/.test(custNotes[0]?.action_label || ""), custNotes[0]?.action_label);
    console.log(`  note: ${custNotes[0]?.action_label}`);
    await store.updateCustomer(customerId, { notes: "VIP" } as any, "Test Owner");
    check("customer: changing only notes keeps the address and writes no note", (await store.getCustomer(customerId))!.billingAddress === N_ADDR && (await notes(customerId, "CUSTOMER_DETAILS_CHANGED")).length === 1);
    await store.updateCustomer(customerId, { mobile: "", billingAddress: "" } as any, "Test Owner");
    check("customer: clearing phone and address does not wipe them off old bills", (await store.getBill(b1.id))!.customerPhone === N_PHONE && (await store.getBill(b1.id))!.customerAddress === N_ADDR);

    // ================================================================ 3. Product: size
    console.log("--- product size");
    const NEW_SIZE = `8f${tag.slice(-4)}`;
    const beforeSize = await snap();
    const realSize = SupabaseStore.prototype.putNewItemSizeOnRecords;
    (SupabaseStore.prototype as any).putNewItemSizeOnRecords = async function (this: any, ...args: any[]) {
      await realSize.apply(this, args as any);
      throw new Error("simulated failure");
    };
    const sizeFail = await err(() => store.updateProductDetails(pA.id, { sizeSpec: NEW_SIZE }, "Test Owner"));
    (SupabaseStore.prototype as any).putNewItemSizeOnRecords = realSize;
    check("size failure: plain message", /^The size could not be changed on the old quotations and bills, so nothing was changed/.test(sizeFail), sizeFail);
    check("size failure: nothing changed", (await store.getProduct(pA.id))!.sizeSpec === OLD_SIZE && ((await store.getBill(b1.id))!.documentLines || []).some((l: any) => l.productId === pA.id && l.sizeSpec === OLD_SIZE));

    await store.updateProductDetails(pA.id, { sizeSpec: NEW_SIZE }, "Test Owner");
    const afterSize = await snap();
    const rest = (l: any) => { const { sizeSpec, ...r } = l || {}; void sizeSpec; return JSON.stringify(r); };
    for (const [label, d, b] of [["bill", afterSize.bills[b1.id], beforeSize.bills[b1.id]], ["quotation", afterSize.quotations[q1.id], beforeSize.quotations[q1.id]]] as const) {
      const dl = d.documentLines || [];
      check(`size: ${label} line of the item shows the new size`, dl.filter((l: any) => l.productId === pA.id && l.sizeSpec === NEW_SIZE).length === 1, JSON.stringify(dl.map((l: any) => [l.entryType, l.sizeSpec])));
      check(`size: ${label} size typed differently, note line and other item kept`, dl.some((l: any) => l.productId === pA.id && l.sizeSpec === "Typed 7 ft") && dl.some((l: any) => l.entryType === "note" && l.text === OLD_SIZE) && dl.some((l: any) => l.productId === pB.id && l.sizeSpec === OLD_SIZE));
      check(`size: ${label} nothing else on the lines changed`, dl.length === (b.documentLines || []).length && dl.every((l: any, i: number) => rest(l) === rest(b.documentLines![i])));
    }
    const bi = await rows("bill_items", "bill_id", b1.id);
    check("size: bill item rows follow (only the old size, only this item)", bi.filter((r) => r.product_id === pA.id && r.size_spec === NEW_SIZE).length === 1 && bi.some((r) => r.product_id === pA.id && r.size_spec === "Typed 7 ft") && bi.some((r) => r.product_id === pB.id && r.size_spec === OLD_SIZE), JSON.stringify(bi.map((r) => [r.entry_type, r.size_spec])));
    const qi = await rows("quotation_items", "quotation_id", q1.id);
    check("size: quotation item rows follow", qi.filter((r) => r.product_id === pA.id && r.size_spec === NEW_SIZE).length === 1 && qi.some((r) => r.product_id === pB.id && r.size_spec === OLD_SIZE));
    const gi = await rows("gate_pass_items", "gate_pass_id", gp.id);
    check("size: delivery challan items follow", gi.some((r) => r.product_id === pA.id && r.size_spec === NEW_SIZE) && gi.some((r) => r.product_id === pB.id && r.size_spec === OLD_SIZE), JSON.stringify(gi.map((r) => r.size_spec)));
    check("size: money unchanged", [...docIds.bills.map((id) => [afterSize.bills[id], beforeSize.bills[id]]), [afterSize.quotations[q1.id], beforeSize.quotations[q1.id]]].every(([a, b]) => money(a) === money(b)));
    check("size: printed bill shows the new size", pdfText(generateBillPDF(afterSize.bills[b1.id])).includes(NEW_SIZE));
    const sizeNotes = await notes(pA.id, "PRODUCT_SIZE_CHANGED");
    check("size: one history note", sizeNotes.length >= 1 && sizeNotes.some((n) => n.action_label.startsWith(`Size changed: ${OLD_SIZE} → ${NEW_SIZE}; updated on `)), sizeNotes.map((n) => n.action_label).join(" | "));
    console.log(`  note: ${sizeNotes.find((n) => n.action_label.includes(NEW_SIZE))?.action_label}`);

    // ================================================================ 4. Vendor: name
    console.log("--- vendor");
    const V_OLD = `Reflect Vendor ${tag}`;
    const V_NEW = `Reflect Vendor Traders ${tag}`;
    const V_GSTIN = gstinFrom("33VWXYZ1234A1Z");
    const v = await modulesStore.saveVendor({ name: V_OLD, gstin: V_GSTIN });
    const vOther = await modulesStore.saveVendor({ name: `Other Vendor ${tag}` });
    const pur = async (vendorId: string | null, vendorName: string) => {
      const id = crypto.randomUUID();
      const { error } = await db.from("purchases").insert({ id, purchase_number: `PUR-RF-${tag}-${id.slice(0, 6)}`, vendor_id: vendorId, vendor_name: vendorName, vendor_gstin: vendorId === v.id ? V_GSTIN : null,
        items: [{ itemName: "Rope", quantity: 1, rate: 100, gstRate: 0, amount: 100 }], subtotal: 100, total_amount: 100 });
      if (error) throw new Error(error.message);
      return id;
    };
    const pLinked = await pur(v.id, V_OLD);
    const pTyped = await pur(null, V_OLD);
    const pOwnWords = await pur(v.id, "Vendor's bill name");
    const pOtherVendor = await pur(vOther.id, `Other Vendor ${tag}`);
    const vpId = crypto.randomUUID();
    { const { error } = await db.from("vendor_payments").insert({ id: vpId, payment_number: `VP-RF-${tag}`, vendor_id: v.id, vendor_name: V_OLD, amount: 60, purchase_id: pLinked }); if (error) throw new Error(error.message); }
    const exId = crypto.randomUUID();
    { const { error } = await db.from("expenses").insert({ id: exId, expense_number: `EX-RF-${tag}`, category: "OTHER", amount: 75, vendor_id: v.id, paid_to: V_OLD, vendor_gstin: V_GSTIN }); if (error) throw new Error(error.message); }

    await raw.query(`ALTER TABLE vendor_payments ADD CONSTRAINT reflect_test_block CHECK (vendor_name <> '${V_NEW}') NOT VALID`);
    const vFail = await err(() => modulesStore.saveVendor({ name: V_NEW }, v.id, { name: "Test Owner", role: "SUPER_ADMIN" }));
    await raw.query(`ALTER TABLE vendor_payments DROP CONSTRAINT reflect_test_block`);
    check("vendor failure: plain message", vFail === REFLECT_FAILED_MESSAGE, vFail);
    check("vendor failure: nothing changed", (await one("vendors", v.id)).name === V_OLD && (await one("purchases", pLinked)).vendor_name === V_OLD);

    await modulesStore.saveVendor({ name: V_NEW }, v.id, { name: "Test Owner", role: "SUPER_ADMIN" });
    check("vendor renamed", (await one("vendors", v.id)).name === V_NEW);
    check("vendor: purchase of the vendor shows the new name, GSTIN kept", (await one("purchases", pLinked)).vendor_name === V_NEW && (await one("purchases", pLinked)).vendor_gstin === V_GSTIN);
    check("vendor: purchase saved with only the typed name follows (stays with the vendor)", (await one("purchases", pTyped)).vendor_name === V_NEW);
    check("vendor: name typed differently on a purchase kept", (await one("purchases", pOwnWords)).vendor_name === "Vendor's bill name");
    check("vendor: other vendor's purchase untouched", (await one("purchases", pOtherVendor)).vendor_name === `Other Vendor ${tag}`);
    const vp = await one("vendor_payments", vpId);
    check("vendor: payment shows the new name, amount unchanged", vp.vendor_name === V_NEW && Number(vp.amount) === 60);
    const ex = await one("expenses", exId);
    check("vendor: expense paid to the vendor shows the new name, amount and GSTIN unchanged", ex.paid_to === V_NEW && Number(ex.amount) === 75 && ex.vendor_gstin === V_GSTIN);
    const vNotes = await notes(v.id, "VENDOR_RENAMED");
    check("vendor: one history note", vNotes.length === 1 && vNotes[0].action_label === `Vendor name changed: ${V_OLD} → ${V_NEW}; updated on 2 purchases, 1 payment and 1 expense (GSTIN kept)` && vNotes[0].actor_name === "Test Owner", vNotes[0]?.action_label);
    await modulesStore.saveVendor({ mobile: "9000000001" }, v.id);
    check("vendor: changing only the phone writes no note", (await notes(v.id, "VENDOR_RENAMED")).length === 1 && (await one("vendors", v.id)).name === V_NEW);

    console.log(fails === 0 ? "ALL PASSED" : `${fails} FAILED`);
    await raw.end();
    process.exit(fails === 0 ? 0 : 1);
  } catch (e) { console.error("CRASH", e); try { await raw.end(); } catch { /* */ } process.exit(1); }
})();
