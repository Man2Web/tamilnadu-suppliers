import { expect, test, type Page } from "@playwright/test";
import { addItem, api, day, getBill, ids, line, loaded, openEdit, pick, pressTwice, rows, saveEdit, unique, watch } from "./helpers";

// The Edit bill page on a LONG bill (it has to be scrolled), with the mouse or finger and with the keyboard only.

const PLACE = "Thuluva Vellalar";
const products = async (page: Page) => rows(await api(page, "/api/products")).filter((p: any) => p.isActive !== false);

async function longBill(page: Page, extra: Record<string, unknown> = {}, count = 12) {
  const ps = (await products(page)).slice(0, count);
  const r = await page.request.post("/api/bills", {
    data: {
      companyId: ids().company, customerName: unique("Thuluva Mahal"), supplyState: "Tamil Nadu", billDate: day(), rentalStartDate: day(), rentalEndDate: day(), placeOfSupply: PLACE,
      documentLines: ps.map((p: any, i: number) => ({ entryType: "product", productId: p.id, itemName: p.name, quantity: 1, unitPrice: 100, days: 1, amount: 100, position: i + 1, deliveryLocation: PLACE })),
      ...extra,
    },
  });
  expect(r.status(), await r.text()).toBeLessThan(300);
  return { id: (await r.json()).id as string, names: ps.map((p: any) => p.name as string) };
}

const lineCount = (page: Page) => page.getByLabel("Quantity", { exact: true });
const itemLines = async (page: Page, id: string) => (await getBill(page, id)).documentLines.filter((l: any) => l.entryType !== "note");
const saved = async (page: Page, id: string) => {
  const b = await getBill(page, id);
  return { from: String(b.rentalStartDate).slice(0, 10), to: String(b.expectedReturnDate).slice(0, 10), total: Number(b.grandTotal), event: b.eventName || "", place: b.placeOfSupply || "" };
};

test("a long bill: add items at the end, change Billed to and Shipped to, one save", async ({ page }) => {
  test.setTimeout(90_000);
  const errors = watch(page);
  const { id, names } = await longBill(page);
  await openEdit(page, id);
  await expect(lineCount(page)).toHaveCount(12);
  await expect(page.locator("main"), "where an item is placed is not asked on every line").not.toContainText("Placed at");

  // The empty line at the end is always there; choosing an item goes to its number at once
  await pick(page, page.getByRole("combobox", { name: "Item" }).last(), "LED Par Light");
  await expect(lineCount(page)).toHaveCount(13);
  await expect(lineCount(page).last(), "ready to type how many").toBeFocused();
  await page.keyboard.type("4");
  await expect(lineCount(page).last()).toHaveValue("4");
  await line(page, "LED Par Light").rate.fill("30");
  await addItem(page, "Gas Stove Three Burner", "2", "40");
  await expect(lineCount(page)).toHaveCount(14);

  await page.getByPlaceholder("Start typing the name").fill("Sri Murugan Mahal");
  await page.locator("#form-phone").fill("9876512340");
  await page.locator("#form-address").fill("4, Car Street\nVellore");
  await page.getByLabel("Same as Billed to").uncheck();
  await page.locator("#form-ship-name").fill("Murugan Annexe");
  await page.locator("#form-ship-address").fill("Katpadi Road");
  await saveEdit(page, id);

  const b = await getBill(page, id);
  const lines = await itemLines(page, id);
  expect(lines.map((l: any) => [l.itemName, Number(l.quantity)])).toEqual([...names.map((n) => [n, 1]), ["LED Par Light", 4], ["Gas Stove Three Burner", 2]]);
  expect(lines.every((l: any) => l.deliveryLocation === PLACE), "old items keep their place, new ones get the same").toBe(true);
  expect([b.customerName, b.customerPhone, b.customerAddress, b.shipToName, b.shipToAddress]).toEqual(["Sri Murugan Mahal", "9876512340", "4, Car Street\nVellore", "Murugan Annexe", "Katpadi Road"]);
  await expect(page.locator("main")).toContainText("Sri Murugan Mahal");
  await expect(page.locator("main")).toContainText("Murugan Annexe");

  // Back to "Same as Billed to"
  await openEdit(page, id);
  await page.getByLabel("Same as Billed to").check();
  await saveEdit(page, id);
  const after = await getBill(page, id);
  expect([after.shipToName || "", after.shipToAddress || "", after.customerName]).toEqual(["", "", "Sri Murugan Mahal"]);
  expect(errors).toEqual([]);
});

