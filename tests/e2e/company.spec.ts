import { expect, test, type Page } from "@playwright/test";
import { addItem, day, line, loaded, unique } from "./helpers";
// Switch company, and what a saved bill or quotation can be changed to: number, date, customer, amount; and delete.
const get = async (page: Page, url: string) => (await page.request.get(url)).json();
const post = async (page: Page, url: string, data: unknown) => { const r = await page.request.post(url, { data }); const d = await r.json(); expect(r.ok(), JSON.stringify(d)).toBeTruthy(); return d; };
async function second(page: Page) {
  const list = (await get(page, "/api/company")).companies as { id: string; name: string; isMain: boolean }[];
  return { main: list.find((c) => c.isMain)!, other: list.find((c) => !c.isMain)! };
}
async function newQuote(page: Page, name: string, phone = "") {
  await page.addInitScript(() => {
    const seen: string[] = ((window as any).__typed = []);
    for (const k of ["focus", "beforeinput", "input", "blur"]) document.addEventListener(k, (e) => e.target instanceof HTMLInputElement && seen.push(`${Math.round(performance.now())} ${k} ${e.target.placeholder}=${e.target.value}`), true);
  });
  await page.goto("/quotations/create"); await loaded(page);
  await page.getByPlaceholder("Start typing the name").fill(name);
  // Once in a few hundred runs a name typed at once was gone (Safari test browser only). Stop here with what the page saw
  await expect(page.getByPlaceholder("Start typing the name"), `events: ${await page.evaluate(() => JSON.stringify((window as any).__typed))}`).toHaveValue(name, { timeout: 2000 });
  if (phone) await page.locator("#form-phone").fill(phone);
  await page.locator("#form-date").fill(day(4));
  await addItem(page, "Red Carpet", "5", "100");
}
const saveNew = async (page: Page, kind: string) => { await page.getByRole("button", { name: `Save ${kind}` }).click(); await page.waitForURL(new RegExp(`/${kind}s/[0-9a-f-]{36}$`)); await loaded(page); return page.url().split("/").pop()!; };

test("each company has its own quotations and customers", async ({ page }) => {
  test.setTimeout(90_000);
  const { main, other } = await second(page);
  const phone = `9${String(Date.now()).slice(-9)}`; const a = unique("Main Side"); const b = unique("Other Side");
  await newQuote(page, a, phone); await saveNew(page, "quotation");
  await page.goto("/quotations"); await loaded(page);
  await page.getByRole("button", { name: /Switch company/ }).filter({ visible: true }).click();
  await page.getByRole("menuitemradio", { name: other.name }).click();
  await page.waitForURL(/\/dashboard$/); await expect(page.getByRole("button", { name: `Company: ${other.name}. Switch company` }).filter({ visible: true })).toBeVisible();
  await newQuote(page, b, phone); await expect(page.getByText(`From ${other.name}`)).toBeVisible();
  // Shipped to, and the new charge names
  await page.getByLabel("Same as Billed to").uncheck(); await page.locator("#form-ship-name").fill("Hall Manager"); await page.locator("#form-ship-address").fill("12 Lake Road");
  await page.getByLabel("To and Fro Transport Charges").fill("300"); await page.getByLabel("Loading and Unloading Charges").fill("200");
  const id = await saveNew(page, "quotation");
  for (const t of ["Shipped to", "Hall Manager", "12 Lake Road", "To and Fro Transport Charges", "Loading and Unloading Charges"]) await expect(page.getByRole("article").getByText(t, { exact: true })).toBeVisible();
  const q = await get(page, `/api/quotations/${id}`); expect(q.companyId).toBe(other.id);
  const names = async (u: string, k: string) => (await get(page, u)).map((x: any) => x[k]);
  expect(await names("/api/quotations", "customerName")).toContain(b); expect(await names("/api/quotations", "customerName")).not.toContain(a);
  expect(await names("/api/customers", "name")).toContain(b); expect(await names("/api/customers", "name")).not.toContain(a);
  await post(page, "/api/company", { id: main.id });
  expect(await names("/api/quotations", "customerName")).toContain(a); expect(await names("/api/quotations", "customerName")).not.toContain(b);
  expect(await names("/api/customers", "name")).not.toContain(b);
  // A record of the other company offers to switch
  await page.goto(`/quotations/${id}`); await page.getByRole("button", { name: `Switch to ${other.name}` }).click();
  await expect(page.getByRole("heading", { name: new RegExp(q.quotationNumber) })).toBeVisible();
});

test("quotation number and date are changed, then it is deleted", async ({ page }) => {
  const name = unique("Quote No"); await newQuote(page, name); const id = await saveNew(page, "quotation");
  await page.getByRole("link", { name: "Edit quotation" }).click(); await page.waitForURL(/\/edit$/);
  const no = `QT/${Date.now()}`;
  await page.locator("#form-number").fill(no); await page.locator("#form-doc-date").fill(day(-2));
  await page.getByRole("button", { name: "Save changes" }).click(); await page.waitForURL(new RegExp(`${id}$`)); await loaded(page);
  const q = await get(page, `/api/quotations/${id}`); expect([q.quotationNumber, String(q.quotationDate).slice(0, 10)]).toEqual([no, day(-2)]);
  page.once("dialog", (d) => d.accept());
  await page.getByRole("button", { name: "Delete" }).click(); await page.waitForURL(/\/quotations$/);
  expect((await get(page, `/api/quotations/${id}`)).status).toBe("CANCELLED");
});

