// Server-logic checks for the settings / products / users / companies fixes. Runs ONLY on the throwaway copy.
if (!String(process.env.DATABASE_URL).endsWith("/tns_fix_settings")) process.exit(2);
// Sign test cookies with a throwaway secret (never the real one).
process.env.SESSION_SECRET = "settings-worker-test-only-secret-0123456789abcdefghijklmnop";

const APP = process.cwd() + "/src";
let failed = 0;
const ok = (name: string, cond: unknown, extra: unknown = "") => {
  if (cond) console.log("PASS", name, typeof extra === "string" ? extra : JSON.stringify(extra));
  else {
    failed++;
    console.log("FAIL", name, typeof extra === "string" ? extra : JSON.stringify(extra));
  }
};
async function refused(fn: () => Promise<unknown>): Promise<string | null> {
  try {
    await fn();
    return null;
  } catch (e: any) {
    return String(e?.message || e);
  }
}
const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date());

async function main() {
  const store: any = (await import(`${APP}/lib/db/store`)).default;
  const modulesStore: any = (await import(`${APP}/lib/db/modulesStore`)).default;
  const { addCategory, renameCategory, listCategories } = await import(`${APP}/lib/inventory/categories`);
  const { createSessionToken, SESSION_COOKIE_NAME } = await import(`${APP}/lib/auth/session`);
  const { ADMIN_PRESET_PERMISSIONS } = await import(`${APP}/lib/types/permissions`);
  const { gstinCheckDigit } = await import(`${APP}/lib/utils/gstin`);
  const XLSX = await import("xlsx");
  const sb = store.supabase;
  const rows = async (table: string, build: (q: any) => any = (q) => q) => {
    const { data, error } = await build(sb.from(table).select("*"));
    if (error) throw new Error(error.message);
    return data || [];
  };

  // ---------------- Financial years ----------------
  const years = await modulesStore.getFinancialYears();
  const usedYear = years[0];
  let fyMsg = await refused(() => modulesStore.deleteFinancialYear(usedYear.id));
  ok("FY: a year with bills cannot be deleted", fyMsg && /already numbered/.test(fyMsg), fyMsg || "");
  const spare = await modulesStore.createFinancialYear({ label: "2030-31", startDate: "2030-04-01", endDate: "2031-03-31" });
  fyMsg = await refused(() => modulesStore.deleteFinancialYear(spare.id));
  ok("FY: an unused year can be deleted when another is left", fyMsg === null, fyMsg || "");
  // The last-year rule: take the bills off the year in this copy only, then try to delete it
  const lone = await modulesStore.createFinancialYear({ label: "2031-32", startDate: "2031-04-01", endDate: "2032-03-31" });
  for (const y of await modulesStore.getFinancialYears()) if (y.id !== lone.id) {
    await store.supabase.from("bills").update({ financial_year_id: null }).eq("financial_year_id", y.id);
    await store.supabase.from("document_sequences").delete().eq("financial_year_id", y.id);
    await modulesStore.deleteFinancialYear(y.id);
  }
  fyMsg = await refused(() => modulesStore.deleteFinancialYear(lone.id));
  ok("FY: the only year cannot be deleted", fyMsg && /only financial year/.test(fyMsg), fyMsg || "");
  ok("FY: no activate/deactivate functions left", !modulesStore.activateFinancialYear && !modulesStore.deactivateFinancialYears);

  // ---------------- Products: name + size key ----------------
  const big = await store.createProduct({ name: "  ZZ  Chair ", sizeSpec: "Big", categoryName: "", unit: "", defaultRentalRate: 5 });
  ok("product: name trimmed, blank category -> General, unit -> Nos", big.name === "ZZ Chair" && big.categoryName === "General" && big.unit === "Nos", [big.name, big.categoryName, big.unit]);
  let msg = await refused(() => store.createProduct({ name: "zz chair", sizeSpec: " BIG " }));
  ok("product: same name + size (case/space) refused", !!msg, msg || "");
  const small = await store.createProduct({ name: "ZZ Chair", sizeSpec: "Small", defaultRentalRate: 4 });
  ok("product: same name, other size allowed", !!small.id);
  msg = await refused(() => store.updateProductDetails(small.id, { sizeSpec: "big" }));
  ok("product edit: changing size onto an existing item refused", !!msg, msg || "");
  msg = await refused(() => store.createProduct({ name: "ZZ Neg", defaultRentalRate: -1 }));
  ok("product: negative rate refused", !!msg, msg || "");
  msg = await refused(() => store.createProduct({ name: "ZZ Huge", totalOwnedQuantity: 1_000_001 }));
  ok("product: stock above 1,000,000 refused", !!msg, msg || "");
  const found = await store.findActiveProductByKey(" zz chair", "SMALL");
  ok("findActiveProductByKey finds by name + size", found?.id === small.id);
  const edited = await store.updateProductDetails(small.id, { sizeSpec: "Small ", unit: "Set", alias: "ZC", categoryName: "" });
  ok("product edit: size/unit/alias saved, blank category -> General", edited.sizeSpec === "Small" && edited.unit === "Set" && edited.alias === "ZC" && edited.categoryName === "General", [edited.sizeSpec, edited.unit, edited.alias, edited.categoryName]);
  // Not in use: a new item with the same name + size may be added; switching the old one back on is refused
  await store.updateProductDetails(big.id, { isActive: false });
  const big2 = await store.createProduct({ name: "ZZ Chair", sizeSpec: "Big" });
  ok("product: same key allowed when the old item is Not in use", !!big2.id);
  msg = await refused(() => store.updateProductDetails(big.id, { isActive: true }));
  ok("product: switching a duplicate back on refused", !!msg, msg || "");
  msg = await refused(() => store.updateProductDetails(small.id, { totalOwnedQuantity: 999 } as any));
  ok("product edit: stock change through edit refused", !!msg, msg || "");

  // ---------------- Delete: used items refused ----------------
  const unused = await store.createProduct({ name: "ZZ Unused" });
  ok("delete: unused item deleted", (await store.deleteProduct(unused.id)) === true);
  await modulesStore.createStockEntry({ productId: small.id, entryType: "STOCK_IN", quantity: 10, notes: "test", createdBy: "test" });
  msg = await refused(() => store.deleteProduct(small.id));
  ok("delete: item with stock history refused", !!msg && /cannot be deleted/.test(msg), msg || "");

  // ---------------- Limits ----------------
  msg = await refused(() => modulesStore.createStockEntry({ productId: small.id, entryType: "STOCK_IN", quantity: 1_000_001, createdBy: "t" }));
  ok("stock entry: above 1,000,000 refused", msg === "That number is too big. Type 1,000,000 or less.", msg || "");
  msg = await refused(() => modulesStore.saveStockCount({ counts: [{ productId: small.id, counted: 1_000_001 }], createdBy: "t" }));
  ok("stock count: above 1,000,000 refused", msg === "That number is too big. Type 1,000,000 or less.", msg || "");

  // ---------------- Categories ----------------
  await addCategory("ZZ Cat");
  msg = await refused(() => addCategory(" zz cat "));
  ok("category: duplicate refused", !!msg, msg || "");
  await store.updateProductDetails(big2.id, { categoryName: "ZZ Cat" });
  const moved = await renameCategory("ZZ Cat", "ZZ Cat Two");
  const big2After = await store.getProduct(big2.id);
  ok("category rename moves items", big2After.categoryName === "ZZ Cat Two" && moved.moved >= 1, [big2After.categoryName, moved]);
  const cats = await listCategories();
  ok("category list has General and the new name, not the old", cats.some((c: any) => c.name === "General") && cats.some((c: any) => c.name === "ZZ Cat Two") && !cats.some((c: any) => c.name === "ZZ Cat"));

  // ---------------- Users ----------------
  const tester = await store.createUser(
    { name: "ZZ Test Admin", username: "zz_test_admin", email: "", password: "  zzTest-pass-1  ", role: "ADMIN", status: "ACTIVE", permissions: ADMIN_PRESET_PERMISSIONS },
    "SUPER_ADMIN"
  );
  const [testerRow] = await rows("users", (q) => q.eq("id", tester.id));
  const bcrypt = await import("bcryptjs");
  ok("createUser: password saved trimmed", await bcrypt.compare("zzTest-pass-1", testerRow.password_hash || testerRow.password));
  ok("login lookup: username any case", (await store.getUserByUsernameOrEmail("ZZ_TEST_ADMIN"))?.id === tester.id);
  ok("login lookup: '%' matches nobody", !(await store.getUserByUsernameOrEmail("%")));
  ok("login lookup: '_' wildcard matches nobody", !(await store.getUserByUsernameOrEmail("zz_test_admi_")));
  ok("login lookup: email prefix alone no longer matches", !(await store.getUserByUsernameOrEmail("zz_test")));

  const s1 = await store.createSession(tester.id, "test", "127.0.0.1");
  await store.resetUserPassword(tester.id, "zzNew-pass-2", "SUPER_ADMIN");
  const s1After = await store.getSession(s1.id);
  ok("reset password ends the user's sessions", s1After?.status === "REJECTED", s1After?.status);

  await sb.from("audit_logs").insert({ id: crypto.randomUUID(), action: "CREATE", entity_type: "BILL", entity_id: "zz", actor_id: tester.id, actor_username: "zz_test_admin", created_at: new Date().toISOString() });
  msg = await refused(() => store.deleteUser(tester.id, "SUPER_ADMIN"));
  ok("delete user with bills refused", !!msg && /cannot be deleted/.test(msg), msg || "");
  const temp = await store.createUser({ name: "ZZ Temp", username: "zz_temp", password: "zzTemp-pass-1", role: "BILLING", status: "ACTIVE", permissions: [] }, "SUPER_ADMIN");
  ok("delete user with no records works", (await store.deleteUser(temp.id, "SUPER_ADMIN")) === true);
  const sa = (await rows("users", (q) => q.eq("role", "SUPER_ADMIN").eq("status", "ACTIVE")))[0];
  if (sa) {
    msg = await refused(() => store.toggleUserStatus(sa.id, "SUPER_ADMIN"));
    ok("switching off the last Super Admin refused", !!msg, msg || "");
  }

  // ---------------- Companies ----------------
  const [comp] = await store.getCompanies();
  const tnGstin = (pan: string) => { const f = `33${pan}1Z`; return f + gstinCheckDigit(f); };
  const kaGstin = (() => { const f = "29AAAAA0000A1Z"; return f + gstinCheckDigit(f); })();
  const second = await store.createCompany(
    { name: "ZZ Second Co", displayName: "ZZ Second", address: "x", state: "Tamil Nadu", stateCode: "33", placeOfSupply: "Tamil Nadu", gstType: "GST_REGISTERED", gstin: tnGstin("ZZZZZ1234Z"), invoicePrefix: "ZZS-", quotationPrefix: "ZZQ-", gatePassPrefix: "ZZG-", bankName: "b", bankAccountNo: "1", bankIfsc: "IFSC0000001" },
    "SUPER_ADMIN"
  );
  ok("company: created with a valid GSTIN", !!second.id);
  msg = await refused(() => store.updateCompany(second.id, { invoicePrefix: comp.invoicePrefix.toLowerCase() }, "SUPER_ADMIN"));
  ok("company edit: prefix used by another company refused", !!msg, msg || "");
  msg = await refused(() => store.updateCompany(second.id, { gstin: "33ABCDE1234F1Z0" }, "SUPER_ADMIN"));
  ok("company edit: wrong GSTIN refused", !!msg, msg || "");
  msg = await refused(() => store.updateCompany(second.id, { gstin: kaGstin }, "SUPER_ADMIN"));
  ok("company edit: GSTIN of another state refused", !!msg, msg || "");
  const renamed = await store.updateCompany(second.id, { displayName: "ZZ Second Renamed" }, "SUPER_ADMIN");
  ok("company edit: other fields still save", renamed.displayName === "ZZ Second Renamed");
  msg = await refused(() => store.createCompany({ ...second, id: undefined, name: "ZZ Third", displayName: "ZZ Third", invoicePrefix: "ZZT-", quotationPrefix: "ZZTQ-", gatePassPrefix: "ZZTG-", gstin: "33ABCDE1234F1Z0" }, "SUPER_ADMIN"));
  ok("company add: wrong GSTIN refused", !!msg, msg || "");

  const info = await store.getNextBillNumberInfo(comp.id);
  ok("next bill info", !!info.nextBillNumber, info);
  if (info.lastUsed > 0) {
    msg = await refused(() => store.setNextBillNumber(comp.id, info.lastUsed, "SUPER_ADMIN"));
    ok("next bill number at or below the last used refused", !!msg && /already made/.test(msg), msg || "");
  }
  msg = await refused(() => store.setNextBillNumber(comp.id, info.lastUsed + 5, "ADMIN"));
  ok("next bill number: not Super Admin refused", !!msg, msg || "");
  const after = await store.setNextBillNumber(comp.id, info.lastUsed + 5, "SUPER_ADMIN");
  ok("next bill number saved", after.nextNo === info.lastUsed + 5, after);
  const real = await store.getNextDocumentNumber(comp.id, "INVOICE", today);
  ok("the next bill really gets that number", real === after.nextBillNumber, [real, after.nextBillNumber]);

  // ---------------- Import old records (through the route, as a test admin) ----------------
  const session = await store.createSession(tester.id, "test", "127.0.0.1");
  const freshTester = await store.getUser(tester.id);
  const cookie = `${SESSION_COOKIE_NAME}=${await createSessionToken(freshTester, session.id)}`;
  const smallBefore = await store.getProduct(small.id);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([
    ["Name", "Category", "Size", "Unit", "Rental Rate", "Total Stock", "Security Deposit", "Replacement Value"],
    ["ZZ Import Item", "", "X", "", 3, 30, 0, 0],
    ["zz chair", "", "small", "", "", smallBefore.totalOwnedQuantity + 7, "", ""],
  ]), "Products");
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([
    ["Bill Number", "Bill Date", "Company", "Customer Name", "Customer Mobile", "Customer Address", "Customer GSTIN", "Rental Start Date", "Rental End Date", "Item Name", "Size", "Quantity", "Days", "Unit Price", "Transport Charges", "Loading Charges", "Labour Charges", "Other Charges", "Discount", "Grand Total", "Amount Paid", "Payment Method", "Notes"],
    ["ZZIMP-0001", today.split("-").reverse().join("/"), comp.invoicePrefix, "ZZ Import Customer", "9000000001", "Addr", "", today.split("-").reverse().join("/"), today.split("-").reverse().join("/"), "ZZ Chair", "Small", 5, 1, 4, 0, 0, 0, 0, 0, "", 0, "", ""],
  ]), "Bills");
  const buf = XLSX.write(wb, { type: "buffer", bookType: "xlsx" });
  const { POST: importPost } = await import(`${APP}/app/api/records/import/route`);
  const send = async (action: string) => {
    const fd = new FormData();
    fd.set("action", action);
    fd.set("defaultCompanyId", comp.id);
    fd.set("file", new File([buf], "t.xlsx", { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }));
    const res = await importPost(new Request("http://localhost/api/records/import", { method: "POST", headers: { cookie }, body: fd }));
    return { status: res.status, body: await res.json() };
  };
  const pre = await send("preview");
  ok("import preview ok", pre.status === 200, [pre.status, pre.body?.summary, pre.body?.error]);
  const exe = await send("execute");
  ok("import execute ok", exe.status === 200, [exe.status, exe.body?.error, exe.body?.productsCreated, exe.body?.productsUpdated, exe.body?.billsCreated, exe.body?.skipped]);
  const imported = (await store.getProducts()).find((p: any) => p.name === "ZZ Import Item");
  ok("import: new item has the stock, unit Nos, category General", imported && imported.totalOwnedQuantity === 30 && imported.availableQuantity === 30 && imported.unit === "Nos" && imported.categoryName === "General", imported && [imported.totalOwnedQuantity, imported.availableQuantity, imported.unit, imported.categoryName]);
  const newEntries = imported ? await rows("stock_entries", (q) => q.eq("product_id", imported.id)) : [];
  ok("import: new item stock is a Stock in with note Excel import", newEntries.length === 1 && newEntries[0].entry_type === "STOCK_IN" && newEntries[0].notes === "Excel import", newEntries.map((e: any) => [e.entry_type, e.quantity, e.notes]));
  const smallAfter = await store.getProduct(small.id);
  ok("import: existing item (matched by name + size) stock +7", smallAfter.totalOwnedQuantity === smallBefore.totalOwnedQuantity + 7, [smallBefore.totalOwnedQuantity, smallAfter.totalOwnedQuantity]);
  const smallEntries = (await rows("stock_entries", (q) => q.eq("product_id", small.id))).filter((e: any) => e.notes === "Excel import");
  ok("import: existing item change is a Stock in with note Excel import", smallEntries.length === 1 && smallEntries[0].entry_type === "STOCK_IN" && Number(smallEntries[0].quantity) === 7, smallEntries.map((e: any) => [e.entry_type, e.quantity]));
  const impBill = (await store.getBills()).find((b: any) => b.billNumber === "ZZIMP-0001");
  ok("import: old bill saved with the marker note", impBill && String(impBill.notes || "").startsWith("Imported historical record."), impBill?.notes);
  const smallAfterBill = await store.getProduct(small.id);
  ok("import: old bill did not change stock", smallAfterBill.availableQuantity === smallAfter.availableQuantity && smallAfterBill.rentedQuantity === smallAfter.rentedQuantity);

  // ---------------- Deliveries due ----------------
  const allQuotes = await store.getQuotations();
  const openQ = allQuotes.filter((q: any) => !q.convertedBillId);
  if (openQ.length >= 2) {
    await sb.from("quotations").update({ status: "ACCEPTED", delivery_date: today }).eq("id", openQ[0].id);
    await sb.from("quotations").update({ status: "SENT", delivery_date: today }).eq("id", openQ[1].id);
  }
  const liveBill = (await store.getBills()).find((b: any) => !["CANCELLED", "CLOSED", "SETTLED", "PAID"].includes(b.status) && b.billNumber !== "ZZIMP-0001" && !String(b.notes || "").startsWith("Imported historical record."));
  if (liveBill) await sb.from("bills").update({ delivery_date: today }).eq("id", liveBill.id);
  const { GET: alertsGet } = await import(`${APP}/app/api/alerts/route`);
  const ares = await alertsGet(new Request("http://localhost/api/alerts?days=3", { headers: { cookie } }));
  const alerts = await ares.json();
  const ids = new Set((alerts.alerts || []).map((a: any) => a.id));
  ok("alerts: response shape kept", ares.status === 200 && Array.isArray(alerts.alerts) && typeof alerts.dueCount === "number" && "today" in alerts && "daysAhead" in alerts, Object.keys(alerts));
  ok("alerts: imported old bill not listed", impBill && !ids.has(impBill.id));
  if (openQ.length >= 2) {
    ok("alerts: ACCEPTED quotation listed", ids.has(openQ[0].id));
    ok("alerts: quotation waiting for OK not listed", !ids.has(openQ[1].id));
  }
  if (liveBill) {
    const sent = (await rows("gate_passes", (q) => q.eq("bill_id", liveBill.id))).length;
    ok(`alerts: live bill ${liveBill.billNumber} listed only if goods still to send`, sent > 0 ? true : ids.has(liveBill.id), { gatePasses: sent, listed: ids.has(liveBill.id) });
  }
  const cres = await alertsGet(new Request("http://localhost/api/alerts?countOnly=1", { headers: { cookie } }));
  const cnt = await cres.json();
  ok("alerts: badge count = overdue + today in the list", cnt.dueCount === (alerts.alerts || []).filter((a: any) => a.daysAway <= 0).length, [cnt.dueCount]);

  console.log(failed === 0 ? "ALL PASSED" : `${failed} FAILED`);
  process.exit(failed === 0 ? 0 : 1);
}

main().catch((e) => {
  console.error("CRASH", e);
  process.exit(1);
});
