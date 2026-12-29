import assert from "node:assert/strict";
import test from "node:test";
import { cleanFootNotes, footNotesForBill, footNotesOf, USUAL_NOTES } from "../src/lib/footNotes";
import { generateBillPDF, generateQuotationPDF } from "../src/lib/pdf/generator";
import { paperOf } from "../src/lib/pdf/paper";

test("never changed: the usual line; changed: only what was typed; emptied: nothing", () => {
  assert.equal(footNotesOf(null, "bill"), USUAL_NOTES.bill);
  assert.equal(footNotesOf({ footNotes: null }, "quotation"), USUAL_NOTES.quotation);
  assert.equal(footNotesOf({ footNotes: "Count the goods" }, "bill"), "Count the goods");
  assert.equal(footNotesOf({ footNotes: "" }, "bill"), "");
});

test("an old record keeps its own notes, but not the ones already printed between the items", () => {
  const old = { notes: "Stage at 6 am\nWhite only", documentLines: [{ entryType: "note", text: "White only" }] };
  assert.equal(footNotesOf(old, "bill"), `Stage at 6 am\n${USUAL_NOTES.bill}`);
});

test("too long is refused, never cut", () => {
  assert.equal(cleanFootNotes("  One \r\n\n  two   words "), "One\ntwo words");
  assert.throws(() => cleanFootNotes(Array(11).fill("a").join("\n")), /too long/);
  assert.throws(() => cleanFootNotes("a".repeat(601)), /too long/);
});

test("the bill takes over what was typed on the quotation, not the quotation's usual line", () => {
  assert.equal(footNotesForBill({ footNotes: null }), null);
  assert.equal(footNotesForBill({ footNotes: USUAL_NOTES.quotation }), null);
  assert.equal(footNotesForBill({ footNotes: "" }), "");
  assert.equal(footNotesForBill({ footNotes: `${USUAL_NOTES.quotation}\nCount the goods` }), `Count the goods\n${USUAL_NOTES.bill}`);
  assert.ok(cleanFootNotes(footNotesForBill({ footNotes: Array(10).fill("line of words").join("\n") })));
});

test("paper: A5 only without GST; the link comes before the kept choice", () => {
  const doc = (taxType: string) => ({
    billNumber: "B-1", quotationNumber: "Q-1", billDate: "2026-12-29", quotationDate: "2026-12-29", rentalStartDate: "2026-12-29", rentalEndDate: "2026-12-29", rentalDays: 1,
    customerName: "Kumar", documentLines: [{ entryType: "product", productId: "p", itemName: "Chair", quantity: 1, days: 1, unitPrice: 10, amount: 10 }], grandTotal: 10, taxType, companySnapshot: { name: "Test" },
  }) as any;
  const wide = (d: any) => Math.round(d.internal.pageSize.getWidth());
  assert.equal(wide(generateBillPDF(doc("NON_GST"), "a5")), 148);
  assert.equal(wide(generateQuotationPDF(doc("NON_GST"), "a5")), 148);
  assert.equal(wide(generateBillPDF(doc("NON_GST"))), 210);
  assert.equal(wide(generateBillPDF(doc("GST"), "a5")), 210);
  const req = (url: string, cookie = "") => new Request(url, { headers: { cookie } });
  assert.equal(paperOf(req("http://x/pdf")), "a4");
  assert.equal(paperOf(req("http://x/pdf", "a=1; tns_paper=a5")), "a5");
  assert.equal(paperOf(req("http://x/pdf?paper=a4", "tns_paper=a5")), "a4");
  assert.equal(paperOf(req("http://x/pdf", "tns_paper=../../etc")), "a4");
});

test("the printed quotation and bill show the date of supply without the days", () => {
  const doc = {
    billNumber: "B-1", quotationNumber: "Q-1", billDate: "2026-12-29", quotationDate: "2026-12-29", rentalStartDate: "2027-01-17", rentalEndDate: "2027-01-19", rentalDays: 2, customerName: "Kumar",
    documentLines: [{ entryType: "product", productId: "p", itemName: "Chair", quantity: 1, days: 2, unitPrice: 10, amount: 20 }], grandTotal: 20, taxType: "NON_GST", companySnapshot: { name: "Test" },
  } as any;
  for (const end of ["2027-01-18", "2027-01-19", "2027-01-25"]) for (const make of [generateQuotationPDF, generateBillPDF]) for (const paper of ["a4", "a5"] as const) {
    const pdf = String(make({ ...doc, rentalEndDate: end }, paper).output());
    assert.match(pdf, /17\.01\.2027/);
    assert.doesNotMatch(pdf, /\(\d+ days?/);
  }
});