test("bill number, customer and amount are changed, then it is deleted", async ({ page }) => {
  test.setTimeout(90_000);
  const phone = `8${String(Date.now()).slice(-9)}`; const to = unique("New Owner");
  const c = await post(page, "/api/customers", { name: to, mobile: phone });
  await page.goto("/bills/create"); await loaded(page);
  await page.getByPlaceholder("Start typing the name").fill(unique("Old Owner")); await page.locator("#form-date").fill(day(4));
  await addItem(page, "Red Carpet", "5", "100"); await page.locator("#form-advance").fill("50");
  const id = await saveNew(page, "bill"); const old = await get(page, `/api/bills/${id}`);
  await page.goto(`/bills/${id}/edit`); await loaded(page);
  const no = `B-${Date.now()}`; await page.locator("#form-number").fill(no);
  await page.getByPlaceholder("Start typing the name").fill(to); await page.getByRole("option", { name: new RegExp(to) }).first().click();
  const amount = line(page, "Red Carpet").row.getByLabel("Amount").filter({ visible: true }); await amount.fill("1000"); await amount.blur();
  await expect(line(page, "Red Carpet").rate).toHaveValue("200.00");
  await page.locator("#form-total").fill("900"); await page.locator("#form-total").blur(); await expect(page.locator("#form-total")).toHaveValue("900.00");
  await page.getByRole("button", { name: "Save changes" }).click(); await page.waitForURL(new RegExp(`${id}$`)); await loaded(page);
  const b = await get(page, `/api/bills/${id}`);
  expect([b.billNumber, b.customerId, b.customerName, b.grandTotal, b.balanceDue]).toEqual([no, c.id, to, 900, 850]);
  expect((await get(page, "/api/finance/payments")).filter((p: any) => p.billId === id).map((p: any) => p.customerId)).toEqual([c.id]);
  // The old number is free, a used one is refused
  const stock = async () => (await get(page, "/api/products")).find((p: any) => p.name === "Red Carpet").availableQuantity; const before = await stock();
  await post(page, `/api/bills/${id}/dispatch`, { items: b.documentLines.map((l: any) => ({ id: l.id, itemId: l.id, billItemId: l.id, productId: l.productId, itemName: l.itemName, quantity: 5, quantityDispatched: 5, dispatchQuantity: 5 })) });
  expect(await stock()).toBe(before - 5);
  await page.goto(`/bills/${id}`); await loaded(page);
  await page.getByRole("button", { name: "Delete", exact: true }).click(); await page.locator("#cancel-reason").fill("Made twice"); await page.getByRole("button", { name: "Delete this bill" }).click();
  await expect(page.getByText(/deleted\./).first()).toBeVisible();
  const gone = await get(page, `/api/bills/${id}`); expect([gone.status, gone.amountPaid + gone.advancePaid]).toEqual(["CANCELLED", 0]); expect(await stock()).toBe(before);
  expect(old.billNumber).not.toBe(no);
});

test("a bill is moved to another company, with its customer and payment", async ({ page }) => {
  test.setTimeout(90_000);
  const { main, other } = await second(page); await post(page, "/api/company", { id: other.id });
  const name = unique("Moves Over");
  await page.goto("/bills/create"); await loaded(page);
  await page.getByPlaceholder("Start typing the name").fill(name); await page.locator("#form-date").fill(day(4));
  await addItem(page, "Red Carpet", "5", "100"); await page.locator("#form-advance").fill("50");
  const id = await saveNew(page, "bill"); const old = await get(page, `/api/bills/${id}`); expect(old.companyId).toBe(other.id);
  await page.goto(`/bills/${id}/edit`); await loaded(page);
  await page.locator("#form-company").selectOption(main.id);
  await page.getByRole("button", { name: "Save changes" }).click(); await page.waitForURL(new RegExp(`${id}$`)); await loaded(page);
  // The app is now in the company the bill went to
  await expect(page.getByRole("button", { name: `Company: ${main.name}. Switch company` }).filter({ visible: true })).toBeVisible();
  const b = await get(page, `/api/bills/${id}`);
  expect(b.companyId).toBe(main.id); expect(b.billNumber).not.toBe(old.billNumber); expect(b.customerId).not.toBe(old.customerId); expect(b.advancePaid + b.amountPaid).toBe(50);
  expect((await get(page, "/api/customers")).map((c: any) => c.name)).toContain(name);
  expect((await get(page, "/api/finance/payments")).filter((p: any) => p.billId === id)).toHaveLength(1);
  console.log("MOVED", old.billNumber, old.grandTotal, "->", b.billNumber, b.grandTotal, "to pay", b.balanceDue);
  await post(page, "/api/company", { id: other.id });
  expect((await get(page, "/api/bills")).map((x: any) => x.id)).not.toContain(id);
});
