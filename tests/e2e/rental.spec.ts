import { expect, test } from "@playwright/test";
import { api, day, field, getBill, loaded, pick, pressTwice, rows, unique, watch } from "./helpers";

// One rental from the first phone call to the finished bill, the way the staff do it, on every device.
// Every save button is pressed twice in a row: there must still be one quotation, one bill, one gate pass, one payment.

test("a rental from quotation to finished bill", async ({ page }) => {
  test.setTimeout(120_000);
  const errors = watch(page);
  const customer = unique("Selvi Mahal");
  const mine = (list: any[]) => list.filter((x) => (x.customerName || x.customerNameSnapshot) === customer);

  await test.step("new quotation with two items, one of them in two places", async () => {
    await page.goto("/quotations/create");
    await loaded(page);
    await page.getByPlaceholder("Start typing the name").fill(customer);
    await page.locator("#ord-phone").fill("9876501234");
    await page.locator("#ord-place").fill("Main Hall, Vellore");
    await page.locator("#ord-from").fill(day(1));
    await pick(page, page.getByRole("combobox", { name: "Item" }).first(), "Red Carpet");
    await page.getByRole("spinbutton", { name: "Quantity" }).or(page.getByLabel("Quantity")).first().fill("8");
    await page.getByLabel("Rate").first().fill("50");
    await page.locator('input[id^="place-"]').first().fill("Stage");
    await page.getByRole("button", { name: "Same item, another place" }).first().click();
    await page.locator('input[id^="place-"]').nth(1).fill("Entrance");
    await page.getByLabel("Quantity").nth(1).fill("4");
    await page.getByRole("button", { name: "Add another item" }).click();
    await pick(page, page.getByRole("combobox", { name: "Item" }).nth(2), "LED Par Light");
    await page.getByLabel("Quantity").nth(2).fill("6");
    await page.getByLabel("Rate").nth(2).fill("100");
    await pressTwice(page.getByRole("button", { name: "Save quotation" }));
    await page.waitForURL(/\/quotations(\/[0-9a-f-]{20,}.*)?$/);
    await loaded(page);
    const saved = mine(rows(await api(page, "/api/quotations")));
    expect(saved, "one quotation").toHaveLength(1);
    expect(saved[0].documentLines.map((l: any) => [l.itemName, l.quantity, l.unitPrice, l.deliveryLocation]), "every box as typed").toEqual([["Red Carpet", 8, 50, "Stage"], ["Red Carpet", 4, 50, "Entrance"], ["LED Par Light", 6, 100, "Main Hall, Vellore"]]);
  });
  const quote = mine(rows(await api(page, "/api/quotations")))[0];

  await test.step("customer says OK, make the bill with an advance", async () => {
    await page.goto(`/quotations/${quote.id}`);
    await loaded(page);
    await pressTwice(page.getByRole("button", { name: "Customer OK'd" }));
    await expect(page.getByRole("button", { name: "Not OK'd yet" })).toBeVisible();
    await page.getByRole("button", { name: "Make bill entry" }).first().click();
    await page.locator("#make-bill-advance").fill("300");
    await pressTwice(page.getByRole("button", { name: "Make bill entry" }).last());
    await expect.poll(async () => mine(rows(await api(page, "/api/bills"))).length).toBe(1);
    await page.waitForTimeout(400);
    expect(mine(rows(await api(page, "/api/bills"))), "one bill").toHaveLength(1);
  });
  const id = mine(rows(await api(page, "/api/bills")))[0].id;
  const lines = async () => ((await getBill(page, id)).documentLines || []).filter((l: any) => l.entryType !== "note");

  await test.step("edit the bill freely: size, number, another item, delete, add", async () => {
    let b = await getBill(page, id);
    expect((await lines()).length).toBe(3);
    expect(Number(b.advancePaid || 0) + Number(b.amountPaid || 0), "advance taken once").toBe(300);
    await page.goto(`/bills/${id}`);
    await loaded(page);
    await page.getByRole("button", { name: "Edit bill", exact: true }).click();
    const box = page.getByRole("dialog").filter({ hasText: "Edit bill" });
    await box.getByLabel("Size of LED Par Light").fill("54 LED big");
    await box.getByLabel("How many LED Par Light").fill("9");
    await box.getByLabel("Placed at, for LED Par Light").fill("Side hall");
    await box.getByRole("button", { name: "Delete Red Carpet" }).nth(1).click();
    await pick(page, box.getByRole("combobox", { name: "Add item" }), "Gas Stove Three Burner");
    await box.getByLabel("How many Gas Stove Three Burner").fill("2");
    await pressTwice(box.getByRole("button", { name: "Save changes" }));
    await expect(box).toBeHidden();
    const l = await lines();
    expect(l.map((x: any) => [x.itemName, Number(x.quantity)])).toEqual([["Red Carpet", 8], ["LED Par Light", 9], ["Gas Stove Three Burner", 2]]);
    expect(l[1].sizeSpec).toBe("54 LED big");
    await expect(page.locator("main")).toContainText("54 LED big");
    b = await getBill(page, id);
    expect(b.billNumber).toBeTruthy();
  });

  await test.step("send the goods once", async () => {
    const red = async () => rows(await api(page, "/api/products")).find((p: any) => p.name === "Red Carpet");
    await page.goto(`/bills/${id}`);
    await loaded(page);
    await page.getByRole("button", { name: "Send goods" }).first().click();
    const box = page.getByRole("dialog").filter({ hasText: "Send goods" });
    await expect(box).toBeVisible();
    await pressTwice(box.getByRole("button", { name: "Send goods" }));
    await expect(box).toBeHidden();
    await expect.poll(async () => (await getBill(page, id)).status).toBe("OUT_ON_RENT");
    expect(await red()).toBeTruthy();
    const sent = async () => rows(await api(page, `/api/operations/gate-passes?billId=${id}`)).filter((g: any) => g.billId === id);
    expect(await sent(), "one gate pass").toHaveLength(1);
    const pdf = await page.request.get(`/api/documents/bill/${id}/gate-pass`);
    expect(pdf.headers()["content-type"]).toContain("application/pdf");
  });

  await test.step("after sending: delete an item that is out and lower another", async () => {
    await page.goto(`/bills/${id}`);
    await loaded(page);
    await page.getByRole("button", { name: "Edit bill", exact: true }).click();
    const box = page.getByRole("dialog").filter({ hasText: "Edit bill" }).first();
    await box.getByRole("button", { name: "Delete Gas Stove Three Burner" }).click();
    await box.getByLabel("How many LED Par Light").fill("7");
    await expect(box.getByLabel("How many LED Par Light"), "typed number is in the box").toHaveValue("7");
    await box.getByRole("button", { name: "Save changes" }).click();
    await expect(box, "the question names what goes back").toContainText(/LED Par Light/);
    await pressTwice(page.getByRole("button", { name: "Yes, put them back in stock" }));
    await expect(box).toBeHidden();
    expect((await lines()).map((x: any) => [x.itemName, Number(x.quantity)])).toEqual([["Red Carpet", 8], ["LED Par Light", 7]]);
  });

  await test.step("goods come back with one damaged", async () => {
    await page.goto(`/bills/make?no=${encodeURIComponent((await getBill(page, id)).billNumber)}`);
    await loaded(page);
    await expect(page.getByRole("heading", { name: "Goods coming back" })).toBeVisible();
    await page.getByLabel("Red Carpet: came back OK").or(page.locator('input[aria-label^="Red Carpet"][aria-label$="came back OK"]')).first().fill("7");
    await page.locator('input[aria-label^="Red Carpet"][aria-label$=": damaged"]').first().fill("1");
    const charge = page.locator('input[aria-label*="Red Carpet"][aria-label$="charge for damaged pieces"]').first();
    await expect(charge).toBeVisible();
    await charge.fill("250");
    await pressTwice(page.getByRole("button", { name: "Save returned goods" }));
    await expect(page.getByRole("heading", { name: "Final bill" })).toBeVisible();
    const b = await getBill(page, id);
    // 8 x 50 + 7 x 100 = 1100, GST 18% = 198, damage 250
    expect([Number(b.grandTotal), Number(b.balanceDue)], "damage charged once, advance taken off once").toEqual([1548, 1248]);
  });

  await test.step("take the rest of the money, once", async () => {
    const before = await getBill(page, id);
    await page.goto(`/bills/${id}#payments`);
    await loaded(page);
    if (!(await page.locator("#pay-amount").isVisible().catch(() => false))) await page.getByRole("button", { name: "Take payment" }).last().click();
    await page.locator("#pay-amount").fill(String(before.balanceDue));
    await page.locator("#pay-method").selectOption({ label: "UPI" });
    await page.locator("#pay-ref").fill("UPI998877");
    await pressTwice(page.getByRole("button", { name: "Save payment" }));
    await expect.poll(async () => Number((await getBill(page, id)).balanceDue)).toBe(0);
    await page.waitForTimeout(400);
    expect(Number((await getBill(page, id)).balanceDue), "paid once, not twice").toBe(0);
  });

  await test.step("finish, open again, finish", async () => {
    await page.goto(`/bills/${id}`);
    await loaded(page);
    page.on("dialog", (d) => d.accept().catch(() => {}));
    await pressTwice(page.getByRole("button", { name: "Finish bill", exact: true }).first());
    await expect.poll(async () => (await getBill(page, id)).status).toMatch(/CLOSED|SETTLED/);
    await page.goto("/bills/finished");
    await loaded(page);
    await expect(page.locator("main")).toContainText(customer);
  });

  await test.step("the bill opens as a PDF", async () => {
    const pdf = await page.request.get(`/api/documents/bill/${id}/pdf`);
    expect(pdf.status()).toBe(200);
    expect(pdf.headers()["content-type"]).toContain("application/pdf");
    expect((await pdf.body()).length).toBeGreaterThan(5000);
  });
  expect(errors).toEqual([]);
});

