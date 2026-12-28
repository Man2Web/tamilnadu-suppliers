import { expect, test, type Page } from "@playwright/test";
import fs from "node:fs";
import path from "node:path";
import { api, CACHE, day, field, getBill, ids, loaded, makeBill, pick, pressTwice, rows, state, typeInto, unique, watch } from "./helpers";

// The features used now and then: signing in, missing pieces, giving money back, opening a finished bill again,
// moving money, special rates, e-way bills, companies, financial years, staff accounts.

test("sign in: wrong password says so, right one opens the app, sign out closes it", async ({ browser, baseURL }, info) => {
  const context = await browser.newContext({ ...info.project.use, baseURL, storageState: { cookies: [], origins: [] } });
  const page = await context.newPage();
  const { password } = JSON.parse(fs.readFileSync(path.join(CACHE, "login.json"), "utf8"));
  // A trick link: after signing in the person must still be in this app
  await page.goto("/login?from=" + encodeURIComponent("//example.com/x"));
  await page.locator("#login-username-input").fill("e2e_staff");
  await page.locator("#login-password-input").fill("not-the-password");
  await page.getByRole("button", { name: /^sign in/i }).click();
  await expect(page.getByText(/wrong|not correct|incorrect|invalid/i).first()).toBeVisible();
  await expect(page.locator("#login-username-input")).toHaveValue("e2e_staff");
  await page.locator("#login-password-input").fill(password);
  await page.getByRole("button", { name: /^sign in/i }).click();
  await page.waitForURL((u) => !u.pathname.startsWith("/login"));
  expect(new URL(page.url()).origin).toBe(new URL(baseURL!).origin);
  await loaded(page);
  page.on("dialog", (d) => d.accept().catch(() => {}));
  const out = page.getByRole("button", { name: /sign out/i }).last();
  if (!(await out.isVisible().catch(() => false))) await page.getByRole("button", { name: /^(more|my account|account|menu)/i }).last().click();
  await page.getByRole("button", { name: /sign out/i }).last().click();
  await expect(page).toHaveURL(/\/login/);
  expect((await page.request.get("/api/bills")).status(), "nothing opens after signing out").toBe(401);
  await context.close();
});

test("missing pieces are charged, extra money is given back, a finished bill opens again", async ({ page }) => {
  test.setTimeout(120_000);
  const errors = watch(page);
  const id = await makeBill(page, unique("Missing"), { advancePaid: 1180 });
  const got = async () => getBill(page, id);
  expect([Number((await got()).grandTotal), Number((await got()).balanceDue)]).toEqual([1180, 0]);

  await test.step("the customer takes only 8 of the 10", async () => {
    await page.goto(`/bills/${id}`);
    await loaded(page);
    await page.getByRole("button", { name: "Edit bill", exact: true }).click();
    const box = page.getByRole("dialog").filter({ hasText: "Edit bill" });
    await typeInto(box.getByLabel("How many Red Carpet"), "8");
    await pressTwice(box.getByRole("button", { name: "Save changes" }));
    await expect(box).toBeHidden();
    expect(Number((await got()).grandTotal)).toBe(944);
  });

  await test.step("send the goods; two do not come back", async () => {
    await page.goto(`/bills/${id}`);
    await loaded(page);
    await page.getByRole("button", { name: "Send goods" }).first().click();
    const box = page.getByRole("dialog").filter({ hasText: "Send goods" });
    await pressTwice(box.getByRole("button", { name: "Send goods" }));
    await expect(box).toBeHidden();
    await page.goto(`/bills/make?no=${encodeURIComponent((await got()).billNumber)}`);
    await loaded(page);
    await typeInto(page.locator('input[aria-label^="Red Carpet"][aria-label$="came back OK"]').first(), "6");
    await typeInto(page.locator('input[aria-label^="Red Carpet"][aria-label$=": missing"]').first(), "2");
    await typeInto(page.locator('input[aria-label*="Red Carpet"][aria-label$="charge for missing pieces"]').first(), "100");
    await pressTwice(page.getByRole("button", { name: "Save returned goods" }));
    await expect(page.getByRole("heading", { name: "Final bill" })).toBeVisible();
    const b = await got();
    expect([Number(b.grandTotal), Number(b.balanceDue)]).toEqual([1044, 0]);
  });

  await test.step("the customer paid 136 too much: give it back, once", async () => {
    await page.goto(`/bills/${id}#payments`);
    await loaded(page);
    await page.getByRole("button", { name: "Give money back" }).first().click();
    await expect(page.locator("#pay-amount")).toHaveValue(/^136/);
    await page.locator("#pay-method").selectOption({ label: "Cash" });
    await pressTwice(page.getByRole("button", { name: /^(give money back|save|save payment)$/i }).last());
    await expect.poll(async () => Number((await got()).customerCredit || 0)).toBe(0);
    await page.waitForTimeout(400);
    const given = rows((await got()).payments || []).filter((p: any) => (p.paymentType || p.type) === "REFUND");
    expect(given.map((p: any) => Number(p.amount)), "given back once").toEqual([136]);
  });

  await test.step("finish, open again with a reason", async () => {
    page.on("dialog", (d) => d.accept(d.type() === "prompt" ? "Rate was wrong" : undefined).catch(() => {}));
    await page.goto(`/bills/${id}`);
    await loaded(page);
    await pressTwice(page.getByRole("button", { name: "Finish bill", exact: true }).first());
    await expect.poll(async () => (await got()).status).toBe("CLOSED");
    await page.goto(`/bills/${id}`);
    await loaded(page);
    if (!(await page.getByRole("button", { name: "Open again" }).first().isVisible())) await page.locator("#more-options > summary").click();
    await page.getByRole("button", { name: "Open again" }).first().click();
    await expect.poll(async () => (await got()).status).not.toBe("CLOSED");
    const b = await got();
    expect([Number(b.grandTotal), Number(b.balanceDue)], "same money after opening again").toEqual([1044, 0]);
  });
  expect(errors).toEqual([]);
});

