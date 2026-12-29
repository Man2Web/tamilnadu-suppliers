import { expect, test } from "@playwright/test";
import { api, ids, loaded, pick, rows, state, typeInto, unique } from "./helpers";

// Function halls have poor signal. Nothing typed may be lost, nobody may be thrown out, nothing may be saved twice.

const typeBill = async (page: any, name: string) => {
  await page.goto("/bills/create");
  await loaded(page);
  await page.getByPlaceholder("Start typing the name").fill(name);
  await pick(page, page.getByRole("combobox", { name: "Item" }).first(), "Red Carpet");
  await typeInto(page.getByLabel("Quantity").first(), "7");
  await typeInto(page.getByLabel("Rate").first(), "50");
};
const billsOf = async (page: any, name: string) => rows(await api(page, "/api/bills")).filter((b: any) => b.customerName === name);

test("the internet stops while an expense is typed: still signed in, still typed, saves after", async ({ browser, baseURL }, info) => {
  const context = await browser.newContext({ ...info.project.use, baseURL, storageState: state("accounts") });
  const page = await context.newPage();
  await page.goto("/expenses?new=1");
  await loaded(page);
  const who = unique("Weak");
  const box = page.getByRole("dialog");
  await box.getByLabel("Spent on").selectOption({ index: 2 });
  await box.getByLabel("Amount (₹)", { exact: true }).fill("120");
  await box.getByLabel(/paid to/i).first().fill(who);
  await context.setOffline(true);
  await expect(page.getByText("No internet. What you typed is still here.")).toBeVisible({ timeout: 25_000 });
  await box.getByRole("button", { name: "Save expense" }).click();
  await expect(box.getByText(/No internet\. Nothing is lost/)).toBeVisible();
  await expect(box.getByLabel(/paid to/i).first()).toHaveValue(who);
  await context.setOffline(false);
  await expect(page.getByText("No internet. What you typed is still here.")).toBeHidden({ timeout: 20_000 });
  await box.getByRole("button", { name: "Save expense" }).click();
  await expect(box).toBeHidden();
  expect(rows(await api(page, "/api/expenses")).filter((e: any) => e.paidTo === who)).toHaveLength(1);
  await context.close();
});

test("the server has a problem for a moment: nobody is signed out", async ({ page }) => {
  await page.goto("/customers");
  await loaded(page);
  await page.route("**/api/auth/me", (r) => r.fulfill({ status: 502, contentType: "text/html", body: "<html>Bad gateway</html>" }));
  await page.waitForTimeout(16_000);
  await expect(page).toHaveURL(/\/customers/);
  await expect(page.getByRole("heading", { name: /customers/i }).first()).toBeVisible();
  await expect(page.getByText("You cannot see customers")).toHaveCount(0);
});

test("a half-typed bill comes back after a refresh, once", async ({ page }) => {
  const name = unique("Half");
  await typeBill(page, name);
  await page.getByLabel(/transport/i).first().fill("250");
  await page.waitForTimeout(600);
  await page.reload();
  await loaded(page);
  const card = page.getByRole("region", { name: "Unfinished bill" });
  await expect(card).toContainText(name);
  await expect(card).toContainText("1 item");
  await card.getByRole("button", { name: "Continue" }).click();
  await expect(page.getByPlaceholder("Start typing the name")).toHaveValue(name);
  await expect(page.getByLabel("Quantity").first()).toHaveValue("7");
  await expect(page.getByLabel(/transport/i).first()).toHaveValue("250.00");
  await page.getByRole("button", { name: "Save bill" }).click();
  await page.waitForURL(/\/bills\/[0-9a-f-]{36}/);
  const [bill] = await billsOf(page, name);
  expect([Number(bill.transportCharges), bill.documentLines[0].quantity]).toEqual([250, 7]);
  await page.goto("/bills/create");
  await loaded(page);
  await expect(card).toHaveCount(0);
});

test("the answer to Save is lost: pressing again does not make a second bill", async ({ page }) => {
  const name = unique("Lost");
  await typeBill(page, name);
  let lost = 0;
  await page.route("**/api/bills", async (r) => {
    if (r.request().method() !== "POST" || lost++) return r.continue();
    await r.fetch(); // it reaches the server and is saved
    await r.abort("connectionreset"); // and the answer never arrives
  });
  await page.getByRole("button", { name: "Save bill" }).click();
  await expect(page.getByText(/No internet\. Nothing is lost/).first()).toBeVisible();
  await page.getByRole("button", { name: "Save bill" }).click();
  await page.waitForURL(/\/bills\/[0-9a-f-]{36}/);
  expect(await billsOf(page, name)).toHaveLength(1);
});