test("one Date and the Days decide when the goods are back; the function and hall can be changed", async ({ page }) => {
  const errors = watch(page);
  const { id, names } = await longBill(page, {}, 2);
  await openEdit(page, id);
  await expect(page.locator('main input[type="date"]:visible'), "one Date only").toHaveCount(1);
  await page.locator("#form-date").fill(day(9));
  await line(page, names[0]).days.fill("3");
  await expect(line(page, names[0]).days, "what was typed is in the box").toHaveValue("3");
  await page.locator("#form-event").fill("Convocation");
  await page.locator("#form-hall").fill("VIT Auditorium");
  await expect(line(page, names[0]).days, "and stays there").toHaveValue("3");
  await saveEdit(page, id);
  // 100 x 3 days + 100 = 400, GST 18% = 72
  expect(await saved(page, id)).toEqual({ from: day(9), to: day(11), total: 472, event: "Convocation", place: "VIT Auditorium" });
  await expect(page.locator("main")).toContainText("Convocation");
  await expect(page.locator("main")).toContainText("VIT Auditorium");
  expect((await itemLines(page, id)).map((l: any) => l.deliveryLocation), "items at the old hall go to the new one").toEqual(["VIT Auditorium", "VIT Auditorium"]);

  // The customer keeps the goods two days more: added on the bill, taken off again on the edit page
  await page.goto(`/bills/${id}#extra-days`);
  await loaded(page);
  await expect(page.getByRole("tab", { name: "Goods" })).toHaveAttribute("aria-selected", "true");
  const r = await page.request.post(`/api/bills/${id}/amend`, { data: { reason: "Kept longer", additionalRentalDays: 2 } });
  expect(r.status(), await r.text()).toBeLessThan(300);
  expect((await saved(page, id)).to).toBe(day(13));
  await openEdit(page, id);
  await expect(page.locator("#form-extra-days")).toHaveValue("2");
  await page.locator("#form-extra-days").fill("0");
  await saveEdit(page, id);
  expect(await saved(page, id)).toEqual({ from: day(9), to: day(11), total: 472, event: "Convocation", place: "VIT Auditorium" });
  expect(errors).toEqual([]);
});

test("Billed to and the items are saved together or not at all", async ({ page }) => {
  const { id } = await longBill(page, { customerPhone: "" }, 2);
  const now = await getBill(page, id);
  const lines = now.documentLines.map((l: any) => ({ id: l.id, productId: l.productId, quantity: 9, unitPrice: 100, days: 1 }));
  const party = { customerName: now.customerName, customerPhone: "", customerAddress: "", customerGstin: "", shipToName: "", shipToAddress: "" };
  const send = (parties: object) => page.request.post(`/api/bills/${id}/items`, { data: { fullList: true, lines, parties } });
  const refused = await send({ ...party, customerPhone: "123" });
  expect(refused.status()).toBe(400);
  expect((await refused.json()).error).toContain("10-digit phone");
  expect((await getBill(page, id)).documentLines.map((l: any) => Number(l.quantity)), "nothing was saved").toEqual([1, 1]);
  expect((await send({ ...party, customerAddress: "New address" })).status()).toBe(200);
  const saved = await getBill(page, id);
  expect([saved.customerAddress, ...saved.documentLines.map((l: any) => Number(l.quantity))]).toEqual(["New address", 9, 9]);
});

test("leaving the edit page by mistake does not lose the changes", async ({ page }) => {
  const { id, names } = await longBill(page, {}, 2);
  await openEdit(page, id);
  let asked = "";
  let yes = false;
  page.on("dialog", (d) => {
    asked = d.message();
    return yes ? d.accept() : d.dismiss();
  });
  const cancel = page.getByRole("button", { name: "Cancel", exact: true });
  await line(page, names[0]).qty.fill("7");
  await cancel.click();
  expect(asked).toContain("Close without saving?");
  await expect(line(page, names[0]).qty).toHaveValue("7");
  yes = true;
  await cancel.click();
  await page.waitForURL((u) => u.pathname === `/bills/${id}`);
  expect((await itemLines(page, id)).map((l: any) => Number(l.quantity)), "nothing was saved").toEqual([1, 1]);
  // Nothing changed: it closes without a question
  asked = "";
  await openEdit(page, id);
  await cancel.click();
  await page.waitForURL((u) => u.pathname === `/bills/${id}`);
  expect(asked).toBe("");
});