test("a bill made by mistake is cancelled and leaves the money lists", async ({ page }) => {
  const name = unique("Mistake");
  const id = await makeBill(page, name);
  await page.goto(`/bills/${id}`);
  await loaded(page);
  await page.locator("#more-options > summary").click();
  await page.getByRole("button", { name: "Cancel bill" }).first().click();
  await page.locator("#cancel-reason").fill("Typed twice");
  await pressTwice(page.getByRole("dialog").getByRole("button", { name: /cancel (this )?bill/i }).last());
  await expect.poll(async () => (await getBill(page, id)).status).toBe("CANCELLED");
  await page.goto("/bills/cancelled");
  await loaded(page);
  await expect(page.locator("main")).toContainText(name);
  await page.goto("/bills/pending");
  await loaded(page);
  await expect(page.locator("main")).not.toContainText(name);
});

test.describe("accounts person", () => {
  test.use({ storageState: state("accounts") });
  test("bank: add an account, put cash in it, take money out, delete a wrong entry", async ({ page }) => {
    test.setTimeout(90_000);
    const name = unique("Indian Bank");
    const of = async () => (await api(page, "/api/banking")).accounts.find((a: any) => a.account.name === name);
    await page.goto("/banking");
    await loaded(page);
    await page.getByRole("button", { name: "Add account" }).first().click();
    const box = page.getByRole("dialog");
    await box.getByText(/^Bank/).first().click();
    await box.locator("#acc-name").fill(name);
    await typeInto(box.locator("#acc-opening"), "1000");
    await pressTwice(box.getByRole("button", { name: "Save account" }));
    await expect(box).toBeHidden();
    expect(Number((await of()).balance)).toBe(1000);

    await page.getByRole("button", { name: "Move money", exact: true }).first().click();
    await box.locator("#entry-from").selectOption({ index: 0 });
    const from = await box.locator("#entry-from").evaluate((s: HTMLSelectElement) => s.value);
    if (!from) await box.locator("#entry-from").selectOption({ index: 1 });
    await box.locator("#entry-to").selectOption((await of()).account.id);
    await typeInto(box.locator("#entry-amount"), "250");
    await pressTwice(box.getByRole("button", { name: "Save", exact: true }));
    await expect(box).toBeHidden();
    expect(Number((await of()).balance), "moved once").toBe(1250);

    await page.goto(`/banking/${(await of()).account.id}`);
    await loaded(page);
    await page.getByRole("button", { name: "Money in or out" }).click();
    await box.getByText("Owner took money out").click();
    await typeInto(box.locator("#entry-amount"), "50");
    await box.getByRole("button", { name: "Save", exact: true }).click();
    await expect(box).toBeHidden();
    expect(Number((await of()).balance)).toBe(1200);
    page.on("dialog", (d) => d.accept().catch(() => {}));
    await page.getByRole("button", { name: /^Delete / }).last().click();
    await expect.poll(async () => Number((await of()).balance)).not.toBe(1200);
  });
});

test("a special rate for one customer comes by itself on the new bill", async ({ page }) => {
  await page.goto("/customers/rates");
  await loaded(page);
  await page.getByRole("button", { name: /add (special )?rate/i }).first().click();
  const form = page.locator("form").filter({ hasText: "Special rate" }).first();
  await pick(page, form.getByRole("combobox").first(), "Meena Caterers");
  await pick(page, form.getByRole("combobox").nth(1), "LED Par Light");
  await form.getByLabel("Special rate (₹)").fill("77");
  await pressTwice(form.getByRole("button", { name: "Save rate" }));
  await expect(page.locator("table")).toContainText("Meena Caterers");
  expect(rows(await api(page, "/api/customer-rates")).filter((r: any) => Number(r.rate) === 77), "one rate").toHaveLength(1);

  await page.goto("/bills/create");
  await loaded(page);
  await page.getByPlaceholder("Start typing the name").fill("Meena");
  await page.getByRole("option", { name: /Meena Caterers/ }).or(page.getByRole("button", { name: /Meena Caterers/ })).first().click();
  await pick(page, page.getByRole("combobox", { name: "Item" }).first(), "LED Par Light");
  await expect(page.getByLabel("Rate").first()).toHaveValue(/^77/);
});

