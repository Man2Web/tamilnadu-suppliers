// Quotation "Date" only (no To date) + own keyboard shortcuts. Throwaway copy tns_quote_keys only.
if (!String(process.env.DATABASE_URL).endsWith("/tns_quote_keys")) { console.log("REFUSING: not the test copy"); process.exit(2); }

import store from "@/lib/db/store";
import { longestLineDays, quoteEndDate, quoteDateSummary, followsDateAndDays } from "@/lib/calculations/quoteDates";
import { checkShortcuts, keyProblem, DEFAULT_SHORTCUTS, freeKeys, effectiveShortcuts } from "@/lib/shortcuts";
import { shortcutTargets } from "@/components/layout/menuLinks";
import { getUserShortcuts, saveUserShortcuts } from "@/lib/db/shortcutsStore";
import { generateQuotationPDF } from "@/lib/pdf/generator";
import { createSessionToken, SESSION_COOKIE_NAME } from "@/lib/auth/session";
import { BILLING_PRESET_PERMISSIONS, checkUserPermission } from "@/lib/types/permissions";
import * as shortcutsRoute from "@/app/api/shortcuts/route";
import * as quotesRoute from "@/app/api/quotations/route";
import * as quoteRoute from "@/app/api/quotations/[id]/route";

let fails = 0;
const check = (name: string, ok: boolean, extra = "") => { if (!ok) fails++; console.log(`${ok ? "PASS" : "FAIL"} ${name} ${extra}`); };
const actor = { id: "test", name: "Test Owner", role: "SUPER_ADMIN" };
const err = async (f: () => Promise<any>) => { try { await f(); return ""; } catch (e) { return (e as Error).message; } };
const day = (d: string, n: number) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
const D = "2027-01-10"; // the quotation's Date
const dmy = (iso: string) => iso.replace(/(\d{4})-(\d{2})-(\d{2})/, "$3.$2.$1"); // dates as printed (18.11.2026)

/** PDF text without fonts: the raw page stream, enough to look for words. */
const pdfText = (doc: any) => String(doc.output()).replace(/\\([()])/g, "$1");