test("new bill straight away, with an item that is not in the list yet", async ({ page }) => {
  test.setTimeout(90_000);
  const errors = watch(page);
  const customer = unique("Ravi Hall"), item = unique("Bamboo Arch");
  await page.goto("/bills/create");
  await loaded(page);
  await page.getByPlaceholder("Start typing the name").fill(customer);
  await page.locator("#bill-from").fill(day(0));
  await page.locator("#bill-to").fill(day(2));
  // Type a name nobody has: the list offers to add it
  await page.getByRole("combobox", { name: "Item" }).first().click();
  await page.getByRole("searchbox").last().fill(item);
  await page.getByRole("button", { name: `Add new item: "${item}"` }).click();
  await expect(page.locator("#new-item-name")).toHaveValue(item);
  await page.locator("#new-item-size").fill("8x10");
  await page.locator("#new-item-rate").fill("400");
  await page.locator("#new-item-qty").fill("5");
  await pressTwice(page.getByRole("button", { name: "Add item", exact: true }));
  await expect(page.locator("#new-item-name")).toBeHidden();
  expect(rows(await api(page, "/api/products")).filter((p: any) => p.name === item), "one new item").toHaveLength(1);
  await expect(page.getByLabel("Size").first()).toHaveValue("8x10");
  await page.getByLabel("Quantity").first().fill("2");
  // Enter goes on to the next line
  await page.getByLabel("Rate").first().press("Enter");
  await expect(page.getByRole("combobox", { name: "Item" })).toHaveCount(2);
  // The empty second line is left alone
  await pressTwice(page.getByRole("button", { name: "Save bill entry" }));
  await expect.poll(async () => rows(await api(page, "/api/bills")).filter((b: any) => b.customerName === customer).length).toBe(1);
  await page.waitForTimeout(400);
  const bills = rows(await api(page, "/api/bills")).filter((b: any) => b.customerName === customer);
  expect(bills, "one bill").toHaveLength(1);

  await test.step("WhatsApp box opens with the message and no link", async () => {
    await page.goto(`/bills/${bills[0].id}`);
    await loaded(page);
    await page.getByRole("button", { name: "Send on WhatsApp" }).first().click();
    const box = page.getByRole("dialog").filter({ hasText: "on WhatsApp" });
    await expect(box).toBeVisible();
    await expect(box).not.toContainText(/https?:\/\//);
    await box.getByRole("button", { name: "Close" }).first().click();
    await expect(box).toBeHidden();
  });

  await test.step("change Billed to, then cancel the bill", async () => {
    // What was opened before a save is still open after it: the page does not go blank and start again
    const more = page.getByText("More options", { exact: false }).first();
    if (!(await page.getByRole("button", { name: "Cancel bill" }).first().isVisible().catch(() => false))) await more.click();
    await expect(page.getByRole("button", { name: "Cancel bill" }).first()).toBeVisible();
    await page.getByRole("button", { name: "Change", exact: true }).click();
    await page.locator("#bt-address").fill("12, Big Street, Katpadi");
    await pressTwice(page.getByRole("button", { name: "Save changes" }));
    await expect(page.locator("#bt-address")).toBeHidden();
    await expect(page.locator("main")).toContainText("12, Big Street, Katpadi");
    await expect(page.locator("main [aria-busy=true]")).toHaveCount(0);
    await page.getByRole("button", { name: "Cancel bill" }).first().click();
    await page.locator("#cancel-reason").fill("Function postponed");
    await pressTwice(page.getByRole("dialog").getByRole("button", { name: /cancel/i }).last());
    await expect.poll(async () => (await getBill(page, bills[0].id)).status).toBe("CANCELLED");
  });
  expect(errors).toEqual([]);
});

test("choosing an item survives the keyboard, turning the phone and scrolling", async ({ page }, info) => {
  await page.goto("/bills/create");
  await loaded(page);
  const size = page.viewportSize()!;
  const box = page.getByRole("combobox", { name: "Item" }).first();
  await box.click();
  const find = page.getByRole("searchbox").last();
  await find.fill("vip sofa");
  if (info.project.name === "computer") {
    // The list stays with its box when the page is scrolled a little
    await page.mouse.wheel(0, 60);
    await expect(page.getByRole("option", { name: "VIP Sofa Three Seater" }).first()).toBeVisible();
    await page.getByRole("option", { name: "VIP Sofa Three Seater" }).first().click();
    await expect(box).toContainText("VIP Sofa Three Seater");
    return;
  }
  // The keyboard comes up: the screen gets shorter. Then it is gone, and the phone is turned.
  await page.setViewportSize({ width: size.width, height: Math.round(size.height * 0.55) });
  await expect(page.getByRole("option", { name: "VIP Sofa Three Seater" }).first()).toBeInViewport();
  await page.setViewportSize({ width: size.height, height: size.width });
  await expect(page.getByRole("option", { name: "VIP Sofa Three Seater" }).first()).toBeVisible();
  await page.setViewportSize(size);
  await page.getByRole("option", { name: "VIP Sofa Three Seater" }).first().click();
  await expect(box).toContainText("VIP Sofa Three Seater");
  // Every other item can be reached by scrolling the list, also the last one
  await box.click();
  await page.getByRole("option").last().scrollIntoViewIfNeeded();
  await expect(page.getByRole("option").last()).toBeInViewport();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("listbox")).toBeHidden();
});
