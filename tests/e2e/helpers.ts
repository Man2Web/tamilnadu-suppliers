import { expect, type Locator, type Page } from "@playwright/test";
import fs from "node:fs";
import path from "node:path";

export const CACHE = path.resolve(__dirname, "../../node_modules/.cache/e2e");
export const ids = () => JSON.parse(fs.readFileSync(path.join(CACHE, "ids.json"), "utf8"));
export const day = (n = 0) => new Date(Date.now() + 5.5 * 3600_000 + n * 86400_000).toISOString().slice(0, 10);

let counter = 0;
/** A name nobody else in this run uses. */
export const unique = (word: string) => `${word} ${process.pid.toString(36)}${Date.now().toString(36).slice(-5)}${counter++}`;

/** Two presses so fast that the screen has no time to switch the button off: the worst double press there is. */
export async function pressTwice(button: Locator) {
  await expect(button).toBeEnabled();
  await button.scrollIntoViewIfNeeded();
  await button.evaluate((b: HTMLElement) => {
    b.click();
    b.click();
  });
}

/** The box that belongs to a label, also where the label is only words above it. */
export function field(scope: Page | Locator, label: string | RegExp): Locator {
  const l = scope.locator("label", { hasText: label }).first();
  return l.locator("xpath=(self::label//*[self::input or self::select or self::textarea] | self::label/following::*[self::input or self::select or self::textarea])[1]");
}

/** Types into a box the way a person does: one tap, then the keys, with nothing cleared first. */
export async function typeInto(box: Locator, text: string) {
  await box.scrollIntoViewIfNeeded();
  await box.click();
  await box.page().keyboard.type(text);
}

/** Opens a "choose" box (full screen list on phones and tablets, drop-down on computers) and chooses one. */
export async function pick(page: Page, box: Locator, words: string, search = words) {
  await box.click();
  const list = page.getByRole("listbox").last();
  await expect(list).toBeVisible();
  const find = page.getByRole("searchbox").last();
  if (await find.isVisible().catch(() => false)) await find.fill(search);
  await list.getByRole("option", { name: words }).first().click();
  await expect(list).toBeHidden();
}

export async function api<T = any>(page: Page, url: string): Promise<T> {
  const r = await page.request.get(url);
  expect(r.status(), url).toBe(200);
  return r.json();
}

/** Lists come back bare or inside { bills: [...] } etc. */
export const rows = (d: any): any[] => (Array.isArray(d) ? d : (Object.values(d).find(Array.isArray) as any[]) || []);

export const getBill = async (page: Page, id: string) => {
  const d = await api(page, `/api/bills/${id}`);
  return d.bill || d;
};

// Safari (WebKit) reports requests it stops itself, because the next page is opened, as errors. Nothing is wrong then.
const LEFT_THE_PAGE = /Load failed|due to access control checks|favicon|Failed to load resource/;

/** Everything that went wrong in the browser while a test ran. */
export function watch(page: Page) {
  const errors: string[] = [];
  page.on("pageerror", (e) => {
    if (!LEFT_THE_PAGE.test(e.message)) errors.push("crash: " + e.message.slice(0, 200));
  });
  page.on("response", (r) => {
    if (r.status() >= 500) errors.push(`server error ${r.status()} ${r.request().method()} ${new URL(r.url()).pathname}`);
  });
  page.on("console", (m) => {
    if (m.type() === "error" && !LEFT_THE_PAGE.test(m.text())) errors.push("console: " + m.text().slice(0, 200));
  });
  return errors;
}

export async function loaded(page: Page) {
  await page.waitForFunction(() => {
    const m = document.querySelector("main") as HTMLElement | null;
    return !!m && m.innerText.trim().length > 25 && !/Loading[^\n]{0,30}(…|\.\.\.)/.test(m.innerText);
  });
}

/** The kept sign-in of one of the test people. */
export const state = (who: "owner" | "staff" | "accounts") => path.join(__dirname, "../../node_modules/.cache/e2e", `${who}.json`);

/** A bill made quickly, to work on. */
export async function makeBill(page: Page, customerName: string, extra: Record<string, unknown> = {}, quantity = 10, unitPrice = 100) {
  const product = rows(await api(page, "/api/products")).find((p: any) => p.name === "Red Carpet");
  const r = await page.request.post("/api/bills", {
    data: {
      companyId: ids().company, customerName, supplyState: "Tamil Nadu", billDate: day(), rentalStartDate: day(), rentalEndDate: day(),
      documentLines: [{ entryType: "product", productId: product.id, itemName: product.name, quantity, unitPrice, days: 1, amount: quantity * unitPrice, position: 1 }],
      ...extra,
    },
  });
  expect(r.status(), await r.text()).toBeLessThan(300);
  return (await r.json()).id as string;
}

/** The boxes of one item line on the New / Edit form of bills and quotations. n: which line, when the item is there twice. */
export function line(page: Page, item: string, n = 0) {
  const row = page.locator("[data-line]").filter({ has: page.getByRole("combobox", { name: "Item" }).filter({ hasText: item }) }).nth(n);
  return {
    row,
    item: row.getByRole("combobox", { name: "Item" }),
    size: row.getByLabel("Size", { exact: true }),
    qty: row.getByLabel("Quantity", { exact: true }),
    days: row.getByLabel("Days", { exact: true }),
    rate: row.getByLabel("Rate", { exact: true }),
    remove: row.getByRole("button", { name: "Remove line" }),
  };
}

/** Adds an item in the empty line at the end, the way staff do it. */
export async function addItem(page: Page, item: string, quantity?: string, rate?: string) {
  await pick(page, page.getByRole("combobox", { name: "Item" }).last(), item);
  const added = line(page, item, (await page.locator("[data-line]").filter({ has: page.getByRole("combobox", { name: "Item" }).filter({ hasText: item }) }).count()) - 1);
  if (quantity) await added.qty.fill(quantity);
  if (rate) await added.rate.fill(rate);
  return added;
}

/** Opens a saved bill to change it. */
export async function openEdit(page: Page, id: string) {
  await page.goto(`/bills/${id}`);
  await loaded(page);
  await page.getByRole("link", { name: "Edit bill", exact: true }).click();
  await page.waitForURL(`**/bills/${id}/edit`);
  await expect(page.getByRole("button", { name: "Save changes" })).toBeVisible();
}

/** Saves the opened bill (pressed twice) and waits until the bill page is back with what was saved. */
export async function saveEdit(page: Page, id: string) {
  await pressTwice(page.getByRole("button", { name: "Save changes" }));
  await page.waitForURL((u) => u.pathname === `/bills/${id}`);
  await expect(page.getByText(/^Bill saved\./)).toBeVisible();
}