test("the items are still on their way: the box says so, and offers no new item", async ({ page }) => {
  let go = () => {};
  const wait = new Promise<void>((done) => (go = done));
  await page.route("**/api/products", async (r) => {
    await wait;
    await r.continue();
  });
  await page.goto("/bills/create");
  await page.getByRole("combobox", { name: "Item" }).first().click();
  const find = page.getByRole("searchbox").last();
  await find.fill("Red Carpet");
  await expect(page.getByRole("listbox")).toContainText("Loading the list");
  await expect(page.getByText(/Add new item/)).toHaveCount(0);
  await find.press("Enter"); // not lost: the item is taken as soon as the list is here
  go();
  await expect(page.getByRole("combobox", { name: "Item" }).first()).toContainText("Red Carpet");
});

test("an item without a quantity or a rate is never saved by mistake", async ({ page }) => {
  const name = unique("Free");
  const asked: string[] = [];
  let answer = false;
  page.on("dialog", (d) => {
    asked.push(d.message());
    return answer ? d.accept() : d.dismiss();
  });
  await typeBill(page, name);
  const save = page.getByRole("button", { name: "Save bill" });
  await typeInto(page.getByLabel("Quantity").first(), "0");
  await save.click();
  await expect(page.getByText(/Type how many of Red Carpet/)).toBeVisible();
  await typeInto(page.getByLabel("Quantity").first(), "3");
  await typeInto(page.getByLabel("Rate").first(), "0");
  await save.click();
  await expect(page.getByText(/Type the rate for Red Carpet/)).toBeVisible();
  expect(asked[0]).toContain("Save it as free");
  expect(await billsOf(page, name)).toHaveLength(0);
  // Yes, this one is free
  answer = true;
  await save.click();
  await page.waitForURL(/\/bills\/[0-9a-f-]{36}/);
  expect(Number((await billsOf(page, name))[0].grandTotal)).toBe(0);
});

test("typing in an amount box replaces the old number, by tap and by Tab key", async ({ page }) => {
  await page.goto("/bills/create");
  await loaded(page);
  const [loading, discount] = [page.getByLabel(/loading/i).first(), page.getByLabel(/discount/i).first()];
  await typeInto(loading, "992");
  await typeInto(discount, "40");
  await expect(loading).toHaveValue("992.00");
  await typeInto(loading, "500");
  await discount.focus();
  await page.keyboard.type("65");
  await expect(loading).toHaveValue("500.00");
  await loading.focus();
  await expect(discount).toHaveValue("65.00");
});

test("signed out: the sign-in page says so in plain words", async ({ page, context }) => {
  await page.goto("/customers");
  await loaded(page);
  await context.clearCookies();
  await expect(page.getByText("You are signed out. Please sign in again.")).toBeVisible({ timeout: 20_000 });
});

test("slow answers in the wrong order: the newest search and the last chosen customer win", async ({ page }) => {
  await page.goto("/customers");
  await loaded(page);
  await page.route("**/api/customers?q=*", async (r) => {
    const q = new URL(r.request().url()).searchParams.get("q") || "";
    const answer = await r.fetch();
    if (q === "Ku") await new Promise((done) => setTimeout(done, 1500));
    await r.fulfill({ response: answer });
  });
  const search = page.getByPlaceholder("Search by name, phone, email or GST no.");
  await search.fill("Ku");
  await search.fill("Meena");
  await page.waitForTimeout(2200);
  await expect(page.locator("main")).toContainText("Meena Caterers");
  await expect(page.locator("main")).not.toContainText("Kumar Wedding");
});

