import store from "@/lib/db/store";
import { buildBooksDashboard, financialYearOf } from "@/lib/books/dashboard";
import type { Bill, Payment } from "@/lib/types";

let fails = 0;
const check = (name: string, ok: boolean, extra = "") => { if (!ok) fails++; console.log(`${ok ? "PASS" : "FAIL"} ${name} ${extra}`); };

// Synthetic data with known answers
const bill = (o: Partial<Bill>): Bill => ({ id: Math.random().toString(36), status: "OUT_ON_RENT", grandTotal: 0, balanceDue: 0, securityDepositHeld: 0, customerName: "A", customerId: "c1", billDate: "2026-12-01", ...o } as Bill);
const pay = (o: Partial<Payment>): Payment => ({ id: Math.random().toString(36), isReversed: false, paymentType: "RENTAL_PAYMENT", paymentMethod: "CASH", amount: 0, paymentDate: "2026-12-05", customerName: "A", ...o } as Payment);
const bills = [
  bill({ grandTotal: 1000, balanceDue: 400, billDate: "2026-12-10", customerId: "c1", customerName: "Ravi" }), // 8 days old
  bill({ grandTotal: 2000, balanceDue: 2000, billDate: "2026-11-10", customerId: "c2", customerName: "Kumar", securityDepositHeld: 500 }), // 38 days
  bill({ grandTotal: 3000, balanceDue: 0, billDate: "2026-04-02", status: "CLOSED" }),
  bill({ grandTotal: 9999, balanceDue: 9999, billDate: "2026-12-11", status: "CANCELLED" }),
  bill({ grandTotal: 700, balanceDue: 700, billDate: "2026-03-31", customerId: "c1", customerName: "Ravi" }), // last FY, 262 days
];
const pays = [
  pay({ amount: 600, paymentDate: "2026-12-12" }),
  pay({ amount: 500, paymentDate: "2026-12-12", paymentType: "SECURITY_DEPOSIT" }),
  pay({ amount: 300, paymentDate: "2026-11-02", paymentType: "DEPOSIT_REFUND" }),
  pay({ amount: 999, paymentDate: "2026-12-01", isReversed: true }),
  pay({ amount: 250, paymentDate: "2026-11-20", paymentType: "ADVANCE" }),
];
const d = buildBooksDashboard(bills, pays, { today: "2026-12-18" });
check("FY label", d.financialYear.label === "FY 2026–27", d.financialYear.label);
check("months Apr..Dec", d.months.length === 9 && d.months[0].key === "2026-04" && d.months[8].key === "2026-12");
check("billed in year excludes cancelled and last FY", d.yearTotals.billed === 6000, String(d.yearTotals.billed));
check("received excludes deposits, refunds and reversed", d.yearTotals.received === 850, String(d.yearTotals.received));
check("refunded", d.yearTotals.refunded === 300);
check("this month billed", d.thisMonth.billed === 1000 && d.thisMonth.previousBilled === 2000);
check("this month received", d.thisMonth.received === 600 && d.thisMonth.previousReceived === 250);
check("receivables total", d.receivables.total === 3100 && d.receivables.billCount === 3, String(d.receivables.total));
check("aging buckets", d.receivables.buckets.map((b) => b.amount).join(",") === "400,0,2000,700", d.receivables.buckets.map((b) => b.amount).join(","));
check("top customer", d.topCustomers[0].name === "Kumar" && d.topCustomers[1].amount === 1100 && d.topCustomers[1].bills === 2);
check("deposits held", d.depositsHeld.total === 500 && d.depositsHeld.billCount === 1);
check("recent payments skip reversed", d.recentPayments.length === 4);
const prev = buildBooksDashboard(bills, pays, { today: "2026-12-18", financialYear: "previous" });
check("previous FY has 12 months", prev.months.length === 12 && prev.months[11].key === "2026-03" && prev.yearTotals.billed === 700);
check("Jan date FY", financialYearOf("2027-01-15").label === "FY 2026–27" && financialYearOf("2026-03-31").label === "FY 2025–26");

// Real local data: totals must match the Pending page's way of adding up
(async () => {
  const [rb, rp] = await Promise.all([store.getBills(), store.getPayments()]);
  const real = buildBooksDashboard(rb, rp);
  const pendingPage = rb.filter((b) => b.status !== "CANCELLED" && b.status !== "DRAFT" && Number(b.balanceDue || 0) > 0.005).reduce((s, b) => s + Number(b.balanceDue || 0), 0);
  check("local: receivables match Pending bills page", Math.abs(real.receivables.total - pendingPage) < 0.01, `${real.receivables.total} vs ${pendingPage}`);
  console.log(`local: ${rb.length} bills, ${rp.length} payments; FY ${real.financialYear.label}; billed ${real.yearTotals.billed}; received ${real.yearTotals.received}; to collect ${real.receivables.total}; deposits ${real.depositsHeld.total}`);
  console.log(fails ? `${fails} FAILED` : "ALL PASSED");
  process.exit(fails ? 1 : 0);
})();
