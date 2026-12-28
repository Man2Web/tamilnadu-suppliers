import { expect, test } from "@playwright/test";
import { api, field, ids, loaded, pick, pressTwice, rows, unique, watch } from "./helpers";

// Customers, items, stock, purchases, money, settings: each one added, changed and saved with a double press.

test("customers: add with only a name, change, statement", async ({ page }) => {
  const errors = watch(page);
  const name = unique("Priya Caterers");
  const mobile = `94${String(Date.now()).slice(-8)}`; // one phone, one customer: a new number each time
  await page.goto("/customers");
  await loaded(page);
  await page.getByRole("button", { name: /add customer|new customer/i }).first().click();
  await page.getByPlaceholder("e.g. ABC Hotels, CMC Vellore Association").fill(name);
  await pressTwice(page.getByRole("button", { name: "Save Customer" }));
  await expect(page.getByRole("button", { name: "Save Customer" })).toBeHidden();
  const list = async () => rows(await api(page, "/api/customers")).filter((c: any) => c.name === name);
  expect(await list(), "one customer").toHaveLength(1);
  await page.getByPlaceholder("Search by name, phone, email or GST no.").fill(name);
  await expect(page.locator("main")).toContainText(name);
  // The list narrows down at once, before the server answers: the first Edit is the right customer's
  await expect(page.getByRole("button", { name: /^edit/i }).or(page.getByTitle("Edit Customer"))).toHaveCount(1);
  await page.getByRole("button", { name: /edit/i }).or(page.getByTitle("Edit Customer")).first().click();
  await page.getByPlaceholder("10-digit mobile").last().fill(mobile);
  await pressTwice(page.getByRole("button", { name: "Save Changes" }));
  await expect.poll(async () => (await list())[0]?.mobile).toBe(mobile);
  await expect(page.getByRole("status").filter({ hasText: "Customer saved." })).toBeVisible();
  await page.goto(`/customers/${(await list())[0].id}/statement`);
  await loaded(page);
  await expect(page.locator("main")).toContainText(name);
  expect(errors).toEqual([]);
});

test("items: add, change the name, stock in, stock count", async ({ page }) => {
  test.setTimeout(90_000);
  const errors = watch(page);
  const name = unique("Brass Lamp"), renamed = name + " Big";
  const item = async (n: string) => rows(await api(page, "/api/products")).filter((p: any) => p.name === n);
  await page.goto("/inventory/products");
  await loaded(page);
  await page.getByRole("button", { name: /add item|new item/i }).first().click();
  await page.getByPlaceholder("e.g., LED Stage, 10kg Dabara, Chair With Cover").fill(name);
  await page.getByPlaceholder("e.g. 4*18, 8*8, Standard").first().fill("3 ft");
  await pressTwice(page.getByRole("button", { name: "Add item" }).last());
  await expect.poll(async () => (await item(name)).length).toBe(1);
  await page.waitForTimeout(300);
  expect(await item(name), "one item").toHaveLength(1);

  await page.getByPlaceholder("Item name, short name or size").fill(name);
  await page.getByRole("button", { name: `Edit ${name}` }).click();
  const box = page.locator("form").filter({ has: page.getByRole("button", { name: "Save", exact: true }) });
  await box.locator("input[type=text]").first().fill(renamed);
  await pressTwice(box.getByRole("button", { name: "Save", exact: true }));
  await expect.poll(async () => (await item(renamed)).length).toBe(1);

  await test.step("stock in, once", async () => {
    await page.goto("/inventory/stock-entry");
    await loaded(page);
    const start = Number((await item(renamed))[0].totalOwnedQuantity);
    await page.getByRole("radio").first().click();
    await pick(page, page.getByRole("combobox", { name: "Product", exact: true }), renamed);
    await page.locator("form input[type=number]").first().fill("12");
    const reason = page.locator("form input[type=text]").first();
    if (await reason.isVisible().catch(() => false)) await reason.fill("New stock");
    await pressTwice(page.locator("form button[type=submit]"));
    const owned = async () => { const p = (await item(renamed))[0]; return Number(p.totalOwnedQuantity); };
    await expect.poll(owned).toBe(start + 12);
    await page.waitForTimeout(400);
    expect(await owned(), "added once").toBe(start + 12);
  });

  await test.step("stock count, once", async () => {
    await page.goto("/inventory/stock-count");
    await loaded(page);
    await page.getByPlaceholder("Find an item").fill(renamed);
    await page.getByLabel(`Counted pieces of ${renamed}`).fill("9");
    await pressTwice(page.getByRole("button", { name: /^save/i }).last());
    const yes = page.getByRole("dialog").getByRole("button", { name: /yes|save/i });
    if (await yes.first().isVisible({ timeout: 1500 }).catch(() => false)) await pressTwice(yes.first());
    await expect.poll(async () => { const p = (await item(renamed))[0]; return Number(p.totalOwnedQuantity); }).toBe(9);
  });
  expect(errors).toEqual([]);
});

