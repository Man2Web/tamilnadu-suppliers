import { expect, test } from "@playwright/test";
import fs from "node:fs";
import path from "node:path";

// Every screen, on every device: opens without an error, nothing slides sideways, nothing is cut or too small to press.
const CACHE = path.resolve(__dirname, "../../node_modules/.cache/e2e");
const ids = () => JSON.parse(fs.readFileSync(path.join(CACHE, "ids.json"), "utf8"));
const SHOTS = path.join(CACHE, "shots");

export const OWNER_SCREENS: [string, string | ((i: any) => string)][] = [
  ["home", "/dashboard"], ["search", "/search"], ["products", "/inventory/products"], ["stock-entry", "/inventory/stock-entry"], ["stock-count", "/inventory/stock-count"],
  ["stock-availability", "/inventory/availability"], ["stock-import", "/inventory/import"], ["shortages", "/shortages"], ["customers", "/customers"], ["statement", (i) => `/customers/${i.customer}/statement`], ["customer-rates", "/customers/rates"],
  ["quotations", "/quotations"], ["quotation-new", "/quotations/create"], ["quotation", (i) => `/quotations/${i.quote}`], ["quotation-ok", (i) => `/quotations/${i.quoteOk}?make=1`], ["orders", "/orders"],
  ["bills", "/bills"], ["bill-new", "/bills/create"], ["bill-booked", (i) => `/bills/${i.booked}`], ["bill-out", (i) => `/bills/${i.out}`], ["bill-part-sent", (i) => `/bills/${i.part}`], ["bill-back", (i) => `/bills/${i.back}`], ["bill-cancelled", (i) => `/bills/${i.cancelled}`],
  ["deliveries-due", "/alerts"], ["bills-out", "/bills?show=out"], ["bills-all", "/bills?show=all"], ["bill-goods", (i) => `/bills/${i.out}#returns`], ["bill-payments", (i) => `/bills/${i.out}#payments`], ["bill-more", (i) => `/bills/${i.out}#more-options`], ["bill-edit", (i) => `/bills/${i.out}/edit`], ["quotation-edit", (i) => `/quotations/${i.quote}/edit`], ["take-payment", "/finance/payments"], ["payments-received", "/finance/received"], ["money-to-collect", "/bills/pending"], ["finished", "/bills/finished"], ["cancelled", "/bills/cancelled"], ["attachments", "/bills/attachments"],
  ["vendors", "/vendors"], ["purchases", "/purchases"], ["payments-made", "/purchases/payments"], ["expenses", "/expenses"], ["banking", "/banking"], ["bank-account", (i) => (i.account ? `/banking/${i.account}` : "/banking")],
  ["gst-search", "/gst-search"], ["eway-bills", "/eway-bills"], ["item", (i) => `/inventory/products/${i.products[0].id}`], ["report-bills", "/reports/bills"], ["report-stock", "/reports/stock"], ["report-stock-out", "/reports/stock?show=out"], ["report-stock-most", "/reports/stock?show=most"], ["report-stock-damaged", "/reports/stock?show=damaged"], ["import-records", "/records/import"],
  ["reports", "/reports"], ["report-gst", "/reports/gst"], ["report-pl", "/reports/profit-loss"], ["report-bs", "/reports/balance-sheet"], ["report-tds", "/reports/tds"], ["overview", "/overview"],
  ["users", "/admin/users"], ["user-new", "/accounts/new"], ["user-edit", (i) => `/accounts/${i.user}/edit`], ["sessions", "/admin/sessions"], ["companies", "/companies"], ["company-new", "/companies/new"], ["company-edit", (i) => `/companies/${i.company}/edit`], ["years", "/settings/financial-years"], ["shortcuts", "/settings/shortcuts"], ["my-account", "/my-account"], ["change-password", "/change-password"],
  ["gate-passes", "/operations/gate-passes"], ["returns", "/operations/returns"],
];

