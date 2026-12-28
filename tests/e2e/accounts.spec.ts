import { expect, test, type Page } from "@playwright/test";
import * as XLSX from "xlsx";
import { readFileSync } from "node:fs";
import { api, day, ids, loaded, makeBill, pressTwice, rows, state, unique } from "./helpers";

// A day at the accounts desk, signed in as the accounts person (Admin), not as the owner.
// The figures typed here are followed through every book: they must agree everywhere, to the paisa.
test.use({ storageState: state("accounts") });

const amount = (t: string) => Number(t.replace(/[^0-9.\-−]/g, "").replace("−", "-"));
/** The figure under a heading like "Money in". */
const figure = async (page: Page, label: string) => {
  const dt = page.locator("main dt, main p").filter({ hasText: new RegExp(`^${label}$`) }).first();
  return amount(await dt.locator("xpath=following-sibling::*[1]").innerText());
};
/** Presses Download Excel and reads the file back. */
async function excel(page: Page, sheet = 0) {
  const [file] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: "Download Excel" }).last().click()]);
  expect(file.suggestedFilename()).toMatch(/^[A-Za-z0-9-]+\.xlsx$/);
  const wb = XLSX.read(readFileSync(await file.path()), { type: "buffer" });
  return XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[sheet]], { header: 1, raw: true, blankrows: true }) as (string | number)[][];
}

