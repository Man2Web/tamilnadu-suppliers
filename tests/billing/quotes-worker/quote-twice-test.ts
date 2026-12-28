import store from "@/lib/db/store";
import crypto from "crypto";
if (!String(process.env.DATABASE_URL).endsWith("/tns_fix_quotes")) process.exit(2);
const actor = { id: "t", name: "Test", role: "SUPER_ADMIN" };
(async () => {
  const company = (await store.getCompanies())[0];
  const prods = (await store.getProducts()).slice(0, 1);
  const today = new Date().toISOString().slice(0, 10);
  const items = [{ id: crypto.randomUUID(), entryType: "product", position: 1, productId: prods[0].id, itemName: prods[0].name, sizeSpec: "", quantity: 2, days: 1, unitPrice: 10, amount: 20 }];
  const base = { companyId: company.id, customerName: "ZZ Twice", customerPhone: "9000000003", customerAddress: "x", rentalStartDate: today, rentalEndDate: today, rentalDays: 1, items, documentLines: items, actor };
  const before = (await store.getQuotations()).length;
  await store.createQuotation(base);
  let err = ""; try { await store.createQuotation(base); } catch (e) { err = (e as Error).message; }
  const after = await store.getQuotations();
  const empty = after.filter((q: any) => q.customerName === "ZZ Twice" && (q.branches || []).every((b: any) => (b.items || []).length === 0));
  const ok = after.length === before + 1 && err.length > 0;
  console.log(ok ? "PASS second save refused, no empty quotation left" : `FAIL count ${before}->${after.length} err=${err} empty=${empty.length}`);
  process.exit(ok ? 0 : 1);
})();
