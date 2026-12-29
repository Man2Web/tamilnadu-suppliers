import { expect, test, type Page } from "@playwright/test";
import { addItem, api, day, getBill, line, loaded, makeBill, unique, watch } from "./helpers";
// Working without the mouse, the number on a new form, the notes at the bottom, and A4 / A5 paper.
const saved = async (page: Page, kind: string) => {
  await page.waitForURL(new RegExp(`/${kind}s/[0-9a-f-]{36}$`));
  await loaded(page);
  return page.url().split("/").pop()!;
};
const onComputer = () => test.skip(test.info().project.name !== "computer", "keys are for computers");
/** Width and height of the first page of the PDF, in points */
async function paperOf(page: Page, url: string) {
  const r = await page.request.get(url);
  expect(r.status()).toBe(200);
  const m = /MediaBox \[0 0 ([\d.]+) ([\d.]+)\]/.exec((await r.body()).toString("latin1"))!;
  return [Math.round(Number(m[1])), Math.round(Number(m[2]))];
}
const A4 = [595, 842];
const A5 = [420, 595];

test("a whole bill with the keyboard only", async ({ page, context }) => {
  onComputer();
  test.setTimeout(90_000);
  const errors = watch(page);
  const k = page.keyboard;
  const name = unique("Keys Only");
  await page.goto("/dashboard");
  await loaded(page);
  await k.press("Control+b");
  await page.waitForURL("**/bills/create");
  await expect(page.getByPlaceholder("Start typing the name")).toBeFocused();
  await k.type(name);
  // Two items, then Enter with no item: on to the charges
  await page.getByRole("combobox", { name: "Item" }).last().focus();
  await k.type("red carpet");
  await k.press("Enter");
  await expect(line(page, "Red Carpet").qty).toBeFocused();
  await k.type("8");
  await k.press("Enter");
  await k.type("led par");
  await k.press("Enter");
  await expect(line(page, "LED Par Light").qty).toBeFocused();
  await k.type("2");
  // Up and down stay in the same box
  await k.press("ArrowUp");
  await expect(line(page, "Red Carpet").qty).toBeFocused();
  await k.press("ArrowDown");
  await expect(line(page, "LED Par Light").qty).toBeFocused();
  // Ctrl + D takes the item off
  await k.press("Control+d");
  await expect(line(page, "LED Par Light").row).toHaveCount(0);
  await expect(line(page, "Red Carpet").qty).toBeFocused();
  await expect(line(page, "Red Carpet").qty).toHaveValue("8");
  await k.press("Tab");
  await k.press("Tab");
  await expect(line(page, "Red Carpet").rate).toBeFocused();
  await k.type("100");
  await k.press("Enter");
  await expect(page.getByRole("listbox")).toBeVisible();
  await k.press("Enter");
  await expect(page.getByRole("listbox")).toBeHidden();
  await expect(page.locator("#form-transport")).toBeFocused();
  await k.type("300");
  await k.press("Enter");
  await expect(page.locator("#form-loading")).toBeFocused();
  await k.type("200");
  await k.press("Control+s"); // still in the box
  const id = await saved(page, "bill");
  const b = await getBill(page, id);
  expect([b.customerName, b.transportCharges, b.loadingCharges, b.documentLines.length]).toEqual([name, 300, 200, 1]);
  // Print, edit, back
  const print = context.waitForEvent("page");
  await k.press("Control+p");
  await (await print).close();
  await page.bringToFront();
  await k.press("Control+e");
  await page.waitForURL(`**/bills/${id}/edit`);
  await expect(page.getByRole("button", { name: "Save changes" })).toBeVisible();
  await k.press("Escape");
  await page.waitForURL(`**/bills/${id}`);
  await loaded(page);
  // Left and right: the tabs of the bill
  await k.press("ArrowRight");
  await expect(page.getByRole("tab", { selected: true })).not.toHaveText(/^Bill/);
  await k.press("ArrowLeft");
  await expect(page.locator("#part-bill")).toBeVisible();
  await k.press("Escape");
  await page.waitForURL(/\/bills(\?.*)?$/);
  // The list: type to search, down, Enter
  await loaded(page);
  await k.type(name);
  await expect(page.getByPlaceholder("Bill no., customer, phone or hall")).toHaveValue(name);
  await expect(page.locator("main tbody tr")).toHaveCount(1);
  await k.press("ArrowDown");
  await k.press("Enter");
  await page.waitForURL(`**/bills/${id}`);
  expect(errors).toEqual([]);
});

