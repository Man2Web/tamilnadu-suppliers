import { expect, test } from "@playwright/test";
import { loaded, state } from "./helpers";

// Counter staff and the accounts person: everything their own menu offers must work for them,
// and nothing on those pages may be refused or say "not allowed".
for (const who of ["staff", "accounts"] as const) {
  test(`${who}: every page in their menu works for them`, async ({ browser, baseURL }, info) => {
    test.setTimeout(240_000);
    const context = await browser.newContext({ ...info.project.use, baseURL, storageState: state(who) });
    const page = await context.newPage();
    const problems: string[] = [];
    let at = "";
    page.on("response", (r) => {
      if (r.url().includes("/api/") && r.status() >= 400) problems.push(`${at}: ${r.request().method()} ${new URL(r.url()).pathname} answered ${r.status()}`);
    });
    page.on("pageerror", (e) => {
      if (!/Load failed|access control checks/.test(e.message)) problems.push(`${at}: crash ${e.message.slice(0, 150)}`);
    });
    await page.goto("/dashboard");
    await loaded(page);
    // Open every group of the menu and collect its links
    const links = new Set<string>();
    const menu = page.locator("aside, nav, [role=dialog]");
    const more = page.getByRole("button", { name: /^(More|Menu)$/ }).first();
    if (await more.isVisible()) {
      await more.click();
      await expect(page.getByRole("dialog", { name: "Menu" }).locator("a").first()).toBeVisible();
    }
    // Last one first: an opened group leaves the list, and the ones after it would move up. (The phone menu is open in full.)
    else for (const b of (await menu.locator('button[aria-expanded="false"]').all()).reverse()) if (await b.isVisible()) await b.click().catch(() => {});
    for (const h of await menu.locator('a[href^="/"]').evaluateAll((a) => a.map((x) => x.getAttribute("href")!))) links.add(h);
    // The side menu has ten words: the other pages are the tabs inside each, and the list on Reports
    for (const h of [...links]) {
      await page.goto(h);
      await loaded(page);
      for (const t of await page.locator('nav[aria-label$=" pages"] a, nav[aria-label="Bills"] a, nav[aria-label="Quotations"] a, main section a[href^="/reports"]').evaluateAll((a) => a.map((x) => x.getAttribute("href")!))) links.add(t);
    }
    await page.goto("/dashboard");
    await loaded(page);
    // and every link and button-link the home page itself offers
    for (const h of await page.locator('main a[href^="/"]').evaluateAll((a) => a.map((x) => x.getAttribute("href")!))) links.add(h);
    expect(links.size, "the phone menu has the same pages as the computer menu").toBeGreaterThan(who === "accounts" ? 40 : 24);
    for (const h of links) {
      at = h;
      await page.goto(h);
      await loaded(page).catch(() => problems.push(`${h}: never finished loading`));
      // A "+" link opens the form and then tidies the address: leave only after that
      if (/[?&]new=/.test(h)) await page.waitForURL((u) => !u.searchParams.has("new"), { timeout: 5_000 }).catch(() => {});
      const text = await page.locator("main").innerText();
      const refused = text.match(/[^\n]*(not allowed|cannot (?:take|open|see|use)|no permission|only the owner|access denied|forbidden|something went wrong|could not (?:load|open))[^\n]*/i);
      if (refused) problems.push(`${h}: says "${refused[0].trim().slice(0, 140)}"`);
      const raw = text.match(/\b20\d\d-\d\d-\d\d\b/);
      if (raw) problems.push(`${h}: date written ${raw[0]}`);
      if (/\bNaN\b|undefined|\[object|Infinity|Invalid Date/.test(text)) problems.push(`${h}: shows ${text.match(/[^\n]*(NaN|undefined|\[object|Infinity|Invalid Date)[^\n]*/)![0].slice(0, 120)}`);
    }
    console.log(`${who}: ${links.size} pages\n  ` + [...links].join(" "));
    expect(problems).toEqual([]);
    await context.close();
  });
}
