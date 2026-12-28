import booksStore from "@/lib/db/booksStore";
import { accountForMethod, buildLedger, statementFor, summarizeAccounts, unassigned, balanceOf } from "@/lib/books/banking";
import type { MoneyAccount } from "@/lib/types/modules";
import type { Payment } from "@/lib/types";

let fails = 0;
const check = (name: string, ok: boolean, extra = "") => { if (!ok) fails++; console.log(`${ok ? "PASS" : "FAIL"} ${name} ${extra}`); };
const expectError = async (name: string, fn: () => Promise<unknown>, part: string) => {
  try { await fn(); check(name, false, "no error"); } catch (e) { const m = (e as Error).message; check(name, m.includes(part), m); }
};

// ---- Pure ----
const A = (o: Partial<MoneyAccount>): MoneyAccount => ({ id: "x", name: "X", kind: "CASH", usedFor: [], openingBalance: 0, openingDate: "2026-01-01", isActive: true, createdAt: "", updatedAt: "", ...o });
const cash = A({ id: "cash", name: "Cash in hand", usedFor: ["CASH"], openingBalance: 1000, openingDate: "2026-12-01" });
const bank = A({ id: "bank", name: "Bank", kind: "BANK", usedFor: ["UPI", "BANK_TRANSFER"], openingBalance: 5000, openingDate: "2026-12-01" });
const accts = [cash, bank];
check("online falls back to bank transfer account", accountForMethod(accts, "ONLINE") === "bank");
check("cheque with no account is unassigned", accountForMethod(accts, "CHEQUE") === null);
const pay = (o: Partial<Payment>) => ({ id: Math.random().toString(36), paymentNumber: "R1", paymentType: "RENTAL_PAYMENT", paymentMethod: "CASH", amount: 0, paymentDate: "2026-12-05", isReversed: false, customerName: "Ravi", billId: "b1", ...o } as Payment);
const lines = buildLedger({
  accounts: accts,
  billNumbers: { b1: "TS/26-27/0001" },
  payments: [pay({ amount: 2000 }), pay({ amount: 300, paymentType: "DEPOSIT_REFUND" }), pay({ amount: 999, isReversed: true }), pay({ amount: 700, paymentMethod: "UPI" }), pay({ amount: 50, paymentMethod: "CHEQUE" }), pay({ amount: 400, paymentDate: "2026-11-20" })],
  expenses: [{ id: "e1", expenseNumber: "EXP-0001", expenseDate: "2026-12-06", category: "FUEL", amount: 500, gstAmount: 0, paidThrough: "CASH", paidTo: "Bunk", createdAt: "", updatedAt: "" }],
  vendorPayments: [{ id: "v1", paymentNumber: "VP-0001", vendorName: "Murugan", paymentDate: "2026-12-07", amount: 1200, paidThrough: "BANK_TRANSFER", createdAt: "", updatedAt: "" }],
  entries: [{ id: "m1", entryNumber: "ME-0001", entryType: "TRANSFER", entryDate: "2026-12-08", amount: 1000, fromAccountId: "cash", toAccountId: "bank", createdAt: "", updatedAt: "" },
            { id: "m2", entryNumber: "ME-0002", entryType: "OWNER_OUT", entryDate: "2026-12-09", amount: 100, fromAccountId: "cash", createdAt: "", updatedAt: "" }],
});
check("deposit returned is money out with the bill number", lines.some((l) => l.moneyOut === 300 && l.details.includes("Deposit returned to Ravi (TS/26-27/0001)")));
check("reversed payment left out", !lines.some((l) => l.moneyIn === 999));
// Cash: 1000 opening + 2000 - 300 - 500 (fuel) - 1000 (moved) - 100 (owner) = 1100; Nov 20 payment is before opening date
check("cash balance", balanceOf(cash, lines) === 1100, String(balanceOf(cash, lines)));
// Bank: 5000 + 700 - 1200 + 1000 = 5500
check("bank balance", balanceOf(bank, lines) === 5500, String(balanceOf(bank, lines)));
const un = unassigned(lines);
check("unassigned cheque reported", un.count === 1 && un.moneyIn === 50 && un.methods.join() === "CHEQUE");
const st = statementFor(cash, lines, "2026-12-06", "2026-12-08");
check("statement opening = balance before the period", st.opening === 2700, String(st.opening));
check("statement running balance and closing", st.lines.map((l) => l.balance).join(",") === "2200,1200" && st.closing === 1200 && st.moneyOut === 1500, st.lines.map((l) => l.balance).join(","));
const sum = summarizeAccounts(accts, lines, "2026-12-18");
check("summary this month", sum[0].monthIn === 2000 && sum[0].monthOut === 1900 && sum[1].monthIn === 1700, JSON.stringify(sum.map((s) => [s.monthIn, s.monthOut])));

