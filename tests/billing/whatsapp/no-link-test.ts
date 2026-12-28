// WhatsApp send: PDF + short message, never a link. Throwaway copy tns_wa only.
import store from "@/lib/db/store";
import { createSessionToken, SESSION_COOKIE_NAME } from "@/lib/auth/session";
import * as shareRoute from "@/app/api/whatsapp/share/route";
import * as billPdfRoute from "@/app/api/documents/bill/[id]/pdf/route";
import * as quotePdfRoute from "@/app/api/documents/quotation/[id]/pdf/route";
import { buildBillWhatsAppMessage, buildQuotationWhatsAppMessage, formatWhatsAppMessage, whatsAppPdfFileName } from "@/lib/whatsapp/share";

if (!String(process.env.DATABASE_URL).endsWith("/tns_wa")) { console.log("REFUSING: not the test copy"); process.exit(2); }
let fails = 0;
const check = (name: string, ok: boolean, extra = "") => { if (!ok) fails++; console.log(`${ok ? "PASS" : "FAIL"} ${name} ${ok ? "" : extra}`); };
const actor = { id: "test", name: "Test Owner", role: "SUPER_ADMIN" };
const today = new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10);
const noLink = (s: string) => !/https?:\/\/|www\.|\/api\/|localhost|sslip|\.io\b|download/i.test(s);