/** What a person would call broken on this screen. */
export const measure = (touch: boolean) => {
  const W = document.documentElement.clientWidth, bad: string[] = [];
  const vis = (e: Element) => { const r = e.getBoundingClientRect(), s = getComputedStyle(e); return r.width > 0 && r.height > 0 && s.visibility !== "hidden" && s.opacity !== "0" && !e.closest(".sr-only") && !(e.closest("details:not([open])") && !e.closest("summary")) && !(e as any).disabled; };
  const scrolls = (e: Element) => { for (let p = e.parentElement; p; p = p.parentElement) { const o = getComputedStyle(p).overflowX; if ((o === "auto" || o === "scroll") && p.scrollWidth > p.clientWidth && p.tagName !== "MAIN" && p !== document.documentElement && p !== document.body) return true; } return false; };
  const nm = (e: Element) => `${e.tagName.toLowerCase()} "${(e.getAttribute("aria-label") || (e as HTMLElement).innerText || (e as HTMLInputElement).placeholder || "").trim().replace(/\s+/g, " ").slice(0, 30)}"`;
  const main = document.querySelector("main") as HTMLElement | null;
  if (document.documentElement.scrollWidth > W + 1) bad.push(`page slides sideways ${document.documentElement.scrollWidth} > ${W}`);
  if (main && main.scrollWidth > main.clientWidth + 1) bad.push(`content slides sideways ${main.scrollWidth} > ${main.clientWidth}`);
  for (const e of Array.from((main || document.body).querySelectorAll("*")).filter((e) => vis(e) && !scrolls(e) && (e.getBoundingClientRect().right > W + 1 || e.getBoundingClientRect().left < -1)).slice(0, 4)) bad.push(`outside the screen: ${nm(e)}`);
  // Side scrolling tables hide columns on a phone: the buttons in them must still be reachable without guessing
  for (const e of Array.from(document.querySelectorAll("button,a,th,label")).filter((e) => vis(e) && e.scrollWidth > e.clientWidth + 2 && e.clientWidth > 0 && getComputedStyle(e).display !== "inline" && !e.querySelector(".truncate") && !String(e.className).includes("truncate")).slice(0, 4)) bad.push(`words cut: ${nm(e)}`);
  // Words that run under a neighbour, like a total going behind the button next to it
  const bar = (e: Element | null) => { for (; e; e = e.parentElement) if (/fixed|sticky/.test(getComputedStyle(e).position)) return e; return null; };
  const clipped = (e: Element | null, x: number) => { for (; e; e = e.parentElement) if (getComputedStyle(e).overflowX !== "visible" && e.getBoundingClientRect().right < x + 1) return true; return false; };
  for (const e of Array.from(document.querySelectorAll("span,p,dd,dt,strong,b,h1,h2,h3")).filter((e) => vis(e) && !e.children.length && (e.textContent || "").trim())) {
    const range = document.createRange(); range.selectNodeContents(e);
    const r = range.getBoundingClientRect(), x = r.right - 3, y = r.top + r.height / 2;
    if (r.width < 8 || x >= innerWidth || y < 0 || y >= innerHeight || clipped(e, x)) continue;
    const top = document.elementFromPoint(x, y);
    const seen = (t: Element) => !!(t as HTMLElement).innerText?.trim() || !/rgba\(0, 0, 0, 0\)|transparent/.test(getComputedStyle(t).backgroundColor);
    if (top && !e.contains(top) && !top.contains(e) && seen(top) && bar(top) === bar(e)) bad.push(`words covered: "${(e.textContent || "").trim().slice(0, 30)}" by ${nm(top)}`);
  }
  // A list or a table must fit the screen: nobody should have to slide it to find a column or a button
  for (const t of Array.from(document.querySelectorAll("table")).filter(vis)) { for (let p = t.parentElement; p && p.tagName !== "MAIN"; p = p.parentElement) if (/(auto|scroll)/.test(getComputedStyle(p).overflowX) && p.scrollWidth > p.clientWidth + 2) { bad.push(`list slides sideways ${p.scrollWidth} > ${p.clientWidth}: ${(t.querySelector("thead") as HTMLElement | null)?.innerText.replace(/\s+/g, " ").slice(0, 60)}`); break; } }
  // A button's words stay on one line where there is room for it
  if (W >= 768) for (const e of Array.from(document.querySelectorAll("main button, main a")).filter((e) => vis(e) && e.querySelector(":scope > svg") && !e.querySelector("div,p,br") && !(e as HTMLElement).innerText.trim().includes("\n"))) { const lines = new Set<number>(), w = document.createTreeWalker(e, NodeFilter.SHOW_TEXT); let first: number | null = null; for (let n = w.nextNode(); n; n = w.nextNode()) { const r = document.createRange(); r.selectNodeContents(n); for (const x of Array.from(r.getClientRects())) if (x.width > 2) { first ??= x.top; lines.add(Math.round((x.top - first) / 14)); } } if (lines.size > 1 && (e as HTMLElement).innerText.trim().length < 26) bad.push(`button on two lines: ${nm(e)}`); }
  if (touch) {
    if (W < 768) for (const e of Array.from(document.querySelectorAll('input:not([type=checkbox]):not([type=radio]),select,textarea')).filter((e) => vis(e) && parseFloat(getComputedStyle(e).fontSize) < 16).slice(0, 3)) bad.push(`iPhone zooms in on: ${nm(e)}`);
    for (const e of Array.from(document.querySelectorAll('main button, main a, main select, main input:not([type=checkbox]):not([type=radio]):not([type=file]), header button, header a, nav a, nav button')).filter((e) => { if (!vis(e) || getComputedStyle(e).display === "inline") return false; const r = e.getBoundingClientRect(); return r.height < 32 || r.width < 28; }).slice(0, 6)) { const r = e.getBoundingClientRect(); bad.push(`too small to press ${Math.round(r.width)}x${Math.round(r.height)}: ${nm(e)}`); }
  }
  return bad;
};

