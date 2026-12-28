import store from "@/lib/db/store";
import { invoiceStage } from "@/lib/books/invoiceStatus";

let fails = 0;
const check = (name: string, ok: boolean, extra = "") => { if (!ok) fails++; console.log(`${ok ? "PASS" : "FAIL"} ${name} ${extra}`); };
const expectError = async (name: string, fn: () => Promise<unknown>, part: string) => {
  try { await fn(); check(name, false, "no error"); } catch (e) { const m = (e as Error).message; check(name, m.includes(part), m); }
};
const actor = { id: "test", name: "Test Owner", role: "SUPER_ADMIN" };

// ---- Bill stages (pure) ----
const B = (o: any) => ({ status: "ISSUED", grandTotal: 1000, balanceDue: 1000, amountPaid: 0, advancePaid: 0, sentAt: null, rentalEndDate: "2026-12-20", ...o });
const T = "2026-12-18";
check("new bill is Draft", invoiceStage(B({}), T) === "DRAFT");
check("shared bill is Sent", invoiceStage(B({ sentAt: "2026-12-18T10:00:00Z" }), T) === "SENT");
check("advance makes it Partly paid", invoiceStage(B({ advancePaid: 300, balanceDue: 700 }), T) === "PARTLY_PAID");
check("nothing left to pay is Paid", invoiceStage(B({ amountPaid: 1000, balanceDue: 0 }), T) === "PAID");
check("money due after rental end is overdue", invoiceStage(B({ sentAt: "x", rentalEndDate: "2026-12-10" }), T) === "OVERDUE");
check("a draft is never overdue", invoiceStage(B({ rentalEndDate: "2026-12-10" }), T) === "DRAFT");
check("cancelled bill", invoiceStage(B({ status: "CANCELLED" }), T) === "CANCELLED");

const QID = "ba3932e2-ce46-4013-bef0-b7d9a43150ea";
const made: string[] = [];
(async () => {
  const original = (await store.getQuotation(QID))!;
  try {
    check("test quote starts OK'd", original.status === "ACCEPTED", original.status);
    await store.setQuotationStatus(QID, "ISSUED", actor);
    check("back to waiting", (await store.getQuotation(QID))!.status === "ISSUED");
    await expectError("bill refused before the OK", () => store.convertQuotationToBill(QID, undefined, { advancePaid: 0, actor }), "not OK'd");
    await store.setQuotationStatus(QID, "REJECTED", actor);
    await expectError("bill refused after customer said no", () => store.convertQuotationToBill(QID, undefined, { advancePaid: 0, actor }), "said no");
    await expectError("Bill made cannot be set by hand", () => store.setQuotationStatus(QID, "CONVERTED", actor), "cannot be set by hand");
    const ok = await store.setQuotationStatus(QID, "ACCEPTED", actor);
    check("OK'd records who and when", ok.status === "ACCEPTED" && !!ok.acceptedAt && ok.acceptedBy === "Test Owner", `${ok.acceptedBy} ${ok.acceptedAt}`);
    const sameAmount = await store.updateQuotation(QID, { notes: original.notes || "" } as any, actor);
    check("edit without amount change keeps the OK", sameAmount.status === "ACCEPTED");
    const changed = await store.updateQuotation(QID, { transportCharges: Number(original.transportCharges || 0) + 10 } as any, actor);
    check("amount change needs a new OK", changed.status === "ISSUED" && !changed.acceptedAt, `${changed.status} ${changed.grandTotal}`);
    await store.updateQuotation(QID, { transportCharges: Number(original.transportCharges || 0) } as any, actor);
    await store.setQuotationStatus(QID, "SENT", actor);
    check("sharing marks it sent", (await store.getQuotation(QID))!.status === "SENT");
    await store.setQuotationStatus(QID, "ACCEPTED", actor);
    const again = await store.setQuotationStatus(QID, "SENT", actor);
    check("sharing again keeps the OK", again.status === "ACCEPTED");

    const bill = await store.convertQuotationToBill(QID, undefined, { advancePaid: 0, actor });
    made.push(bill.id);
    const fresh = (await store.getBill(bill.id))!;
    check("bill from OK'd quote starts as Draft", !fresh.sentAt && invoiceStage(fresh, T) === "DRAFT", String(fresh.sentAt));
    const q2 = (await store.getQuotation(QID))!;
    check("quote shows Bill made", q2.status === "CONVERTED" && q2.convertedBillId === bill.id);
    await expectError("quote with a bill is locked for status", () => store.setQuotationStatus(QID, "ISSUED", actor), "already made");
    const s1 = await store.markBillSent(bill.id, actor);
    const s2 = await store.markBillSent(bill.id, actor);
    check("mark as sent once", !s1.alreadySent && s2.alreadySent && s1.sentAt === s2.sentAt);
    const sent = (await store.getBill(bill.id))!;
    check("sent bill stage", invoiceStage(sent, T) === "SENT" && sent.sentBy === "Test Owner", invoiceStage(sent, T));
    await store.cancelBill(bill.id, "test", actor);
    const q3 = (await store.getQuotation(QID))!;
    check("cancelling the bill keeps the quote OK'd", q3.status === "ACCEPTED" && !q3.convertedBillId);
    const bill2 = await store.convertQuotationToBill(QID, undefined, { advancePaid: 0, actor });
    made.push(bill2.id);
    check("same quote can be billed again after a cancel", !!bill2.id && bill2.id !== bill.id, bill2.billNumber);
    await store.cancelBill(bill2.id, "test", actor);
  } catch (e) {
    fails++;
    console.log("ERROR", (e as Error).message, (e as Error).stack?.split("\n").slice(1,4).join(" | "));
  } finally {
    const { postgresExecutor } = await import("@/lib/db/postgresClient");
    void postgresExecutor;
    console.log("MADE", made.join(","));
    console.log(fails ? `${fails} FAILED` : "ALL PASSED");
    process.exit(fails ? 1 : 0);
  }
})();