test("menu numbers, list of keys, pop-ups and the list arrows", async ({ page }) => {
  onComputer();
  test.setTimeout(90_000);
  const k = page.keyboard;
  await makeBill(page, unique("Arrow One"));
  await makeBill(page, unique("Arrow Two"));
  await page.goto("/dashboard");
  await loaded(page);
  await k.press("Alt+Digit3");
  await page.waitForURL("**/bills");
  await loaded(page);
  const on = () => page.evaluate(() => Array.from(document.querySelectorAll("main tbody > tr")).indexOf(document.activeElement?.closest("tr") as HTMLTableRowElement));
  await k.press("ArrowDown");
  expect(await on()).toBe(0);
  await k.press("ArrowDown");
  expect(await on()).toBe(1);
  await k.press("ArrowUp");
  await k.press("ArrowUp");
  await expect(page.getByPlaceholder("Bill no., customer, phone or hall")).toBeFocused();
  // ? shows the keys, Esc closes only that
  await k.press("Escape");
  await k.press("Shift+?");
  await expect(page.getByRole("dialog", { name: "Keyboard keys" })).toBeVisible();
  await k.press("Alt+Digit2"); // a pop-up is open: the page behind stays
  await k.press("Escape");
  await expect(page.getByRole("dialog")).toBeHidden();
  await expect(page).toHaveURL(/\/bills$/);
  // A pop-up with a form: Enter box by box, Esc closes, Ctrl + S saves
  await page.goto("/customers");
  await loaded(page);
  await page.getByRole("button", { name: "Add customer" }).first().click();
  const box = page.locator(".fixed.inset-0").last();
  await expect(box).toBeVisible();
  await k.press("Escape");
  await expect(page.locator(".fixed.inset-0")).toHaveCount(0);
  await expect(page).toHaveURL(/\/customers$/);
  await page.getByRole("button", { name: "Add customer" }).first().click();
  const name = unique("Typed Customer");
  await box.locator("input").first().click();
  await k.type(name);
  await k.press("Enter");
  await expect(box.locator("input").first()).not.toBeFocused();
  await expect(box).toBeVisible();
  await k.press("Control+s");
  await expect(page.locator(".fixed.inset-0")).toHaveCount(0);
  expect((await api(page, "/api/customers")).map((c: any) => c.name)).toContain(name);
});

test("Esc never presses the button that cancels a bill", async ({ page }) => {
  onComputer();
  const id = await makeBill(page, unique("Esc Safe"));
  await page.goto(`/bills/${id}`);
  await loaded(page);
  await page.getByRole("button", { name: "Delete", exact: true }).click();
  await expect(page.locator("#cancel-bill-title")).toBeVisible();
  await page.locator("#cancel-reason").fill("test");
  await page.keyboard.press("Control+s");
  await page.waitForTimeout(400);
  await expect(page.locator("#cancel-bill-title")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.locator("#cancel-bill-title")).toBeHidden();
  expect((await getBill(page, id)).status).not.toBe("CANCELLED");
});