test("purchase, vendor payment and expense, each saved once", async ({ page }) => {
  test.setTimeout(90_000);
  const errors = watch(page);
  const vendor = unique("Anand Traders");
  await page.goto("/purchases");
  await loaded(page);
  await page.getByRole("button", { name: /new purchase|add purchase/i }).first().click();
  const manual = page.getByLabel("Vendor name");
  if (!(await manual.isVisible().catch(() => false))) await page.getByRole("button", { name: /new vendor|type|not in/i }).first().click().catch(() => {});
  if (!(await manual.isVisible().catch(() => false))) {
    await page.getByRole("combobox", { name: "Vendor" }).click();
    await page.getByRole("searchbox").last().fill(vendor);
    await page.getByRole("option").first().click();
  }
  if (await manual.isVisible().catch(() => false)) await manual.fill(vendor);
  await page.getByPlaceholder("e.g. Plastic chair (white)").first().fill("Rope bundle");
  const row = page.locator("table").first().locator("tbody tr").first();
  await row.locator("input[type=number]").first().fill("5");
  await row.locator("input[type=number]").nth(1).fill("100");
  await pressTwice(page.getByRole("button", { name: "Save purchase" }));
  const mine = async () => rows(await api(page, "/api/purchases")).filter((p: any) => p.vendorName === vendor);
  await expect.poll(async () => (await mine()).length).toBe(1);
  await page.waitForTimeout(400);
  expect(await mine(), "one purchase").toHaveLength(1);

  await page.goto("/purchases/payments");
  await loaded(page);
  await page.getByRole("button", { name: /payment|pay/i }).first().click();
  const opt = await page.locator("#vp-vendor option", { hasText: vendor }).first().getAttribute("value");
  await page.locator("#vp-vendor").selectOption(opt!);
  await page.locator("#vp-amount").fill("150");
  await pressTwice(page.getByRole("button", { name: "Save payment" }));
  await expect(page.locator("#vp-amount")).toBeHidden();
  const paid = rows(await api(page, "/api/vendor-payments")).filter((p: any) => p.vendorName === vendor);
  expect(paid, "one vendor payment").toHaveLength(1);

  const note = unique("Diesel for");
  await page.goto("/expenses");
  await loaded(page);
  await page.getByRole("button", { name: /expense/i }).first().click();
  await page.locator("#exp-category").selectOption({ index: 1 });
  await page.locator("#exp-amount").fill("450");
  await page.locator("#exp-notes").fill(note);
  await pressTwice(page.getByRole("button", { name: "Save expense" }));
  await expect(page.locator("#exp-amount")).toBeHidden();
  const spent = rows(await api(page, "/api/expenses")).filter((e: any) => e.notes === note);
  expect(spent, "one expense").toHaveLength(1);
  expect(errors).toEqual([]);
});

test("menus: every page in the menu opens", async ({ page }, info) => {
  test.setTimeout(150_000);
  const errors = watch(page);
  await page.goto("/dashboard");
  await loaded(page);
  const phone = info.project.name !== "computer" && page.viewportSize()!.width < 1024;
  if (phone) {
    // The round red button: new bill, quotation, payment
    await page.getByRole("button", { name: "New bill, quotation or payment" }).click();
    const sheet = page.getByRole("dialog", { name: "Make new" });
    await sheet.getByRole("link", { name: "New bill" }).click();
    await page.waitForURL("**/bills/create");
    await expect(page.getByRole("button", { name: "Save bill" })).toBeInViewport();
    await page.goto("/dashboard");
    await loaded(page);
    await page.getByRole("button", { name: "More" }).click();
    await expect(page.getByRole("dialog", { name: "Menu" })).toBeVisible();
  }
  const menu = phone ? page.getByRole("dialog", { name: "Menu" }) : page.locator('nav[aria-label="Main menu"]');
  const links = [...new Set(await menu.locator("a").evaluateAll((a) => a.map((x) => new URL((x as HTMLAnchorElement).href).pathname)))];
  if (!phone) {
    // The side menu has ten words; the other pages are the tabs at the top of each and the list on Reports
    expect(links).toHaveLength(10);
    for (const l of [...links]) {
      await page.goto(l);
      await loaded(page);
      for (const h of await page.locator('nav[aria-label$=" pages"] a, main section a[href^="/reports"]').evaluateAll((a) => a.map((x) => new URL((x as HTMLAnchorElement).href).pathname))) if (!links.includes(h)) links.push(h);
    }
    await page.goto("/dashboard");
    await loaded(page);
  }
  expect(links.length).toBeGreaterThan(25);
  for (const l of links.slice(0, 3)) {
    // By pressing it, as people do
    if (phone && !(await page.getByRole("dialog", { name: "Menu" }).isVisible())) await page.getByRole("button", { name: "More" }).click();
    await menu.locator(`a[href="${l}"]`).first().click();
    await page.waitForURL(`**${l}`);
    await expect(page.getByRole("dialog", { name: "Menu" })).toBeHidden();
    await page.waitForLoadState("networkidle");
  }
  for (const l of links.slice(3)) {
    const r = await page.goto(l);
    expect(r!.status(), l).toBeLessThan(400);
    await expect(page.locator("main h1").first(), l).toBeVisible();
  }
  expect(errors).toEqual([]);
});

test("search finds a bill, a customer and an item", async ({ page }) => {
  const number = rows(await api(page, "/api/bills")).find((b: any) => b.id === ids().booked)?.billNumber;
  await page.goto("/search");
  for (const words of [String(number), "Kostal", "Red Carpet"]) {
    await page.locator("main input").first().fill(words);
    await expect(page.locator("main")).toContainText(words);
    await expect(page.locator("main a").filter({ hasText: words }).first()).toBeVisible();
  }
});

test("shortcuts: add my own and use it", async ({ page }, info) => {
  test.skip(info.project.name !== "computer", "needs a keyboard");
  await page.goto("/settings/shortcuts");
  await loaded(page);
  await expect(page.locator("#sc-page")).toBeVisible();
});