test("one day's money agrees in every book", async ({ page }) => {
  test.setTimeout(150_000);
  const tag = unique("Acc");
  const books = async () => {
    const b = await api(page, "/api/banking");
    const cash = b.accounts.find((a: any) => a.account.kind === "CASH");
    const bs = await api(page, "/api/reports/balance-sheet?date=" + day());
    const pl = await api(page, "/api/reports/profit-loss?fy=current");
    const gst = await api(page, "/api/reports/gst?month=" + day().slice(0, 7));
    const owed = (await api(page, "/api/vendor-payments")).payables.totalOwed;
    return { cashId: cash.account.id, cash: cash.balance, spent: pl.spending.total, profit: pl.profit, owner: bs.ownerMoney, toCollect: bs.have.toCollect.total, tds: bs.have.tdsToClaim.total, credit: gst.summary.inputCredit, owed };
  };
  // Its own bill of 1,000 before GST, so that this can run many times and next to other tests
  const billId = await makeBill(page, tag);
  const before = await books();
  const bill = await api(page, `/api/bills/${billId}`);
  const due = Number(bill.balanceDue);

  await test.step("customer pays part in cash", async () => {
    await page.goto(`/bills/${billId}#payments`);
    await loaded(page);
    const box = page.locator("#payments, main").last();
    const amt = page.getByLabel(/^Amount/).first();
    if (!(await amt.isVisible().catch(() => false))) await page.getByRole("button", { name: /take payment/i }).first().click();
    await amt.fill("500");
    await pressTwice(page.getByRole("button", { name: /^save payment/i }).first());
    await expect(async () => expect(Number((await api(page, `/api/bills/${billId}`)).balanceDue)).toBeCloseTo(due - 500, 2)).toPass({ timeout: 8000 });
    void box;
  });

  await test.step("diesel paid in cash, with the GST in it", async () => {
    await page.goto("/expenses?new=1");
    await loaded(page);
    const d = page.getByRole("dialog");
    await d.getByLabel("Spent on").selectOption({ index: 1 });
    await d.getByLabel("Amount (₹)", { exact: true }).fill("236");
    await d.getByLabel(/paid to/i).first().fill(tag);
    await pressTwice(d.getByRole("button", { name: "Save expense" }));
    await expect(page.getByText(tag).first()).toBeVisible();
  });

  await test.step("vendor bill of 1,180 with GST; 180 paid in cash now", async () => {
    const res = await page.request.post("/api/purchases", { data: { vendorName: tag, vendorGstin: "33AABCU9603R1ZX", items: [{ itemName: "Rope", quantity: 10, rate: 100, gstRate: 18 }], addToStock: false, paidNow: { amount: 180, paidThrough: "CASH" } } });
    expect(res.status(), await res.text()).toBeLessThan(300);
  });

  await test.step("every book moved by exactly these amounts", async () => {
    const after = await books();
    expect.soft(after.cash - before.cash, "cash book: +500 −236 −180").toBeCloseTo(84, 2);
    expect.soft(before.toCollect - after.toCollect, "money to collect").toBeCloseTo(500, 2);
    expect.soft(after.owed - before.owed, "owed to vendors").toBeCloseTo(1000, 2);
    expect.soft(after.credit - before.credit, "GST to claim back").toBeCloseTo(180, 2);
    expect.soft(after.spent - before.spent, "money spent: 236 + 1000, GST left out").toBeCloseTo(1236, 2);
    expect.soft(before.profit - after.profit, "profit").toBeCloseTo(1236, 2);
    // Nothing leaks: what the owner has goes down by exactly what was spent
    expect.soft(before.owner - after.owner, "balance sheet").toBeCloseTo(1236, 2);
  });

  await test.step("Payments received shows the 500 and the total agrees with the cash book", async () => {
    await page.goto("/finance/received");
    await loaded(page);
    await expect(page.locator("table").getByText("₹500.00").first()).toBeVisible();
    const cashTotal = await figure(page, "Cash");
    const back = (await page.getByText("Given back to customers").count()) ? await figure(page, "Given back to customers") : 0;
    await page.goto(`/banking/${before.cashId}?period=today`);
    await loaded(page);
    const book = await api(page, `/api/banking/accounts/${before.cashId}?from=${day()}&to=${day()}`);
    const fromCustomers = book.statement.lines.filter((l: any) => /^\/bills\//.test(l.href || "")).reduce((s: number, l: any) => s + l.moneyIn - l.moneyOut, 0);
    expect(cashTotal + back).toBeCloseTo(fromCustomers, 2);
    expect(await figure(page, "Closing balance")).toBeCloseTo(book.statement.closing, 2);
  });
});

test("every accounts list downloads to Excel with real dates and the same totals", async ({ page }, info) => {
  test.setTimeout(150_000);
  const i = ids();
  const last = (t: (string | number)[][]) => t[t.length - 1];
  const headRow = (t: (string | number)[][]) => t.findIndex((r) => r.length > 1);
  const check = (t: (string | number)[][], column: string) => {
    const h = headRow(t), c = t[h].indexOf(column), d = t[h].findIndex((x) => /^(Date|Bill date)$/.test(String(x)));
    expect(c, `column ${column}`).toBeGreaterThan(-1);
    const body = t.slice(h + 1, -1);
    expect(body.length, "has lines").toBeGreaterThan(0);
    if (d > -1) for (const r of body) expect(r[d], "a real Excel date").toBeGreaterThan(40000);
    const sum = body.reduce((s, r) => s + (Number(r[c]) || 0), 0);
    expect(sum).toBeCloseTo(Number(last(t)[c]), 2);
    return sum;
  };

  await page.goto("/finance/received");
  await loaded(page);
  await page.getByLabel("Dates").selectOption("year");
  const got = check(await excel(page), "Amount received");
  const back = (await page.getByText("Given back to customers").count()) ? await figure(page, "Given back to customers") : 0;
  expect(got).toBeCloseTo((await figure(page, "Money received")) + back, 2);

  for (const [url, column] of [["/expenses", "Amount"], ["/purchases", "Total"], ["/purchases/payments", "Amount"], ["/bills/pending", "To collect"], ["/reports/bills", "Bill total"]] as const) {
    await page.goto(url);
    await loaded(page);
    check(await excel(page), column);
  }
  for (const url of [`/banking/${i.account}`, `/customers/${i.customer}/statement`, "/reports/profit-loss", "/reports/balance-sheet"]) {
    await page.goto(url);
    await loaded(page);
    const t = await excel(page);
    expect(t.length, url).toBeGreaterThan(4);
    if (!/profit/.test(url)) continue;
    // Other tests save bills at the same time: compare only when the profit did not change while the file was made
    await expect(async () => {
      const profit = async () => (await api(page, "/api/reports/profit-loss?fy=current")).profit;
      const start = await profit();
      await page.goto(url);
      await loaded(page);
      const file = await excel(page);
      expect(await profit(), "nothing saved in between").toBe(start);
      expect(Number(last(file.slice(0, -1))[1])).toBeCloseTo(start, 2);
    }).toPass({ timeout: 60_000 });
  }
  // The GST file for the CA
  await page.goto("/reports/gst");
  await loaded(page);
  const [file] = await Promise.all([page.waitForEvent("download"), page.getByRole("link", { name: /download for ca/i }).click()]);
  expect(file.suggestedFilename()).toMatch(/^GST-report-/);
  void rows; void info;
});

test("the lists open for the dates that are chosen", async ({ page }) => {
  await page.goto("/finance/received");
  await loaded(page);
  await page.getByLabel("Dates").selectOption("custom");
  await page.getByLabel("From").fill(day(-3650));
  await page.getByLabel("To", { exact: true }).fill(day(-3600));
  await expect(page.getByText("No payments in these dates")).toBeVisible();
  await expect(page.getByRole("button", { name: "Download Excel" })).toBeDisabled();
  await page.goto("/reports/bills");
  await loaded(page);
  await page.getByLabel("Dates").selectOption("month");
  await expect(page.getByRole("heading", { name: /^Bills · / })).toBeVisible();
});