test("a quotation is changed on the same kind of page", async ({ page }) => {
  const errors = watch(page);
  await page.goto("/quotations/create");
  await loaded(page);
  const name = unique("Quote Edit");
  await page.getByPlaceholder("Start typing the name").fill(name);
  await page.locator("#form-date").fill(day(4));
  await addItem(page, "Red Carpet", "5", "100");
  await pressTwice(page.getByRole("button", { name: "Save quotation" }));
  await page.waitForURL(/\/quotations\/[0-9a-f-]{36}$/);
  await loaded(page);
  await page.getByRole("link", { name: "Edit quotation" }).click();
  await page.waitForURL(/\/edit$/);
  await line(page, "Red Carpet").qty.fill("6");
  await line(page, "Red Carpet").days.fill("2");
  await addItem(page, "LED Par Light", "1", "50");
  await pressTwice(page.getByRole("button", { name: "Save changes" }));
  await page.waitForURL(/\/quotations\/[0-9a-f-]{36}$/);
  await expect(page.getByText(/Quotation saved\./)).toBeVisible();
  const mine = rows(await api(page, "/api/quotations")).filter((q: any) => (q.customerName || q.customerNameSnapshot) === name);
  expect(mine, "still one quotation").toHaveLength(1);
  const q = await api(page, `/api/quotations/${mine[0].id}`).then((d: any) => d.quotation || d);
  expect(q.documentLines.map((l: any) => [l.itemName, Number(l.quantity), Number(l.days)])).toEqual([["Red Carpet", 6, 2], ["LED Par Light", 1, 1]]);
  expect([String(q.rentalStartDate).slice(0, 10), String(q.rentalEndDate).slice(0, 10)]).toEqual([day(4), day(5)]);
  expect(errors).toEqual([]);
});