// ---- Database ----
(async () => {
  const original = await booksStore.getMoneyAccounts();
  const made: { entries: string[]; accounts: string[] } = { entries: [], accounts: [] };
  try {
    check("two starting accounts seeded", original.length === 2 && original[0].usedFor.includes("CASH"), original.map((a) => a.name).join(", "));
    const cashAcc = original.find((a) => a.kind === "CASH")!;
    const bankAcc = original.find((a) => a.kind === "BANK")!;
    const data = await booksStore.getBankingData();
    const { payments } = await booksStore.getCustomerPayments();
    const cashIn = payments.filter((p) => !p.isReversed && p.paymentMethod === "CASH" && p.paymentType !== "DEPOSIT_REFUND").reduce((s, p) => s + p.amount, 0);
    const cashOut = payments.filter((p) => !p.isReversed && p.paymentMethod === "CASH" && p.paymentType === "DEPOSIT_REFUND").reduce((s, p) => s + p.amount, 0);
    check("local cash balance = cash payments in - out", balanceOf(cashAcc, data.lines) === cashIn - cashOut, `${balanceOf(cashAcc, data.lines)} vs ${cashIn - cashOut}`);
    check("payments carry customer names", payments.every((p) => p.customerName && p.customerName !== "Customer"));

    await expectError("account needs a name", () => booksStore.saveMoneyAccount({ kind: "BANK" }), "name");
    await expectError("last 4 digits only", () => booksStore.saveMoneyAccount({ name: "SBI", kind: "BANK", accountLast4: "123456" }), "last 4");
    await expectError("same name refused", () => booksStore.saveMoneyAccount({ name: "cash in hand", kind: "CASH" }), "already");
    const sbi = await booksStore.saveMoneyAccount({ name: "SBI current", kind: "BANK", accountLast4: "4321", usedFor: ["CHEQUE"], openingBalance: 2500, openingDate: "2026-12-01" });
    made.accounts.push(sbi.id);
    const after = await booksStore.getMoneyAccounts();
    check("ticking Cheque moves it off the other bank account", !after.find((a) => a.id === bankAcc.id)!.usedFor.includes("CHEQUE") && after.find((a) => a.id === sbi.id)!.usedFor.join() === "CHEQUE");

    await expectError("transfer needs two different accounts", () => booksStore.createMoneyEntry({ entryType: "TRANSFER", amount: 10, fromAccountId: sbi.id, toAccountId: sbi.id }), "different");
    await expectError("entry needs an amount", () => booksStore.createMoneyEntry({ entryType: "OWNER_IN", toAccountId: sbi.id }), "amount");
    await expectError("money out needs an account", () => booksStore.createMoneyEntry({ entryType: "OTHER_OUT", amount: 5 }), "goes out of");
    const t = await booksStore.createMoneyEntry({ entryType: "TRANSFER", amount: 1000, fromAccountId: cashAcc.id, toAccountId: sbi.id, notes: "Cash deposited" });
    made.entries.push(t.id);
    const o = await booksStore.createMoneyEntry({ entryType: "OWNER_IN", amount: 500, toAccountId: sbi.id });
    made.entries.push(o.id);
    check("entries numbered", /^ME-\d{4}$/.test(t.entryNumber) && t.entryNumber !== o.entryNumber, t.entryNumber + " " + o.entryNumber);
    const d2 = await booksStore.getBankingData();
    const sbiNow = d2.accounts.find((a) => a.id === sbi.id)!;
    check("SBI balance = 2500 + 1000 moved + 500 owner", balanceOf(sbiNow, d2.lines) === 4000, String(balanceOf(sbiNow, d2.lines)));
    check("cash balance down by the 1000 moved", balanceOf(d2.accounts.find((a) => a.id === cashAcc.id)!, d2.lines) === cashIn - cashOut - 1000);
    const rm = await booksStore.removeMoneyAccount(sbi.id);
    check("account with entries is switched off, not deleted", rm.deleted === false && (await booksStore.getMoneyAccounts()).find((a) => a.id === sbi.id)?.isActive === false, rm.message);
  } finally {
    for (const id of made.entries) await booksStore.deleteMoneyEntry(id).catch((e) => console.log("cleanup", e.message));
    for (const id of made.accounts) await booksStore.removeMoneyAccount(id).catch((e) => console.log("cleanup", e.message));
    for (const a of original) await booksStore.saveMoneyAccount({ ...a, usedFor: a.usedFor }, a.id).catch((e) => console.log("restore", e.message));
    const restored = await booksStore.getMoneyAccounts();
    check("accounts restored", restored.length === original.length && restored.every((a) => JSON.stringify(a.usedFor) === JSON.stringify(original.find((o) => o.id === a.id)?.usedFor)) && (await booksStore.getMoneyEntries()).length === 0);
    console.log(fails ? `${fails} FAILED` : "ALL PASSED");
    process.exit(fails ? 1 : 0);
  }
})();
