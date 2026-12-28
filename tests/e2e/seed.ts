// Sample shop for the Playwright tests: sign-ins, items, customers and a bill at every stage.
// Only ever runs on the throwaway copy tns_e2e_web.
import { writeFileSync } from "fs";
import store from "@/lib/db/store";
import booksStore from "@/lib/db/booksStore";
import modulesStore from "@/lib/db/modulesStore";

if (!String(process.env.DATABASE_URL).endsWith("/tns_e2e_web")) { console.log("REFUSING: not the test copy"); process.exit(2); }
const actor = { id: "test", name: "Test Owner", role: "SUPER_ADMIN" };
const day = (n: number) => new Date(Date.now() + 5.5 * 3600_000 + n * 86400_000).toISOString().slice(0, 10);

const NAMES = ["Steel Chair with Red Cushion", "Banquet Round Table 5 ft", "Red Carpet", "Pandal Side Cloth White and Gold", "VIP Sofa Three Seater", "LED Par Light", "Copper Water Drum", "Gas Stove Three Burner", "Buffet Table Cover", "Stage Platform 8 x 4"];
const PLACES = ["Stage", "Entrance", "Side hall", "Outside entrance"];

(async () => {
  const pass = String(process.env.E2E_PASSWORD);
  const owner = await store.createUser({ name: "Playwright Owner", username: "e2e_owner", role: "SUPER_ADMIN", password: pass, mustChangePassword: false });
  const staff = await store.createUser({ name: "Playwright Staff", username: "e2e_staff", role: "BILLING", password: pass, mustChangePassword: false });
  // The accounts person: an Admin with the app's own standard permissions
  const accounts = await store.createUser({ name: "Playwright Accounts", username: "e2e_accounts", role: "ADMIN", password: pass, mustChangePassword: false });
  for (const u of [owner, staff, accounts]) await (store as any).supabase.from("users").update({ must_change_password: false }).eq("id", u.id);

  const companies = (await store.getCompanies()).filter((c: any) => c.isActive !== false);
  const co = companies[0] as any;
  if (companies.length < 2) await store.createCompany({ ...co, id: undefined, name: "Sri Lakshmi Shamiana Rentals", displayName: "Sri Lakshmi Shamiana Rentals", gstType: "NON_GST", gstin: null, invoicePrefix: "SLS-", quotationPrefix: "SLQ-", gatePassPrefix: "SLG-", nextInvoiceNo: 1, isActive: true } as any);

  const products: any[] = [];
  for (let i = 0; i < 40; i++) {
    const p = await store.createProduct({ name: `${NAMES[i % 10]}${i >= 10 ? ` No ${Math.floor(i / 10) + 1}` : ""}`, category: ["Furniture", "Cloth", "Lights", "Vessels"][i % 4], sizeSpec: i % 3 === 0 ? "1000 Sq ft" : i % 3 === 1 ? "4 x 8" : "", unit: "Nos", rentalRate: 15 + i * 5, totalOwnedQuantity: 500, availableQuantity: 500, replacementCost: 900 } as any);
    products.push(p);
  }
  const customers: any[] = [];
  for (const [i, name] of ["Kumar Wedding", "Sri Venkateswara Marriage Hall and Convention Centre", "Kostal India Private Limited", "Anbu", "Meena Caterers", "Vellore District Cooperative Society"].entries()) {
    customers.push(await store.createCustomer({ name, mobile: `98400000${10 + i}`, address: `${i + 1}, Gandhi Road, Vellore`, city: "Vellore", state: "Tamil Nadu" } as any));
  }
  const lines = (n: number, qty = 10) => Array.from({ length: n }, (_, i) => ({ entryType: "product", productId: products[i].id, itemName: products[i].name, sizeSpec: products[i].sizeSpec || undefined, quantity: qty + i, unitPrice: 20 + i * 10, days: 1, deliveryLocation: PLACES[i % 4], notes: i % 2 ? "Keep near the gate" : "" }));
  const bill = async (c: any, n: number, from = 0, to = 1, extra: any = {}) => (await store.getBill((await store.createBill({ companyId: co.id, customerId: c.id, customerName: c.name, customerPhone: c.mobile, customerAddress: c.address, supplyState: "Tamil Nadu", rentalStartDate: day(from), rentalEndDate: day(to), documentLines: lines(n), actor, ...extra } as any)).id))! as any;
  const send = async (b: any, count = 99) => store.createGatePass({ companyId: b.companyId, customerId: b.customerId, customerName: b.customerName, destinationBranch: "Main Branch", destinationAddress: b.customerAddress, billId: b.id, expectedReturnDate: b.expectedReturnDate, actor,
    items: b.documentLines.filter((l: any) => l.entryType !== "note").slice(0, count).map((l: any) => ({ productId: l.productId, itemName: l.itemName, quantityDispatched: l.quantity })) } as any);

  const booked = await bill(customers[0], 6);
  const out = await bill(customers[1], 12); await send(out);
  const part = await bill(customers[2], 4); await send(part, 2);
  const paidPart = await bill(customers[3], 3, -5, -2); await store.recordPayment({ billId: paidPart.id, paymentType: "ADVANCE", amount: 200, paymentMethod: "CASH", actor } as any);
  const cancelled = await bill(customers[4], 2); await store.cancelBill(cancelled.id, "Function postponed", actor);
  const back = await bill(customers[5], 2); await send(back);
  const gp = (await store.getGatePassesByBillId(back.id))[0] as any;
  await store.recordBillReturn(back.id, { returnDate: day(0), items: gp.items.map((it: any, i: number) => ({ gatePassItemId: it.id, productId: it.productId, itemName: it.itemName, goodQuantity: it.quantityDispatched - (i ? 0 : 1), damagedQuantity: i ? 0 : 1, damageChargeDecision: "CHARGE_CUSTOMER", repairCost: 150, damageNotes: "Leg bent" })) } as any, actor);

  const quote = async (c: any, n: number, d: number) => store.createQuotation({ companyId: co.id, customerId: c.id, customerName: c.name, customerPhone: c.mobile, customerAddress: c.address, supplyState: "Tamil Nadu", rentalStartDate: day(d), rentalEndDate: day(d + 1), documentLines: lines(n), branches: [{ branchName: "Main Branch", items: lines(n) }], items: lines(n), actor } as any);
  const q1 = await quote(customers[1], 5, 2), q2 = await quote(customers[2], 3, 5);
  await store.setQuotationStatus(q2.id, "ACCEPTED", actor).catch((e: any) => console.log("quote status:", e.message));

  await modulesStore.createPurchase({ vendorName: "Murugan Tent House", items: [{ itemName: "Rope", quantity: 10, rate: 50, gstRate: 18 } as any], addToStock: false } as any);
  await booksStore.createVendorPayment({ vendorName: "Murugan Tent House", amount: 100, paidThrough: "CASH" } as any);
  await booksStore.createExpense({ category: "FUEL", amount: 700, paidThrough: "CASH", paidTo: "Petrol bunk" } as any);

  const cust = await store.getCustomers(), comps = await store.getCompanies();
  const banking = await booksStore.getBankingData() as any;
  writeFileSync(String(process.env.E2E_IDS), JSON.stringify({ user: staff.id, booked: booked.id, out: out.id, outNo: out.billNumber, part: part.id, paidPart: paidPart.id, cancelled: cancelled.id, back: back.id, quote: q1.id, quoteOk: q2.id, customer: customers[1].id, company: comps[0].id, account: banking.accounts?.[0]?.id || null, products: products.slice(0, 12).map((p) => ({ id: p.id, name: p.name })), customers: cust.length }));
  console.log("SEEDED"); process.exit(0);
})().catch((e) => { console.error("SEED FAILED", e); process.exit(1); });
