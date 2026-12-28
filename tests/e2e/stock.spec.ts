import { expect, test, type Page } from "@playwright/test";
import { api, day, getBill, loaded, makeBill, pressTwice, rows, state, unique, watch } from "./helpers";

// Where every piece is: booked, out at which function, back when, and how many are free on a date.

const count = async (page: Page, label: string) =>
  Number(((await page.locator("dl > div").filter({ has: page.locator("dt", { hasText: new RegExp(`^${label}$`) }) }).locator("dd").innerText()) || "").replace(/,/g, ""));

test("an item from the godown to a function and back: Home, Goods out and back, the item and the stock report agree", async ({ page }) => {
  test.setTimeout(120_000);
  const errors = watch(page);
  const name = unique("Glass Table");
  const who = unique("Kalyana Mahal");
  const made = await page.request.post("/api/products", { data: { name, totalOwnedQuantity: 20, defaultRentalRate: 50 } });
  expect(made.status(), await made.text()).toBeLessThan(300);
  const product = rows(await api(page, "/api/products")).find((p: any) => p.name === name);
  const id = await makeBill(page, who, {
    rentalStartDate: day(1), rentalEndDate: day(2), placeOfSupply: "Town Hall", eventName: "Wedding", customerPhone: "9876501299",
    documentLines: [{ entryType: "product", productId: product.id, itemName: name, quantity: 8, unitPrice: 50, days: 2, amount: 800, position: 1 }],
  });
  const free = async (date: string) => {
    const box = page.getByRole("region", { name: "Free on a date" });
    await box.getByLabel("Free on").fill(date);
    return box;
  };
  const stockReport = async (date: string) => {
    await page.goto("/reports/stock");
    await loaded(page);
    await page.getByLabel("Free on").fill(date);
    await page.getByPlaceholder("Item name or size").fill(name);
    const row = page.getByRole("row").filter({ hasText: name });
    await expect(row).toHaveCount(1);
    return (await row.getByRole("cell").allInnerTexts()).slice(1);
  };

  await test.step("booked: to send tomorrow, and not free on the function days", async () => {
    await page.goto("/alerts");
    await loaded(page);
    await page.getByRole("button", { name: "Till tomorrow" }).or(page.getByRole("link", { name: "Till tomorrow" })).or(page.getByRole("tab", { name: "Till tomorrow" })).first().click();
    const row = page.getByRole("region", { name: "Goods to send" }).getByRole("listitem").filter({ hasText: who });
    await expect(row).toContainText("8 pieces");
    await expect(row).toContainText("Town Hall · Wedding");
    await expect(row.getByRole("link", { name: "Send goods" })).toBeVisible();

    await page.goto(`/inventory/products/${product.id}`);
    await loaded(page);
    expect([await count(page, "We own"), await count(page, "In the godown"), await count(page, "Out on rent")]).toEqual([20, 20, 0]);
    await expect(page.locator("main")).toContainText(who);
    await expect(await free(day(1))).toContainText("12 pieces free");
    await expect(await free(day(2))).toContainText("12 pieces free");
    await expect(await free(day(4))).toContainText("20 pieces free");
    expect(await stockReport(day(1))).toEqual(["20", "8", "12"]);
  });

  await test.step("sent: at the function, back by its date", async () => {
    await page.goto(`/bills/${id}`);
    await loaded(page);
    await page.getByRole("button", { name: "Send goods" }).first().click();
    const box = page.getByRole("dialog").filter({ hasText: "Send goods" });
    await pressTwice(box.getByRole("button", { name: "Send goods" }));
    await expect.poll(async () => (await getBill(page, id)).status).toBe("OUT_ON_RENT");

    await page.goto(`/inventory/products/${product.id}`);
    await loaded(page);
    expect([await count(page, "We own"), await count(page, "In the godown"), await count(page, "Out on rent")]).toEqual([20, 12, 8]);
    await expect(page.locator("main")).toContainText("8 pieces sent");
    await expect(await free(day(1)), "counted once, not as out and booked").toContainText("12 pieces free");
    expect(await stockReport(day(1))).toEqual(["20", "8", "12"]);
    await page.goto("/reports/stock?show=out");
    await loaded(page);
    await expect(page.getByRole("row").filter({ hasText: name })).toContainText(who);
  });

  await test.step("back: one press on Goods came back, two pieces missing", async () => {
    await page.goto("/alerts");
    await loaded(page);
    await page.getByRole("button", { name: "7 days" }).or(page.getByRole("link", { name: "7 days" })).or(page.getByRole("tab", { name: "7 days" })).first().click();
    const row = page.getByRole("region", { name: "Goods to come back" }).getByRole("listitem").filter({ hasText: who });
    await expect(row).toContainText("8 pieces out");
    await row.getByRole("link", { name: "Goods came back" }).click();
    await page.waitForURL(`**/bills/${id}*`);
    await expect(page.getByRole("tab", { name: "Goods" })).toHaveAttribute("aria-selected", "true");
    await page.locator(`input[aria-label^="${name}"][aria-label$="came back OK"]`).fill("6");
    await page.locator(`input[aria-label^="${name}"][aria-label$=": missing"]`).fill("2");
    await page.getByRole("button", { name: "Save returned goods" }).click();
    await expect(page.getByText(/type the charge for the missing pieces/), "a charge is never forgotten").toBeVisible();
    await page.locator(`input[aria-label*="${name}"][aria-label$="charge for missing pieces"]`).fill("500");
    await pressTwice(page.getByRole("button", { name: "Save returned goods" }));
    await expect.poll(async () => Number((await getBill(page, id)).totalMissing)).toBe(2);

    await page.goto(`/inventory/products/${product.id}`);
    await loaded(page);
    expect([await count(page, "We own"), await count(page, "In the godown"), await count(page, "Out on rent"), await count(page, "Missing")]).toEqual([20, 18, 0, 2]);
    await expect(page.locator("main")).toContainText("6 pieces came back in good condition");
    expect((await stockReport(day(1)))[2]).toBe("18");
    await page.goto("/reports/stock?show=damaged");
    await loaded(page);
    await expect(page.getByRole("row").filter({ hasText: name })).toBeVisible();
    await page.goto("/alerts");
    await loaded(page);
    await expect(page.getByRole("region", { name: "Goods to come back" })).not.toContainText(who);
  });
  expect(errors).toEqual([]);
});

test("counter staff: a short menu, their work on Home, and no money reports", async ({ browser, baseURL }, info) => {
  const context = await browser.newContext({ ...info.project.use, baseURL, storageState: state("staff") });
  const page = await context.newPage();
  const errors = watch(page);
  await page.goto("/dashboard");
  await loaded(page);
  for (const box of ["Goods to send", "Goods to come back"]) await expect(page.getByRole("region", { name: box })).toBeVisible();
  await expect(page.locator("main").getByRole("link", { name: "New bill" })).toBeVisible();
  await expect(page.locator("main")).not.toContainText("Profit");
  if (info.project.name === "computer") {
    const menu = await page.locator('nav[aria-label="Main menu"] a').allInnerTexts();
    expect(menu.length, menu.join(", ")).toBeLessThanOrEqual(10);
    expect(menu.join(" ")).toContain("Bills");
  }
  expect(errors).toEqual([]);
  await context.close();
});
