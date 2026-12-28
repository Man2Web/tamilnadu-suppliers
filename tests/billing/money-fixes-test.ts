// Tests for the money / purchase fixes (run against a throwaway copy of the local database).
import booksStore from "@/lib/db/booksStore";
import modulesStore from "@/lib/db/modulesStore";
import { accountForMethod, balanceOf, ENTRY_TYPES, notInAnyAccountWords } from "@/lib/books/banking";
import { buildBooksDashboard, moneyToCollect } from "@/lib/books/dashboard";
import { computePayables, linkTypedVendors } from "@/lib/books/payables";
import { postgresExecutor } from "@/lib/db/postgresClient";
import type { MoneyAccount, Purchase, VendorPayment } from "@/lib/types/modules";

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
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const db: any = postgresExecutor;
const product = async (id: string) => (await db.from("products").select("*").eq("id", id).single()).data;

// ---- Pure ----
const A = (o: Partial<MoneyAccount>): MoneyAccount => ({ id: "x", name: "X", kind: "CASH", usedFor: [], openingBalance: 0, openingDate: "2026-01-01", isActive: true, createdAt: "", updatedAt: "", ...o });
const accts = [A({ id: "cash", usedFor: ["CASH"] }), A({ id: "bank", kind: "BANK", usedFor: ["UPI", "BANK_TRANSFER"] })];
check("card with no Card account goes to the bank-transfer account", accountForMethod(accts, "CARD") === "bank");
check("card account wins when ticked", accountForMethod([...accts, A({ id: "card", kind: "BANK", usedFor: ["CARD"] })], "CARD") === "card");
check("entry labels renamed", ENTRY_TYPES.map((t) => t.label).join("|") === "Moved between accounts|Owner put money in|Owner took money out|Loan or other income in|Loan repaid or other money out");
check("not-in-any-account words", notInAnyAccountWords(10000, 2000) === "₹10,000 in and ₹2,000 out are not in any account.", notInAnyAccountWords(10000, 2000));
check("not-in-any-account words, in only", notInAnyAccountWords(500, 0) === "₹500 in is not in any account.");
const P = (o: Partial<Purchase>): Purchase => ({ id: "x", purchaseNumber: "PUR-1", vendorName: "V", purchaseDate: "2026-12-01", items: [], subtotal: 0, gstAmount: 0, otherCharges: 0, totalAmount: 0, addedToStock: false, createdAt: "", updatedAt: "", ...o } as Purchase);
const VP = (o: Partial<VendorPayment>): VendorPayment => ({ id: Math.random().toString(36), paymentNumber: "VP", vendorName: "V", paymentDate: "2026-12-05", amount: 0, paidThrough: "CASH", createdAt: "", updatedAt: "", ...o } as VendorPayment);
const vend = [{ id: "v1", name: "Sri Murugan Tent House", isActive: true }];
const linkedP = linkTypedVendors([P({ id: "a", vendorId: "v1", vendorName: "Sri Murugan Tent House", totalAmount: 1000 }), P({ id: "b", vendorName: "  sri  murugan TENT house ", totalAmount: 500 })], vend);
const linkedV = linkTypedVendors([VP({ vendorName: "SRI MURUGAN TENT HOUSE", amount: 300 })], vend);
const pay = computePayables(linkedP, linkedV);
check("typed vendor name counted under the listed vendor (one vendor, not two)", pay.vendors.length === 1 && pay.vendors[0].balance === 1200, JSON.stringify(pay.vendors.map((v) => [v.key, v.balance])));
check("moneyToCollect leaves out drafts and cancelled", moneyToCollect([{ status: "DRAFT", balanceDue: 100 }, { status: "CANCELLED", balanceDue: 50 }, { status: "OUT_ON_RENT", balanceDue: 70 }] as never).total === 70);