(async () => {
  try {
    // ------------------------------------------------------------------ pure date rules
    check("longest days skips notes", longestLineDays([{ days: 2 }, { days: 5 }, { entryType: "note", days: 99 }, { days: 3 }]) === 5);
    check("longest days: none -> 0", longestLineDays([{ entryType: "note", days: 0 }]) === 0);
    check("1 day ends same day", quoteEndDate("2026-12-21", 1) === "2026-12-21");
    check("3 days ends Date+2", quoteEndDate("2026-12-21", 3) === "2026-12-23");
    check("crosses the year", quoteEndDate("2026-12-30", 5) === "2027-01-03", quoteEndDate("2026-12-30", 5));
    const sNew = quoteDateSummary({ rentalStartDate: "2026-12-21", rentalEndDate: "2026-12-23", rentalDays: 3 });
    check("new quote prints Date", sNew.label === "Date" && sNew.text === "2026-12-21 (3 days)", JSON.stringify(sNew));
    const sOld = quoteDateSummary({ rentalStartDate: "2026-12-21", rentalEndDate: "2026-12-24", rentalDays: 3 });
    check("old quote keeps its range", sOld.label === "Rental Period" && sOld.text === "2026-12-21 to 2026-12-24 (3 days)", JSON.stringify(sOld));
    check("same-day old quote reads as Date", followsDateAndDays({ rentalStartDate: "2026-12-21", rentalEndDate: "2026-12-21", rentalDays: 1 }));

    // ------------------------------------------------------------------ pure shortcut rules
    const hrefs = ["/quotations/create", "/bills/create", "/inventory/stock-count"];
    const okList = checkShortcuts([{ key: "Q", href: "/quotations/create" }, { key: "k", href: "/inventory/stock-count" }], hrefs);
    check("valid list accepted (letter lower-cased)", okList.ok && okList.shortcuts[0].key === "q" && okList.shortcuts.length === 2, JSON.stringify(okList));
    const browser = checkShortcuts([{ key: "p", href: "/bills/create" }], hrefs);
    check("browser key P refused", !browser.ok && /browser's Print key/.test(browser.error), browser.error);
    check("C allowed (copy still works on selected text)", checkShortcuts([{ key: "c", href: "/bills/create" }], hrefs).ok);
    for (const k of ["v", "x", "a", "z", "y", "p", "s", "f", "t", "w", "n", "r", "l", "d", "h", "j"]) {
      if (checkShortcuts([{ key: k, href: "/bills/create" }], hrefs).ok) check(`browser key ${k} refused`, false);
    }
    check("all 16 browser keys refused", true);
    const dup = checkShortcuts([{ key: "q", href: "/quotations/create" }, { key: "q", href: "/bills/create" }], hrefs);
    check("duplicate letter refused", !dup.ok && /twice/.test(dup.error), dup.error);
    const notMine = checkShortcuts([{ key: "e", href: "/expenses" }], hrefs);
    check("page not in my menu refused", !notMine.ok && /cannot open/.test(notMine.error), notMine.error);
    const junk = checkShortcuts([{ key: "e", href: "javascript:alert(1)" }], hrefs);
    check("junk address refused", !junk.ok, junk.error);
    check("digit refused", !checkShortcuts([{ key: "1", href: "/bills/create" }], hrefs).ok);
    check("not a list refused", !checkShortcuts("q", hrefs).ok);
    check("keyProblem names the page", /already opens New quotation/.test(keyProblem("q", DEFAULT_SHORTCUTS, () => "New quotation") || ""));
    check("free letters", freeKeys(DEFAULT_SHORTCUTS).join("") === "egikmou", freeKeys(DEFAULT_SHORTCUTS).join(""));
    check("no saved list = standard ones", effectiveShortcuts(null).length === 3 && effectiveShortcuts([]).length === 0);

    // Menu targets: owner (sidebar) and staff (top menu)
    const ownerTargets = shortcutTargets({ isAdmin: true, isSuperAdmin: true, hasPermission: () => true }).map((t) => t.href);
    check("owner can target New quotation, New expense, Shortcuts", ["/quotations/create", "/bills/create", "/expenses?new=1", "/settings/shortcuts", "/admin/users"].every((h) => ownerTargets.includes(h)));
    const staffUser: any = { role: "BILLING", status: "ACTIVE", permissions: BILLING_PRESET_PERMISSIONS };
    const staffTargets = shortcutTargets({ isAdmin: false, isSuperAdmin: false, hasPermission: (p) => checkUserPermission(staffUser, p) }).map((t) => t.href);
    check("staff cannot target accounts pages", !staffTargets.includes("/expenses") && !staffTargets.includes("/admin/users") && !staffTargets.includes("/banking"), staffTargets.join(" "));
    check("staff can target Shortcuts and Home", staffTargets.includes("/settings/shortcuts") && staffTargets.includes("/dashboard"));
    check("staff with bill rights can target New bill entry", staffTargets.includes("/bills/create") === checkUserPermission(staffUser, "bills:create"));

    // ------------------------------------------------------------------ quotations on the copy
    const company = (await store.getCompanies()).find((c: any) => c.isActive !== false)!;
    const [pA, pB, pC] = (await store.getProducts()).filter((p: any) => p.isActive !== false && Number(p.availableQuantity) >= 10);
    const lines = (days: number[]) => [
      { entryType: "product", productId: pA.id, itemName: pA.name, quantity: 2, days: days[0], unitPrice: 10, amount: 2 * days[0] * 10 },
      { entryType: "note", text: "Deliver before 8 am", itemName: "Deliver before 8 am", quantity: 0, days: 0, unitPrice: 0, amount: 0 },
      { entryType: "product", productId: pB.id, itemName: pB.name, quantity: 1, days: days[1], unitPrice: 50, amount: days[1] * 50 },
      { entryType: "product", productId: pC.id, itemName: pC.name, quantity: 3, days: days[2], unitPrice: 5, amount: 3 * days[2] * 5 },
    ];
    const phone = () => "9" + String(Date.now()).slice(-9);

    // 1. Only a Date (what the New quotation page sends: the Date and the longest Days, no To date)
    const q1 = await store.createQuotation({
      companyId: company.id, customerName: "Date Only", customerPhone: phone(), quotationDate: D,
      rentalStartDate: D, rentalDays: 5, documentLines: lines([2, 5, 3]), actor,
    });
    check("Date only: To date = Date + longest - 1", q1.rentalEndDate === day(D, 4), `${q1.rentalStartDate} -> ${q1.rentalEndDate}`);
    check("Date only: days = longest", Number(q1.rentalDays) === 5, String(q1.rentalDays));
    const g1 = (await store.getQuotation(q1.id))!;
    check("Date only: saved row has the dates", g1.rentalStartDate === D && g1.rentalEndDate === day(D, 4) && Number(g1.rentalDays) === 5);
    check("Date only: line days kept", (g1.items || []).filter((i: any) => i.entryType !== "note").map((i: any) => Number(i.days)).join(",") === "2,5,3");

    // 1b. Neither To date nor days sent at all: worked out from the lines
    const q1b = await store.createQuotation({
      companyId: company.id, customerName: "Bare Date", customerPhone: phone(), rentalStartDate: D, documentLines: lines([1, 4, 2]), actor,
    });
    check("no days sent: longest of the lines", q1b.rentalEndDate === day(D, 3) && Number(q1b.rentalDays) === 4, `${q1b.rentalEndDate} ${q1b.rentalDays}`);

    // 2. Make bill from it: bill gets Date .. Date+4, 5 days
    await store.setQuotationStatus(q1.id, "ACCEPTED", actor);
    const b1 = await store.convertQuotationToBill(q1.id, undefined, { actor, advancePaid: 0 });
    const gb1 = (await store.getBill(b1.id))!;
    check("bill from Date-only quotation: from/to", gb1.rentalStartDate === D && String(gb1.rentalEndDate).slice(0, 10) === day(D, 4), `${gb1.rentalStartDate} -> ${gb1.rentalEndDate}`);
    check("bill from Date-only quotation: days", Number(gb1.rentalDays || gb1.rentalDuration) === 5, String(gb1.rentalDays));
    check("bill from Date-only quotation: return by", String(gb1.expectedReturnDate || "").slice(0, 10) === day(D, 4), String(gb1.expectedReturnDate));
    const billLineDays = (gb1.documentLines || []).filter((l: any) => l.entryType !== "note").map((l: any) => Number(l.days ?? l.rentalDurationDays));
    check("bill lines keep their own days", billLineDays.join(",") === "2,5,3", billLineDays.join(","));
    check("bill total = quotation total", Math.abs(Number(gb1.grandTotal) - Number(g1.grandTotal)) < 0.01, `${gb1.grandTotal} vs ${g1.grandTotal}`);

    // 3. Old quotation with its own To date (what the old page sent): unchanged behaviour
    const oldEnd = day(D, 3);
    const q2 = await store.createQuotation({
      companyId: company.id, customerName: "Old Style", customerPhone: phone(),
      rentalStartDate: D, rentalEndDate: oldEnd, rentalDays: 3, documentLines: lines([3, 3, 3]), actor,
    });
    check("old style: keeps its To date", q2.rentalEndDate === oldEnd && Number(q2.rentalDays) === 3, `${q2.rentalEndDate} ${q2.rentalDays}`);
    const q2noDays = await store.createQuotation({
      companyId: company.id, customerName: "Old Style 2", customerPhone: phone(),
      rentalStartDate: D, rentalEndDate: oldEnd, documentLines: lines([3, 3, 3]), actor,
    });
    check("old style without days: days from the dates as before", Number(q2noDays.rentalDays) === 3, String(q2noDays.rentalDays));
    const badOld = await err(() => store.createQuotation({ companyId: company.id, customerName: "Bad", customerPhone: phone(), rentalStartDate: D, rentalEndDate: day(D, -1), documentLines: lines([1, 1, 1]), actor }));
    check("old style: To before Date still refused", /cannot be before/.test(badOld), badOld);
    const sumOld = quoteDateSummary(q2);
    check("old quotation still prints its range", sumOld.label === "Rental Period" && sumOld.text.includes(`${D} to ${oldEnd}`), JSON.stringify(sumOld));
    await store.setQuotationStatus(q2.id, "ACCEPTED", actor);
    const b2 = await store.convertQuotationToBill(q2.id, undefined, { actor, advancePaid: 0 });
    const gb2 = (await store.getBill(b2.id))!;
    check("old quotation -> bill: same from/to/days as before", gb2.rentalStartDate === D && String(gb2.rentalEndDate).slice(0, 10) === oldEnd && Number(gb2.rentalDays) === 3, `${gb2.rentalStartDate} ${gb2.rentalEndDate} ${gb2.rentalDays}`);

    // 4. Edit page: unchanged Date and days sends the saved To date -> kept; a new Date with no To date -> worked out
    const q3 = await store.createQuotation({ companyId: company.id, customerName: "Edit Old", customerPhone: phone(), rentalStartDate: D, rentalEndDate: oldEnd, rentalDays: 3, documentLines: lines([3, 3, 3]), actor });
    const u3 = await store.updateQuotation(q3.id, { rentalStartDate: D, rentalEndDate: oldEnd, rentalDays: 3, eventName: "Wedding" } as any, actor);
    check("edit old quote, dates untouched: To date kept", u3.rentalEndDate === oldEnd, u3.rentalEndDate);
    const newD = day(D, 7);
    const u3b = await store.updateQuotation(q3.id, { rentalStartDate: newD } as any, actor);
    check("new Date without To date: Date + longest - 1", u3b.rentalStartDate === newD && u3b.rentalEndDate === day(newD, 2) && Number(u3b.rentalDays) === 3, `${u3b.rentalStartDate} ${u3b.rentalEndDate} ${u3b.rentalDays}`);
    const u3c = await store.updateQuotation(q3.id, { rentalStartDate: newD, documentLines: lines([1, 6, 2]) } as any, actor);
    check("new Days on the lines: To date follows", u3c.rentalEndDate === day(newD, 5) && Number(u3c.rentalDays) === 6, `${u3c.rentalEndDate} ${u3c.rentalDays}`);

    // 5. PDF: Date line for the new way, range for the old way, never "undefined"
    // The days are in the items table, not beside the date
    const noDays = (t: string) => !/\(\d+ days?/.test(t.replace(/\\/g, ""));
    const pdf1 = pdfText(generateQuotationPDF((await store.getQuotation(q1b.id))!));
    check("PDF (new): prints Date", pdf1.includes("Date of Supply") && pdf1.includes(dmy(D)) && noDays(pdf1) && !pdf1.includes("Rental Period"), "");
    const pdf2 = pdfText(generateQuotationPDF((await store.getQuotation(q3.id))!));
    check("PDF (edited): prints Date", pdf2.includes("Date of Supply") && pdf2.includes(dmy(newD)) && noDays(pdf2));
    const q4 = await store.createQuotation({ companyId: company.id, customerName: "Old Print", customerPhone: phone(), rentalStartDate: D, rentalEndDate: oldEnd, rentalDays: 3, documentLines: lines([3, 3, 3]), actor });
    const pdf4 = pdfText(generateQuotationPDF((await store.getQuotation(q4.id))!));
    check("PDF (old): prints Rental Period range", pdf4.includes("Rental Period") && pdf4.includes(`${dmy(D)} to ${dmy(oldEnd)}`) && noDays(pdf4));

    // 6. No phone: quotation saves, PDF has no "Contact:" and no "undefined", bill can be made
    const q5 = await store.createQuotation({ companyId: company.id, customerName: "No Phone Person", customerPhone: "", rentalStartDate: D, rentalDays: 2, documentLines: lines([2, 2, 2]), actor });
    check("no phone: quotation saved", Boolean(q5.id) && q5.customerPhone === "", JSON.stringify(q5.customerPhone));
    const pdf5 = pdfText(generateQuotationPDF((await store.getQuotation(q5.id))!));
    check("no phone: PDF has no Contact line and no 'undefined'/'null'", !pdf5.includes("Contact") && !pdf5.includes("undefined") && !/\([^)]*\bnull\b[^)]*\)\s*Tj/.test(pdf5));
    const pdfWith = pdfText(generateQuotationPDF((await store.getQuotation(q1b.id))!));
    check("with phone: PDF still prints Contact", pdfWith.includes("Contact : 9"));
    await store.setQuotationStatus(q5.id, "ACCEPTED", actor);
    const b5 = await store.convertQuotationToBill(q5.id, undefined, { actor, advancePaid: 0 });
    check("no phone: bill made from it", Boolean(b5.id) && (b5.customerPhone || "") === "", JSON.stringify(b5.customerPhone));

    // ------------------------------------------------------------------ API routes with a real session
    const owner = (await store.getUsers()).find((u: any) => u.role === "SUPER_ADMIN" && u.status === "ACTIVE")!;
    const ownerSession = await store.createSession(owner.id, "test", "127.0.0.1");
    const ownerCookie = `${SESSION_COOKIE_NAME}=${encodeURIComponent(await createSessionToken(owner as any, ownerSession.id))}`;
    const call = async (mod: any, method: string, cookie: string, url: string, body?: any, params?: any) => {
      const req = new Request(`http://localhost${url}`, { method, headers: { cookie, "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
      const res: Response = await (params ? mod[method](req, { params: Promise.resolve(params) }) : mod[method](req));
      return { status: res.status, data: await res.json().catch(() => null) };
    };

    // Quotation API: no phone OK, bad phone refused, no name refused
    const base = { companyId: company.id, rentalStartDate: D, rentalDays: 2, documentLines: lines([2, 2, 2]) };
    const r1 = await call(quotesRoute, "POST", ownerCookie, "/api/quotations", { ...base, customerName: "Api No Phone", customerPhone: "" });
    check("API: quotation without phone saved", r1.status === 201 && r1.data?.rentalEndDate === day(D, 1), `${r1.status} ${r1.data?.error || r1.data?.rentalEndDate}`);
    const r2 = await call(quotesRoute, "POST", ownerCookie, "/api/quotations", { ...base, customerName: "Api Bad Phone", customerPhone: "12345" });
    check("API: short phone refused", r2.status === 400 && /10-digit/.test(r2.data?.error), `${r2.status} ${r2.data?.error}`);
    const r3 = await call(quotesRoute, "POST", ownerCookie, "/api/quotations", { ...base, customerName: "  ", customerPhone: "9876543210" });
    check("API: no name refused", r3.status === 400 && /customer name/.test(r3.data?.error), `${r3.status} ${r3.data?.error}`);
    const r4 = await call(quotesRoute, "POST", ownerCookie, "/api/quotations", { ...base, customerName: "Api Plus91", customerPhone: "+91 98765 43210" });
    check("API: +91 phone accepted", r4.status === 201, `${r4.status} ${r4.data?.error || ""}`);
    // Update: partial phone refused, empty phone allowed, old odd phone left alone
    const qid = r1.data.id;
    const u1 = await call(quoteRoute, "PUT", ownerCookie, `/api/quotations/${qid}`, { customerPhone: "98765" }, { id: qid });
    check("API update: partial phone refused", u1.status === 400 && /10-digit/.test(u1.data?.error), `${u1.status} ${u1.data?.error}`);
    const u2 = await call(quoteRoute, "PUT", ownerCookie, `/api/quotations/${qid}`, { customerPhone: "9876501234", customerName: "Api Now Phone" }, { id: qid });
    check("API update: full phone saved", u2.status === 200 && u2.data?.quotation?.customerPhone === "9876501234", `${u2.status} ${u2.data?.error || ""}`);
    const u3api = await call(quoteRoute, "PUT", ownerCookie, `/api/quotations/${qid}`, { customerPhone: "" }, { id: qid });
    check("API update: phone emptied", u3api.status === 200 && u3api.data?.quotation?.customerPhone === "", `${u3api.status} ${u3api.data?.error || ""}`);
    const u4 = await call(quoteRoute, "PUT", ownerCookie, `/api/quotations/${qid}`, { customerName: "" }, { id: qid });
    check("API update: empty name refused", u4.status === 400, `${u4.status} ${u4.data?.error}`);

    // Shortcuts API: owner
    const g0 = await call(shortcutsRoute, "GET", ownerCookie, "/api/shortcuts");
    check("shortcuts GET: none saved -> null", g0.status === 200 && g0.data?.shortcuts === null && g0.data?.defaults?.length === 3, JSON.stringify(g0.data));
    const p1 = await call(shortcutsRoute, "PUT", ownerCookie, "/api/shortcuts", { shortcuts: [{ key: "q", href: "/quotations/create" }, { key: "K", href: "/inventory/stock-count" }, { key: "e", href: "/expenses?new=1" }] });
    check("shortcuts PUT: list saved", p1.status === 200 && p1.data?.shortcuts?.length === 3, JSON.stringify(p1.data));
    const g1s = await call(shortcutsRoute, "GET", ownerCookie, "/api/shortcuts");
    check("shortcuts GET: loads back", JSON.stringify(g1s.data?.shortcuts) === JSON.stringify([{ key: "q", href: "/quotations/create" }, { key: "k", href: "/inventory/stock-count" }, { key: "e", href: "/expenses?new=1" }]), JSON.stringify(g1s.data?.shortcuts));
    const p2 = await call(shortcutsRoute, "PUT", ownerCookie, "/api/shortcuts", { shortcuts: [{ key: "p", href: "/bills/create" }] });
    check("shortcuts PUT: browser key refused", p2.status === 400 && /Print key/.test(p2.data?.error), `${p2.status} ${p2.data?.error}`);
    const p3 = await call(shortcutsRoute, "PUT", ownerCookie, "/api/shortcuts", { shortcuts: [{ key: "b", href: "/bills/create" }, { key: "b", href: "/quotations" }] });
    check("shortcuts PUT: duplicate refused", p3.status === 400 && /twice/.test(p3.data?.error), `${p3.status} ${p3.data?.error}`);
    const p4 = await call(shortcutsRoute, "PUT", ownerCookie, "/api/shortcuts", { shortcuts: [{ key: "g", href: "https://example.com" }] });
    check("shortcuts PUT: outside address refused", p4.status === 400, `${p4.status} ${p4.data?.error}`);
    const g2s = await call(shortcutsRoute, "GET", ownerCookie, "/api/shortcuts");
    check("refused saves left the list alone", g2s.data?.shortcuts?.length === 3);
    const p5 = await call(shortcutsRoute, "PUT", ownerCookie, "/api/shortcuts", { shortcuts: [] });
    const g3s = await call(shortcutsRoute, "GET", ownerCookie, "/api/shortcuts");
    check("all removed: empty list (not the standard ones)", p5.status === 200 && Array.isArray(g3s.data?.shortcuts) && g3s.data.shortcuts.length === 0, JSON.stringify(g3s.data));
    const p6 = await call(shortcutsRoute, "PUT", ownerCookie, "/api/shortcuts", { shortcuts: null });
    const g4s = await call(shortcutsRoute, "GET", ownerCookie, "/api/shortcuts");
    check("back to standard: null", p6.status === 200 && g4s.data?.shortcuts === null);
    const anon = await call(shortcutsRoute, "GET", "", "/api/shortcuts");
    check("not signed in: 401", anon.status === 401, String(anon.status));

    // Shortcuts API: staff (top menu) cannot save an owner-only page
    const staff = await store.createUser({ name: "Key Test Staff", username: `keytest${Date.now()}`, role: "BILLING", passwordHash: "x-not-a-real-hash", permissions: BILLING_PRESET_PERMISSIONS }, "SUPER_ADMIN");
    const staffSession = await store.createSession(staff.id, "test", "127.0.0.1");
    const staffCookie = `${SESSION_COOKIE_NAME}=${encodeURIComponent(await createSessionToken({ ...staff, mustChangePassword: false } as any, staffSession.id))}`;
    const s1 = await call(shortcutsRoute, "PUT", staffCookie, "/api/shortcuts", { shortcuts: [{ key: "e", href: "/expenses" }] });
    check("staff: owner-only page refused", s1.status === 400 && /cannot open/.test(s1.data?.error), `${s1.status} ${s1.data?.error}`);
    const s2 = await call(shortcutsRoute, "PUT", staffCookie, "/api/shortcuts", { shortcuts: [{ key: "u", href: "/settings/shortcuts" }, { key: "q", href: "/quotations/create" }] });
    check("staff: own list saved", s2.status === 200 && s2.data?.shortcuts?.length === 2, `${s2.status} ${s2.data?.error || ""}`);
    check("each person has their own list", (await getUserShortcuts(owner.id)) === null && (await getUserShortcuts(staff.id))?.length === 2);

    // Store directly
    await saveUserShortcuts(owner.id, [{ key: "m", href: "/bills/pending" }]);
    check("store: saves and loads", JSON.stringify(await getUserShortcuts(owner.id)) === JSON.stringify([{ key: "m", href: "/bills/pending" }]));
    // Finished, cancelled, Make bill and Print again are tabs of the Bills page now
    await saveUserShortcuts(owner.id, ["/bills/make", "/bills/finished", "/bills/cancelled", "/reprint"].map((href, i) => ({ key: "egik"[i], href })));
    check("a shortcut saved for an old page opens the Bills page", ((await getUserShortcuts(owner.id)) || []).map((s: any) => s.href).join() === "/bills,/bills,/bills,/bills");
    check("the Bills page is one a shortcut may open", ownerTargets.includes("/bills") && staffTargets.includes("/bills"));
    await saveUserShortcuts(owner.id, null);
    check("store: null clears", (await getUserShortcuts(owner.id)) === null);
  } catch (e) {
    fails++;
    console.log("FAIL crashed:", e);
  }
  console.log(fails === 0 ? "ALL PASS" : `${fails} FAILED`);
  process.exit(fails === 0 ? 0 : 1);
})();