test.describe("keyboard only", () => {
  test.beforeEach(async ({ page }, info) => {
    test.skip(info.project.name !== "computer", "needs a keyboard");
    await page.setViewportSize({ width: 1366, height: 620 }); // a laptop with the browser's bars
  });
  const at = (page: Page) =>
    page.evaluate(() => {
      const a = document.activeElement as HTMLElement;
      return (a.getAttribute("aria-label") || (a as HTMLInputElement).labels?.[0]?.innerText || a.innerText || a.tagName).trim().split("\n")[0];
    });

  test("Tab and Enter on the Edit bill page", async ({ page }) => {
    test.setTimeout(90_000);
    const { id, names } = await longBill(page);
    const [one, two] = names;
    const last = names[names.length - 1];
    await openEdit(page, id);

    // Tab: box by box, then the next item. Never the arrows, the bin or the small links
    await line(page, one).item.focus();
    const walk: string[] = [await at(page)];
    for (let i = 0; i < 6; i++) {
      await page.keyboard.press("Tab");
      walk.push(await at(page));
    }
    expect(walk).toEqual(["Item", "Size", "Quantity", "Days", "Rate", "Item", "Size"]);
    await expect(line(page, two).size).toBeFocused();

    // Enter: the same box of the next item, with its number marked
    await line(page, one).qty.click();
    await page.keyboard.type("5");
    await page.keyboard.press("Enter");
    await expect(line(page, two).qty).toBeFocused();
    await page.keyboard.type("6");
    expect([await line(page, one).qty.inputValue(), await line(page, two).qty.inputValue()]).toEqual(["5", "6"]);

    // Enter in the last item: the item list opens, and what is typed at once goes into the search
    await line(page, last).qty.click();
    await page.keyboard.press("Enter");
    await page.keyboard.type("led par");
    await expect(page.getByRole("searchbox").last()).toHaveValue("led par");
    await expect(page.getByRole("searchbox").last()).toBeInViewport();
    await expect(page.getByRole("listbox").getByRole("option", { name: "LED Par Light" }).first()).toBeInViewport();
    await page.keyboard.press("Enter");
    await expect(line(page, "LED Par Light").qty).toBeFocused();
    await page.keyboard.type("3");
    await page.keyboard.press("Tab");
    await page.keyboard.press("Tab");
    await expect(line(page, "LED Par Light").rate).toBeFocused();
    await page.keyboard.type("20");
    await page.keyboard.press("Enter");
    await expect(page.getByRole("listbox")).toBeVisible();

    // Escape closes only the list
    await page.keyboard.press("Escape");
    await expect(page.getByRole("listbox")).toBeHidden();
    await expect(page).toHaveURL(/\/edit$/);

    // Typing on an item opens its list; Tab takes the marked item and goes on
    await line(page, two).item.focus();
    await page.keyboard.type("gas stove three");
    await expect(page.getByRole("searchbox").last()).toHaveValue("gas stove three");
    await page.keyboard.press("Tab");
    await expect(page.getByRole("listbox")).toBeHidden();
    await expect(line(page, "Gas Stove Three Burner").qty).toBeFocused();
    if (!Number(await line(page, "Gas Stove Three Burner").rate.inputValue())) await line(page, "Gas Stove Three Burner").rate.fill("15");

    // Enter in the top boxes goes to the next box and saves nothing
    await page.locator("#form-phone").click();
    await page.keyboard.press("Enter");
    await expect(page.locator("#form-address")).toBeFocused();
    await expect(page).toHaveURL(/\/edit$/);
    await saveEdit(page, id);
    const lines = (await itemLines(page, id)).map((l: any) => [l.itemName, Number(l.quantity)]);
    expect([lines[0], lines[1], lines[lines.length - 1]]).toEqual([[one, 5], ["Gas Stove Three Burner", 6], ["LED Par Light", 3]]);
  });

  for (const [name, address] of [["New bill", "/bills/create"], ["New quotation", "/quotations/create"]] as const) {
    test(`Tab and Enter in the items of ${name}`, async ({ page }) => {
      await page.goto(address);
      await loaded(page);
      const blank = () => page.getByRole("combobox", { name: "Item" }).last();
      const [red, led] = [line(page, "Red Carpet"), line(page, "LED Par Light")];
      await blank().focus();
      await page.keyboard.type("red carpet");
      await page.keyboard.press("Enter");
      await expect(red.qty).toBeFocused();
      await page.keyboard.type("8");
      await page.keyboard.press("Enter");
      await page.keyboard.type("led par"); // straight away, without waiting for the list
      await page.keyboard.press("Tab");
      await expect(led.qty).toBeFocused();
      await page.keyboard.type("2");
      expect([await red.qty.inputValue(), await led.qty.inputValue()]).toEqual(["8", "2"]);
      // Back in the first line: Enter goes to the number of the second, its item stays
      await red.qty.click();
      await page.keyboard.press("Enter");
      await expect(led.qty).toBeFocused();
      await expect(led.item).toContainText("LED Par Light");
      await expect(page.getByRole("listbox")).toBeHidden();
      // Tab after the rate goes to the next item, not to the arrows and the bin
      await red.rate.click();
      await page.keyboard.press("Tab");
      await expect(led.item).toBeFocused();
    });
  }

  test("Tab stays inside every other pop-up", async ({ page }) => {
    test.setTimeout(90_000);
    const { id } = await longBill(page, {}, 2);
    const popups: [string, string, (p: Page) => Promise<unknown>][] = [
      ["Send goods", `/bills/${id}`, (p) => p.getByRole("button", { name: "Send goods" }).first().click()],
      ["WhatsApp", `/bills/${id}`, (p) => p.getByRole("button", { name: "Send on WhatsApp" }).first().click()],
      ["Add customer", "/customers", (p) => p.getByRole("button", { name: "Add customer" }).first().click()],
      ["Add product", "/inventory/products", (p) => p.getByRole("button", { name: /^Add/ }).first().click()],
      ["Expense", "/expenses", (p) => p.getByRole("button", { name: /expense/i }).first().click()],
    ];
    for (const [name, address, open] of popups) {
      await page.goto(address);
      await loaded(page);
      await open(page);
      const box = page.locator(".fixed.inset-0").last();
      await expect(box, name).toBeVisible();
      const inside = () => page.evaluate(() => !!document.activeElement?.closest(".fixed.inset-0"));
      for (let i = 0; i < 30; i++) {
        await page.keyboard.press(i < 24 ? "Tab" : "Shift+Tab");
        expect(await inside(), `${name}, press ${i + 1}`).toBe(true);
      }
      // A list that opens inside the pop-up must stay with it: nothing on the pop-up itself may blur, move or turn it
      const own = await box.evaluate((b) => { const c = getComputedStyle(b); return [c.backdropFilter, c.filter, c.transform]; });
      expect(own, name).toEqual(["none", "none", "none"]);
    }
  });
});