test("e-way bill for a bill, saved once", async ({ page }) => {
  await page.goto("/eway-bills");
  await loaded(page);
  await page.getByRole("button", { name: "Add e-way bill" }).first().click();
  const form = page.locator("form").filter({ hasText: "Save e-way bill" });
  const number = String(Date.now()).slice(-12).padStart(12, "1");
  await form.locator("input").first().fill(number);
  await pick(page, form.getByRole("combobox", { name: "Our bill" }), ids().outNo);
  await form.getByLabel("To place").fill("Katpadi");
  await form.getByLabel("Vehicle no.").fill("TN23AB1234");
  await pressTwice(form.getByRole("button", { name: "Save e-way bill" }));
  const saved = async () => rows(await api(page, "/api/eway-bills")).filter((e: any) => String(e.ewayBillNumber).replace(/\D/g, "") === number).length;
  await expect.poll(saved).toBe(1);
  await page.waitForTimeout(400);
  expect(await saved(), "saved once").toBe(1);
});

test("owner: add a company and a staff account, and that person can sign in", async ({ page, browser, baseURL }, info) => {
  test.setTimeout(90_000);
  const company = unique("Vellore Tents");
  await page.goto("/companies/new");
  await loaded(page);
  await field(page, "Name on the screen and bills").fill(company);
  await page.locator("main select").first().selectOption("NON_GST");
  const legal = field(page, "Full name of the company");
  if (await legal.isVisible().catch(() => false)) await legal.fill(company);
  const short = Date.now().toString(36).slice(-4).toUpperCase();
  for (const [label, end] of [["Bill numbers start with", "-"], ["Quotation numbers start with", "Q-"], ["Gate pass numbers start with", "G-"]]) await field(page, label).fill(short + end);
  await pressTwice(page.getByRole("button", { name: "Save company" }));
  await page.waitForURL(/\/companies$/);
  await loaded(page);
  await expect(page.locator("main")).toContainText(company);
  expect(rows(await api(page, "/api/companies")).filter((c: any) => c.displayName === company), "one company").toHaveLength(1);

  const user = unique("ravi").replace(/\s/g, "").toLowerCase();
  const secret = unique("Kx7").replace(/\s/g, "-") + "aA9!";
  await page.goto("/accounts/new");
  await loaded(page);
  await field(page, /^Name$/).fill("Ravi Counter");
  await field(page, /^Username/).fill(user);
  await page.getByPlaceholder("Minimum 6 characters").fill(secret);
  await pressTwice(page.getByRole("button", { name: "Save user" }));
  await expect.poll(async () => rows(await api(page, "/api/users")).filter((u: any) => u.username === user).length).toBe(1);
  await page.waitForTimeout(300);
  expect(rows(await api(page, "/api/users")).filter((u: any) => u.username === user), "one account").toHaveLength(1);

  const theirs = await browser.newContext({ ...info.project.use, baseURL, storageState: { cookies: [], origins: [] } });
  const p2 = await theirs.newPage();
  await p2.goto("/login");
  await p2.locator("#login-username-input").fill(user);
  await p2.locator("#login-password-input").fill(secret);
  await p2.getByRole("button", { name: /^sign in/i }).click();
  await p2.waitForURL((u) => !u.pathname.startsWith("/login"));
  await theirs.close();
});

test("the next financial year is added once and cannot be typed twice", async ({ page }, info) => {
  const start = 2030 + ["iphone", "small-android", "ipad", "ipad-side", "computer"].indexOf(info.project.name);
  await page.goto("/settings/financial-years");
  await loaded(page);
  await page.getByRole("button", { name: /add financial year/i }).first().click();
  const form = page.locator("form").filter({ hasText: "Start date" });
  await form.getByLabel("Start date").fill(`${start}-04-01`);
  await form.getByLabel("End date").fill(`${start + 1}-03-31`);
  await form.getByLabel("Name (shown in bill numbers)").fill(`${start}-${String(start + 1).slice(2)}`);
  await pressTwice(form.locator('button[type="submit"]'));
  await expect(page.locator("table")).toContainText(`${start}-${String(start + 1).slice(2)}`);
  expect(rows(await api(page, "/api/financial-years")).filter((y: any) => String(y.startDate).startsWith(`${start}-04-01`))).toHaveLength(1);
});