(async () => {
  try {
    const company = (await store.getCompanies()).find((c: any) => c.isActive !== false)!;
    const [pA] = (await store.getProducts()).filter((p: any) => p.isActive !== false && Number(p.availableQuantity) >= 5);
    const phone = "9" + String(Date.now()).slice(-9);
    const lines = [{ entryType: "product", productId: pA.id, itemName: pA.name, quantity: 2, unitPrice: 50 }];
    const bill = await store.createBill({ companyId: company.id, customerName: "WA Test", customerPhone: phone, rentalStartDate: today, rentalEndDate: today, documentLines: lines, actor });
    const quote = await store.createQuotation({ companyId: company.id, customerName: "WA Quote", customerPhone: phone, rentalStartDate: today, rentalDays: 2, documentLines: lines, actor });

    // 1. Messages have no link
    const bm = buildBillWhatsAppMessage((await store.getBill(bill.id))!);
    const qm = buildQuotationWhatsAppMessage((await store.getQuotation(quote.id))!);
    console.log("---- bill message ----\n" + bm + "\n---- quotation message ----\n" + qm + "\n----");
    check("bill message: no link", noLink(bm), bm);
    check("quotation message: no link", noLink(qm), qm);
    check("bill message: says PDF attached, has number and total", /attached \(PDF\)/.test(bm) && bm.includes(bill.billNumber) && bm.includes("Total:"), bm);
    check("quotation message: says PDF attached, has number", /attached \(PDF\)/.test(qm) && qm.includes(quote.quotationNumber), qm);
    check("no 'undefined' or 'null' in messages", !/undefined|null|NaN/.test(bm + qm));
    check("old helper with a documentUrl still adds no link", noLink(formatWhatsAppMessage({ customerPhone: phone, customerName: "X", documentNumber: "B1", documentType: "BILL", companyName: "C", grandTotal: 10, documentUrl: "https://example.com/x" })));
    check("PDF file name is safe", whatsAppPdfFileName("Bill", "TNS/26-27/0007") === "Bill_TNS-26-27-0007.pdf", whatsAppPdfFileName("Bill", "TNS/26-27/0007"));

    // 2. Routes with a real session
    const owner = (await store.getUsers()).find((u: any) => u.role === "SUPER_ADMIN" && u.status === "ACTIVE")!;
    const sess = await store.createSession(owner.id, "test", "127.0.0.1");
    const cookie = `${SESSION_COOKIE_NAME}=${encodeURIComponent(await createSessionToken(owner as any, sess.id))}`;
    const post = async (body: any) => {
      const res: Response = await (shareRoute as any).POST(new Request("http://localhost/api/whatsapp/share", { method: "POST", headers: { cookie, "content-type": "application/json" }, body: JSON.stringify(body) }));
      return { status: res.status, data: await res.json().catch(() => null) };
    };
    const getPdf = async (mod: any, url: string, id: string) => {
      const res: Response = await mod.GET(new Request(`http://localhost${url}`, { headers: { cookie } }), { params: Promise.resolve({ id }) });
      return { status: res.status, type: res.headers.get("content-type"), size: (await res.arrayBuffer()).byteLength };
    };
    const histCount = async (type: string, id: string, action: string) => ((await store.getAuditLogs({ entityType: type, entityId: id })).logs as any[])
      .filter((l: any) => (l.action || "") === action).length;

    // prepareOnly: message + file name, nothing recorded, bill stays Draft
    const prep = await post({ documentType: "BILL", documentId: bill.id, prepareOnly: true });
    check("prepare: ok with message and file name, no link", prep.status === 200 && noLink(prep.data.message) && /^Bill_.+\.pdf$/.test(prep.data.fileName), JSON.stringify(prep));
    check("prepare: bill not marked sent", !(await store.getBill(bill.id))!.sentAt);

    // PDF for sharing: quiet (no print history, not marked sent)
    const before = await histCount("BILL", bill.id, "BILL_PDF_GENERATED");
    const sp = await getPdf(billPdfRoute, `/api/documents/bill/${bill.id}/pdf?share=1`, bill.id);
    check("share PDF: a real PDF", sp.status === 200 && sp.type === "application/pdf" && sp.size > 1000, JSON.stringify(sp));
    check("share PDF: bill not marked sent", !(await store.getBill(bill.id))!.sentAt);
    check("share PDF: no print note in history", (await histCount("BILL", bill.id, "BILL_PDF_GENERATED")) === before);
    const qp = await getPdf(quotePdfRoute, `/api/documents/quotation/${quote.id}/pdf?share=1`, quote.id);
    check("share PDF (quotation): a real PDF", qp.status === 200 && qp.type === "application/pdf" && qp.size > 1000, JSON.stringify(qp));

    // Phone checks
    const bad = await post({ documentType: "BILL", documentId: bill.id, phone: "12345", via: "CHAT" });
    check("short number refused in plain words", bad.status === 400 && /10-digit/.test(bad.data.error), JSON.stringify(bad));
    const none = await post({ documentType: "BILL", documentId: bill.id, via: "CHAT" });
    check("chat without number refused", none.status === 400 && /WhatsApp number/.test(none.data.error), JSON.stringify(none));

    // Real send through the share sheet (no number needed): marks sent, message has no link
    const sent = await post({ documentType: "BILL", documentId: bill.id, via: "SHARE_FILE" });
    check("share-sheet send: ok, no link in message", sent.status === 200 && noLink(sent.data.message), JSON.stringify(sent));
    check("share-sheet send: bill marked sent", Boolean((await store.getBill(bill.id))!.sentAt));

    // Chat send with a number: wa.me link only to open the chat; the text inside has no link
    const chat = await post({ documentType: "QUOTATION", documentId: quote.id, phone, via: "CHAT" });
    const inner = decodeURIComponent(String(chat.data?.handoffUrl || "").split("?text=")[1] || "");
    check("chat send: opens wa.me with the message, text has no link", chat.status === 200 && String(chat.data.handoffUrl).startsWith("https://wa.me/91") && inner === chat.data.message && noLink(inner), JSON.stringify(chat));
    const q2 = (await store.getQuotation(quote.id))!;
    check("chat send: quotation marked as sent", q2.status === "SENT", q2.status);

    // Normal Print still counts as sending (unchanged)
    const bill2 = await store.createBill({ companyId: company.id, customerName: "WA Print", customerPhone: phone, rentalStartDate: today, rentalEndDate: today, documentLines: lines, actor });
    await getPdf(billPdfRoute, `/api/documents/bill/${bill2.id}/pdf`, bill2.id);
    check("normal print: still marks the bill sent", Boolean((await store.getBill(bill2.id))!.sentAt));
  } catch (e) {
    fails++;
    console.log("FAIL crashed:", (e as Error).stack);
  }
  console.log(fails ? `${fails} FAILED` : "ALL PASSED");
  process.exit(fails ? 1 : 0);
})();