/** At the very end of the page, is the last button, box or line of words behind the bar at the bottom? */
export const lastThingHidden = async () => {
  for (let i = 0, still = 0; i < 25 && still < 2; i++) {
    const before = document.documentElement.scrollHeight;
    window.scrollTo(0, before);
    await new Promise((r) => setTimeout(r, 100));
    still = document.documentElement.scrollHeight === before && Math.ceil(scrollY + innerHeight) >= before - 1 ? still + 1 : 0;
  }
  const ownBox = (e: Element) => { for (let p = e.parentElement; p && p !== document.body; p = p.parentElement) if (/(auto|scroll)/.test(getComputedStyle(p).overflowY) && p.scrollHeight > p.clientHeight + 2) return true; return false; };
  const bars = Array.from(document.querySelectorAll("nav,div,footer")).filter((e) => { const s = getComputedStyle(e), r = e.getBoundingClientRect(); return s.position === "fixed" && s.visibility !== "hidden" && r.height > 0 && r.height < innerHeight / 2 && r.width > innerWidth / 2 && Math.abs(r.bottom - innerHeight) < 2; });
  const top = Math.min(innerHeight, ...bars.map((b) => b.getBoundingClientRect().top));
  const last = Array.from(document.querySelectorAll("main button, main a, main input, main td, main p, main li")).filter((e) => { const r = e.getBoundingClientRect(); return r.height > 0 && r.width > 0 && !bars.some((b) => b.contains(e)) && !ownBox(e) && !e.closest(".sr-only, .fixed") && !(e.closest("details:not([open])") && !e.closest("summary")); }).map((e) => ({ e, b: e.getBoundingClientRect().bottom })).sort((a, b) => b.b - a.b)[0];
  return last && last.b > top + 1 ? [`hidden behind the bottom bar: ${last.e.tagName.toLowerCase()} "${(last.e as HTMLElement).innerText?.trim().slice(0, 30)}" ${Math.round(last.b)} > ${Math.round(top)}`] : [];
};

for (const [name, to] of OWNER_SCREENS) {
  test(`screen ${name}`, async ({ page, isMobile }, info) => {
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push("crash: " + e.message.slice(0, 200)));
    page.on("console", (m) => { if (m.type() === "error" && !/favicon|Failed to load resource/.test(m.text())) errors.push("console: " + m.text().slice(0, 200)); });
    page.on("response", (r) => { if (r.status() >= 500) errors.push(`server error ${r.status()} ${new URL(r.url()).pathname}`); });
    const url = typeof to === "string" ? to : to(ids());
    const res = await page.goto(url);
    expect(res?.status(), url).toBeLessThan(400);
    await page.waitForFunction(() => { const m = document.querySelector("main"); return !!m && m.innerText.trim().length > 25 && !/^\s*(Loading|Please wait)/.test(m.innerText) && !/Loading[^\n]{0,30}(…|\.\.\.)/.test(m.innerText); }, null, { timeout: 12_000 }).catch(() => errors.push("still loading after 12 seconds"));
    await page.waitForTimeout(150);
    fs.mkdirSync(SHOTS, { recursive: true });
    await page.screenshot({ path: path.join(SHOTS, `${name}-${info.project.name}.png`), scale: "css" });
    const bad = await page.evaluate(measure, info.project.name !== "computer");
    // To the very end of the page: the last thing must not sit behind a bar at the bottom
    bad.push(...(await page.evaluate(lastThingHidden)));
    expect([...errors, ...bad], `${name} on ${info.project.name}`).toEqual([]);
  });
}