test("a rate typed by hand stays when the customer is chosen afterwards", async ({ page }) => {
  for (const url of ["/bills/create", "/quotations/create"]) {
    await page.goto(url);
    await loaded(page);
    const old = page.getByRole("button", { name: "Throw it away" });
    if (await old.isVisible().catch(() => false)) await old.click();
    await pick(page, page.getByRole("combobox", { name: "Item" }).first(), "Red Carpet");
    await typeInto(page.getByLabel("Rate").first(), "123");
    const name = page.getByPlaceholder("Start typing the name");
    await name.fill("Anbu");
    // Left the box and came straight back: the list of saved customers stays
    await page.evaluate(() => {
      const box = document.activeElement as HTMLElement;
      box.blur();
      box.focus();
    });
    await page.waitForTimeout(250);
    await page.getByRole("option", { name: /Anbu/ }).or(page.getByRole("button", { name: /Anbu/ })).first().click();
    await page.waitForTimeout(800);
    await expect(page.getByLabel("Rate").first()).toHaveValue("123.00");
  }
});

test("a half-typed quotation comes back after a refresh, once", async ({ page }) => {
  const name = unique("HalfQuote");
  await page.goto("/quotations/create");
  await loaded(page);
  const old = page.getByRole("button", { name: "Throw it away" });
  if (await old.isVisible().catch(() => false)) await old.click();
  await page.getByPlaceholder("Start typing the name").fill(name);
  await pick(page, page.getByRole("combobox", { name: "Item" }).first(), "Red Carpet");
  await typeInto(page.getByLabel("Quantity").first(), "6");
  await typeInto(page.getByLabel("Rate").first(), "50");
  await page.waitForTimeout(600);
  await page.reload();
  await loaded(page);
  const card = page.getByRole("region", { name: "Unfinished quotation" });
  await expect(card).toContainText(name);
  await card.getByRole("button", { name: "Continue" }).click();
  await expect(page.getByPlaceholder("Start typing the name")).toHaveValue(name);
  await expect(page.getByLabel("Quantity").first()).toHaveValue("6");
  await page.getByRole("button", { name: /^save quotation/i }).first().click();
  await page.waitForURL(/\/quotations\/[0-9a-f-]{36}/);
  const saved = rows(await api(page, "/api/quotations")).filter((q: any) => q.customerSnapshot?.name === name || q.customerName === name);
  expect(saved, "one quotation").toHaveLength(1);
  await page.goto("/quotations/create");
  await loaded(page);
  await expect(card).toHaveCount(0);
});

for (const who of ["owner", "accounts"] as const) {
  test(`slow to find out who is signed in: the ${who} never sees "only the owner" or "no permission" for a moment`, async ({ browser, baseURL }, info) => {
    test.setTimeout(90_000);
    const context = await browser.newContext({ ...info.project.use, baseURL, storageState: state(who) });
    await context.route("**/api/auth/me", async (route) => {
      await new Promise((r) => setTimeout(r, 1200));
      await route.continue().catch(() => {});
    });
    const i = ids();
    const pages = ["/records/import", "/customers", "/customers/rates", `/customers/${i.customer}/statement`, "/vendors", "/purchases", "/purchases/payments", "/expenses", "/banking", "/gst-search", "/eway-bills", "/operations/gate-passes", "/reports/stock", "/reports/bills",
      "/inventory/products", "/inventory/stock-entry", "/inventory/stock-count", "/inventory/import", "/finance/payments", "/finance/received", "/alerts", "/bills/pending", "/settings/financial-years", "/reports/gst", "/reports/profit-loss", "/reports/balance-sheet", "/reports/tds",
      ...(who === "owner" ? ["/admin/users", "/accounts/new", `/accounts/${i.user}/edit`, "/companies", "/companies/new", `/companies/${i.company}/edit`, "/admin/sessions"] : [])];
    const refused: string[] = [];
    await Promise.all([1, 2, 3].map(async () => {
      const page = await context.newPage();
      for (let to = pages.shift(); to; to = pages.shift()) {
        await page.goto(to, { waitUntil: "commit" });
        // Everything the page shows from the first moment until it is ready
        const seen = await page.evaluate(async () => {
          const no = /[^\n]*(only the owner|not allowed|no permission|do not have (?:access|permission)|does not have|ask the owner|cannot (?:open|change|see))[^\n]*/i;
          const until = performance.now() + 2200;
          while (performance.now() < until) {
            const hit = document.querySelector("main")?.innerText.match(no);
            if (hit) return hit[0];
            await new Promise((r) => setTimeout(r, 40));
          }
          return "";
        });
        if (seen) refused.push(`${to}: "${seen.trim()}"`);
      }
    }));
    expect(refused).toEqual([]);
    await context.close();
  });
}