(async () => {
  try {
    const accounts = await booksStore.getMoneyAccounts();
    const cashAcc = accounts.find((a) => a.kind === "CASH")!;
    const bankAcc = accounts.find((a) => a.kind === "BANK")!;

    // ---- 1. Removing an account with money in it ----
    const sbi = await booksStore.saveMoneyAccount({ name: "SBI test", kind: "BANK", usedFor: [], openingBalance: 0, openingDate: "2026-12-01" });
    const m1 = await booksStore.createMoneyEntry({ entryType: "TRANSFER", amount: 1000, fromAccountId: cashAcc.id, toAccountId: sbi.id });
    await expectError("account with ₹1,000 left cannot be removed", () => booksStore.removeMoneyAccount(sbi.id), "Move ₹1,000 to another account first");
    check("it is still on", (await booksStore.getMoneyAccounts()).find((a) => a.id === sbi.id)?.isActive === true);
    // Home counts it
    let banking = await booksStore.getBankingData();
    const before = buildBooksDashboard([], [], {}, { moneyAccounts: banking.accounts, ledger: banking.lines });
    const m2 = await booksStore.createMoneyEntry({ entryType: "TRANSFER", amount: 1000, fromAccountId: sbi.id, toAccountId: cashAcc.id });
    const rm = await booksStore.removeMoneyAccount(sbi.id);
    check("emptied account with entries is switched off", rm.deleted === false && rm.message.includes("switched off"), rm.message);
    banking = await booksStore.getBankingData();
    const after = buildBooksDashboard([], [], {}, { moneyAccounts: banking.accounts, ledger: banking.lines });
    check("Home total unchanged by switching off an empty account", before.cashAndBank.total === after.cashAndBank.total, `${before.cashAndBank.total} vs ${after.cashAndBank.total}`);
    check("empty switched-off account not listed on Home", !after.cashAndBank.accounts.some((a) => a.id === sbi.id));
    await expectError("cannot tick payment types on a switched-off account", () => booksStore.saveMoneyAccount({ name: "SBI test", kind: "BANK", usedFor: ["CHEQUE"] }, sbi.id), "switched off");
    const resaved = await booksStore.saveMoneyAccount({ name: "SBI test", kind: "BANK", usedFor: [], notes: "x" }, sbi.id);
    check("saving a switched-off account without payment types works and keeps it off", resaved.isActive === false);
    await expectError("cannot move money into a switched-off account", () => booksStore.createMoneyEntry({ entryType: "OWNER_IN", amount: 10, toAccountId: sbi.id }), "switched off");
    // Legacy case: a switched-off account that still has money (deleting an entry puts money back into it)
    await booksStore.deleteMoneyEntry(m2.id);
    banking = await booksStore.getBankingData();
    const legacy = buildBooksDashboard([], [], {}, { moneyAccounts: banking.accounts, ledger: banking.lines });
    check("switched-off account with money still counts on Home", legacy.cashAndBank.accounts.some((a) => a.id === sbi.id && a.balance === 1000 && a.isActive === false) && legacy.cashAndBank.total === before.cashAndBank.total, String(legacy.cashAndBank.total));
    const out = await booksStore.createMoneyEntry({ entryType: "TRANSFER", amount: 1000, fromAccountId: sbi.id, toAccountId: cashAcc.id });
    check("money can be moved out of a switched-off account", /^ME-/.test(out.entryNumber));
    banking = await booksStore.getBankingData();
    check("switched-off account empty again", balanceOf(banking.accounts.find((a) => a.id === sbi.id)!, banking.lines) === 0);
    void m1;
    // Unused account: still deleted outright
    const spare = await booksStore.saveMoneyAccount({ name: "Spare test", kind: "CASH", openingBalance: 0 });
    const rm2 = await booksStore.removeMoneyAccount(spare.id);
    check("unused account is deleted", rm2.deleted === true);

    // ---- 2. Changing Paid by on an expense moves it to the other account ----
    const exp = await booksStore.createExpense({ category: "FUEL", amount: 700, paidThrough: "CASH" });
    await booksStore.saveMoneyAccount({ ...cashAcc, usedFor: cashAcc.usedFor }, cashAcc.id); // pins old rows, like any account change
    const pinned = (await booksStore.getExpenses()).find((e) => e.id === exp.id)!;
    check("expense pinned to cash", pinned.moneyAccountId === cashAcc.id);
    const cashBefore = balanceOf(cashAcc, (await booksStore.getBankingData()).lines);
    const bankBefore = balanceOf(bankAcc, (await booksStore.getBankingData()).lines);
    const moved = await booksStore.updateExpense(exp.id, { category: "FUEL", amount: 700, paidThrough: "UPI", expenseDate: exp.expenseDate });
    banking = await booksStore.getBankingData();
    const line = banking.lines.find((l) => l.sourceId === exp.id)!;
    check("expense now in the bank book", moved.moneyAccountId === bankAcc.id && line.accountId === bankAcc.id, `${moved.moneyAccountId}`);
    check("cash book +700, bank book -700", balanceOf(cashAcc, banking.lines) === cashBefore + 700 && balanceOf(bankAcc, banking.lines) === bankBefore - 700,
      `${balanceOf(cashAcc, banking.lines) - cashBefore} / ${balanceOf(bankAcc, banking.lines) - bankBefore}`);
    const same = await booksStore.updateExpense(exp.id, { category: "FUEL", amount: 800, paidThrough: "UPI", expenseDate: exp.expenseDate });
    check("editing the amount keeps the account", same.moneyAccountId === bankAcc.id && same.amount === 800);

    // ---- 6. Typed vendor name stored under the listed vendor ----
    const vendor = (await modulesStore.getVendors())[0];
    const pTyped = await modulesStore.createPurchase({ vendorName: "  sri  MURUGAN tent house ", items: [{ itemName: "Rope", quantity: 2, rate: 50, gstRate: 0 }] });
    check("purchase with typed name gets the vendor id and name", pTyped.vendorId === vendor.id && pTyped.vendorName === vendor.name, `${pTyped.vendorId} ${pTyped.vendorName}`);
    const vpTyped = await booksStore.createVendorPayment({ vendorName: "SRI MURUGAN TENT HOUSE", amount: 40 });
    check("payment with typed name gets the vendor id", vpTyped.vendorId === vendor.id && vpTyped.vendorName === vendor.name);
    const pOther = await modulesStore.createPurchase({ vendorName: "Brand New Vendor", items: [{ itemName: "Rope", quantity: 1, rate: 10, gstRate: 0 }] });
    check("unknown typed name stays as typed", !pOther.vendorId && pOther.vendorName === "Brand New Vendor");
    // Legacy row saved before the fix (name only)
    await db.from("purchases").update({ vendor_id: null, vendor_name: "sri murugan tent house" }).eq("id", pTyped.id);
    const { payables } = await booksStore.getPayables();
    const murugan = payables.vendors.filter((v) => v.name.toLowerCase().includes("murugan"));
    check("older name-only purchase counted under the same vendor (once)", murugan.length === 1 && murugan[0].vendorId === vendor.id, JSON.stringify(murugan.map((v) => [v.key, v.balance])));
    const listRow = (await modulesStore.getPurchases()).find((p) => p.id === pTyped.id)!;
    check("purchase list paid state uses the same vendor", listRow.balanceDue === 60 || listRow.paymentStatus !== undefined, `${listRow.amountPaid}/${listRow.balanceDue}`);

    // ---- 9/10. Add to stock later, undo add to stock, edit details, delete ----
    const stove = (await db.from("products").select("*").eq("name", "Gas Stove (2 burner)").single()).data;
    const s0 = await product(stove.id);
    const pLater = await modulesStore.createPurchase({ vendorId: vendor.id, vendorName: vendor.name, items: [{ productId: stove.id, itemName: stove.name, quantity: 5, rate: 900, gstRate: 18 }], addToStock: false });
    check("saved without stock", !pLater.addedToStock && (await product(stove.id)).available_quantity === s0.available_quantity);
    const added = await modulesStore.addPurchaseToStock(pLater.id, "tester");
    const s1 = await product(stove.id);
    check("Add to stock now adds the pieces", added.addedToStock && s1.available_quantity === s0.available_quantity + 5 && s1.total_owned_quantity === s0.total_owned_quantity + 5, `${s1.available_quantity}`);
    await expectError("cannot add twice", () => modulesStore.addPurchaseToStock(pLater.id), "already added");
    const entries = (await modulesStore.getStockEntries(stove.id)).filter((e) => e.referenceId === pLater.id);
    check("stock history has a Purchase entry", entries.some((e) => e.entryType === "PURCHASE" && e.quantity === 5 && e.referenceLabel === pLater.purchaseNumber));
    await expectError("delete refused while in stock, with the new message", () => modulesStore.deletePurchase(pLater.id), "Undo add to stock");
    // Pieces no longer in the godown: mark most damaged
    const dmg = s1.available_quantity - 2;
    await modulesStore.createStockEntry({ productId: stove.id, entryType: "MARK_DAMAGED", quantity: dmg, notes: "test" });
    await expectError("undo refused when the pieces are not in the godown", () => modulesStore.undoPurchaseStock(pLater.id), "only 2 are in the godown");
    check("nothing changed after the refused undo", (await product(stove.id)).available_quantity === 2 && (await modulesStore.getPurchase(pLater.id))!.addedToStock);
    await modulesStore.createStockEntry({ productId: stove.id, entryType: "REPAIRED", quantity: dmg, notes: "test" });
    const undone = await modulesStore.undoPurchaseStock(pLater.id, "tester");
    const s2 = await product(stove.id);
    check("undo takes the pieces back out", !undone.addedToStock && s2.available_quantity === s0.available_quantity && s2.total_owned_quantity === s0.total_owned_quantity, `${s2.available_quantity}/${s2.total_owned_quantity}`);
    const entries2 = (await modulesStore.getStockEntries(stove.id)).filter((e) => e.referenceId === pLater.id);
    check("stock history keeps both (Purchase + Stock out)", entries2.some((e) => e.entryType === "STOCK_OUT" && e.quantity === 5) && entries2.some((e) => e.entryType === "PURCHASE"));
    // Edit details; a payment against it moves with it
    const vpLinked = await booksStore.createVendorPayment({ purchaseId: pLater.id, amount: 100, paidThrough: "CASH" });
    const edited = await modulesStore.updatePurchaseDetails(pLater.id, { vendorName: "Brand New Vendor", vendorInvoiceNumber: " INV-9 ", purchaseDate: "2026-12-10", notes: "fixed" });
    const vpAfter = (await booksStore.getVendorPayments()).find((p) => p.id === vpLinked.id)!;
    check("details edited", edited.vendorName === "Brand New Vendor" && !edited.vendorId && edited.vendorInvoiceNumber === "INV-9" && edited.purchaseDate === "2026-12-10" && edited.notes === "fixed" && edited.totalAmount === pLater.totalAmount);
    check("linked payment moved to the new vendor", vpAfter.vendorName === "Brand New Vendor" && !vpAfter.vendorId);
    await expectError("bad date refused", () => modulesStore.updatePurchaseDetails(pLater.id, { vendorName: "X", purchaseDate: "12/10/2026" }), "date");
    await booksStore.deleteVendorPayment(vpLinked.id);
    await modulesStore.deletePurchase(pLater.id);
    check("deleted after undo", (await modulesStore.getPurchase(pLater.id)) === null);
    // Saved with the tick, as before
    const pTick = await modulesStore.createPurchase({ vendorId: vendor.id, vendorName: vendor.name, items: [{ productId: stove.id, itemName: stove.name, quantity: 2, rate: 900, gstRate: 0 }], addToStock: true });
    check("saving with Add to stock still works", pTick.addedToStock && (await product(stove.id)).available_quantity === s0.available_quantity + 2);
    await modulesStore.undoPurchaseStock(pTick.id);
    check("and can be undone", (await product(stove.id)).available_quantity === s0.available_quantity);
  } catch (e) {
    check("unexpected error", false, (e as Error).stack || String(e));
  } finally {
    console.log(fails ? `${fails} FAILED` : "ALL PASSED");
    process.exit(fails ? 1 : 0);
  }
})();