for (const kind of ["quotation", "bill"] as const) {
  test(`number and notes on a new ${kind}, then changed`, async ({ page }) => {
    test.setTimeout(90_000);
    await page.goto(`/${kind}s/create`);
    await loaded(page);
    const number = page.locator("#form-number");
    await expect(number).not.toHaveValue("");
    const next = await number.inputValue();
    // Emptied and left: the next number comes back. Typed over: that one is used
    await number.fill("");
    await number.blur();
    await expect(number).toHaveValue(next);
    const typed = `N/${Date.now()}`;
    await number.fill(typed);
    await page.getByPlaceholder("Start typing the name").fill(unique("Notes"));
    await page.locator("#form-date").fill(day(3));
    await addItem(page, "Red Carpet", "5", "100");
    await expect(page.getByText(/labou?r/i)).toHaveCount(0);
    const foot = page.locator("#form-foot");
    await expect(foot).toHaveValue("");
    const terms = page.locator("#form-terms");
    await expect(terms).toHaveValue(kind === "bill" ? /Vellore Jurisdiction/ : /valid for 7 days/);
    await foot.fill("Return the goods next morning\nBroken items are charged");
    await page.getByRole("button", { name: `Save ${kind}` }).click();
    const id = await saved(page, kind);
    const doc = await api(page, `/api/${kind}s/${id}`);
    expect([doc.billNumber || doc.quotationNumber, doc.footNotes]).toEqual([typed, "Return the goods next morning\nBroken items are charged"]);
    expect(doc.footTerms).toBeNull();
    await expect(page.getByRole("article").getByText("Return the goods next morning")).toBeVisible();
    const parts = async () => (await page.getByRole("article").getByRole("heading", { level: 3 }).allTextContents()).filter((t) => /^(Notes|Bank Details|Terms and Conditions)$/.test(t));
    expect((await parts()).filter((t) => t !== "Bank Details")).toEqual(["Notes", "Terms and Conditions"]);
    // The number shown before was only looked at: it is still free
    // (unless a test running at the same time made a record with it)
    const now = (await api(page, `/api/company/next-number?kind=${kind}&companyId=${doc.companyId}&date=${day()}`)).number;
    if (now !== next) expect((await api(page, `/api/${kind}s`)).map((d: any) => d.billNumber || d.quotationNumber)).toContain(next);
    await page.goto(`/${kind}s/${id}/edit`);
    await loaded(page);
    await foot.fill("Only this note");
    await page.getByRole("button", { name: "Save changes" }).click();
    await saved(page, kind);
    expect((await api(page, `/api/${kind}s/${id}`)).footNotes).toBe("Only this note");
    // Notes emptied: the heading goes too. Terms typed for this one only
    await page.goto(`/${kind}s/${id}/edit`);
    await loaded(page);
    await foot.fill("");
    await terms.fill("Pay before the function");
    await page.getByRole("button", { name: "Save changes" }).click();
    await saved(page, kind);
    const last = await api(page, `/api/${kind}s/${id}`);
    expect([last.footNotes, last.footTerms]).toEqual(["", "Pay before the function"]);
    await expect(page.getByRole("article").getByText("Pay before the function")).toBeVisible();
    expect((await parts()).filter((t) => t !== "Bank Details")).toEqual(["Terms and Conditions"]);
  });
}

test("A4 or A5 for a company without GST, always A4 with GST", async ({ page }) => {
  test.setTimeout(90_000);
  const all = await api(page, "/api/companies");
  const plain = all.find((c: any) => c.gstType === "NON_GST" || !c.gstin);
  const gst = all.find((c: any) => c.gstin && c.gstType !== "NON_GST");
  expect(plain && gst).toBeTruthy();
  const a = await makeBill(page, unique("Half Sheet"), { companyId: plain.id });
  const b = await makeBill(page, unique("Full Sheet"), { companyId: gst.id });
  const pdf = (id: string) => `/api/documents/bill/${id}/pdf`;
  expect(await paperOf(page, pdf(a))).toEqual(A4);
  await page.request.post("/api/company", { data: { id: plain.id } });
  await page.goto(`/bills/${a}`);
  await loaded(page);
  await page.getByRole("radio", { name: "A5 half sheet" }).click();
  await expect(page.getByRole("radio", { name: "A5 half sheet" })).toBeChecked();
  expect(await paperOf(page, pdf(a))).toEqual(A5);
  expect(await paperOf(page, `${pdf(a)}?share=1`)).toEqual(A5);
  // Kept for the next bill too
  await page.reload();
  await loaded(page);
  await expect(page.getByRole("radio", { name: "A5 half sheet" })).toBeChecked();
  expect(await paperOf(page, pdf(b))).toEqual(A4);
  await page.request.post("/api/company", { data: { id: gst.id } });
  await page.goto(`/bills/${b}`);
  await loaded(page);
  await expect(page.getByRole("radiogroup", { name: "Paper size" })).toHaveCount(0);
});
