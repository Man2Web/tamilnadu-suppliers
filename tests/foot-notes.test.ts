import assert from "node:assert/strict";
import test from "node:test";
import { cleanFootText, footBlocks, footNotesForBill, footNotesOf, footTermsOf, USUAL_TERMS } from "../src/lib/footNotes";
import { generateBillPDF, generateQuotationPDF } from "../src/lib/pdf/generator";
import { companySnapshotWithNewDetails } from "../src/lib/db/reflectChanges";
import { paperOf } from "../src/lib/pdf/paper";

const ownTerms = { termsAndConditions: "1. Vellore only.\\n2. Broken items are charged." };
const bank = { bankName: "Indian Bank", bankBranch: "Katpadi", bankAccountNo: "123", bankIfsc: "IDIB000K001" };
const titles = (d: any, kind: "bill" | "quotation") => footBlocks(d, kind).map((b) => b.title);

test("the order is Notes, Bank Details, Terms and Conditions, for a bill and a quotation", () => {
  for (const kind of ["bill", "quotation"] as const) {
    assert.deepEqual(titles({ footNotes: "Count the goods", companySnapshot: bank }, kind), ["Notes", "Bank Details", "Terms and Conditions"]);
    // Nothing typed, no bank: no heading for it
    for (const footNotes of [null, "", "  \n "]) assert.deepEqual(titles({ footNotes, companySnapshot: bank }, kind), ["Bank Details", "Terms and Conditions"]);
    assert.deepEqual(titles({ footNotes: null, companySnapshot: {} }, kind), ["Terms and Conditions"]);
    assert.deepEqual(titles({ footNotes: "", footTerms: "", companySnapshot: null }, kind), []);
  }
});

test("terms: typed on the bill, else the company's, else the usual line", () => {
  assert.equal(footTermsOf(null, "bill"), USUAL_TERMS.bill);
  assert.equal(footTermsOf({ companySnapshot: { termsAndConditions: " " } }, "bill"), USUAL_TERMS.bill);
  assert.equal(footTermsOf({ companySnapshot: ownTerms }, "bill"), "1. Vellore only.\n2. Broken items are charged.");
  assert.equal(footTermsOf({ companySnapshot: ownTerms }, "quotation"), USUAL_TERMS.quotation);
  assert.equal(footTermsOf({ footTerms: "Mine", companySnapshot: ownTerms }, "bill"), "Mine");
  assert.equal(footTermsOf({ footTerms: "", companySnapshot: ownTerms }, "bill"), "");
});

test("a line that stood in the notes for a day is not printed twice", () => {
  assert.equal(footNotesOf({ footNotes: "Count the goods\nSubject to Vellore Jurisdiction." }), "Count the goods");
  assert.equal(footNotesOf({ footNotes: "Terms: 1. Quotation valid for 7 days. 2. Advance mandatory for reservation." }), "");
  // With own terms, the notes stay as typed
  assert.equal(footNotesOf({ footNotes: "Subject to Vellore Jurisdiction.", footTerms: "Mine" }), "Subject to Vellore Jurisdiction.");
});

test("an old record keeps its own notes, but not the ones already printed between the items", () => {
  const old = { notes: "Stage at 6 am\nWhite only", documentLines: [{ entryType: "note", text: "White only" }] };
  assert.equal(footNotesOf(old), "Stage at 6 am");
});

test("too long is refused, never cut", () => {
  assert.equal(cleanFootText("  One \r\n\n  two   words ", "notes"), "One\ntwo words");
  assert.throws(() => cleanFootText(Array(11).fill("a").join("\n"), "notes"), /notes at the bottom are too long/);
  assert.throws(() => cleanFootText("a".repeat(601), "terms"), /terms and conditions at the bottom are too long/);
});

test("the bill takes over the notes typed on the quotation", () => {
  assert.equal(footNotesForBill({ footNotes: null }), null);
  assert.equal(footNotesForBill({ footNotes: "" }), "");
  assert.equal(footNotesForBill({ footNotes: "Terms: 1. Quotation valid for 7 days. 2. Advance mandatory for reservation.\nCount the goods" }), "Count the goods");
});

test("printed in that order, A4 and A5; no Notes heading when nothing was typed", () => {
  const doc = {
    billNumber: "B-1", quotationNumber: "Q-1", billDate: "2026-12-29", quotationDate: "2026-12-29", rentalStartDate: "2027-01-17", rentalEndDate: "2027-01-17", rentalDays: 1, customerName: "Kumar", footNotes: "Count the goods",
    documentLines: [{ entryType: "product", productId: "p", itemName: "Chair", quantity: 1, days: 1, unitPrice: 10, amount: 10 }], grandTotal: 10, taxType: "NON_GST", companySnapshot: { name: "Test", ...bank, ...ownTerms },
  } as any;
  for (const make of [generateBillPDF, generateQuotationPDF]) for (const paper of ["a4", "a5"] as const) {
    const pdf = String(make(doc, paper).output());
    const at = ["(Notes :)", "(Count the goods)", "(Bank Details :)", "(IFSC Code : IDIB000K001)", "(Terms and Conditions :)"].map((t) => pdf.indexOf(t));
    assert.ok(at.every((x, i) => x > 0 && (i === 0 || x > at[i - 1])), `${make.name} ${paper} ${at}`);
    const none = String(make({ ...doc, footNotes: null }, paper).output());
    assert.ok(!none.includes("(Notes :)") && !none.includes("(Note :)") && none.includes("(Bank Details :)"));
  }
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

test("new terms typed in Companies reach the old bills, but not one with its own terms", () => {
  const old = { name: "Test", gstin: "33A", ...ownTerms };
  const now = companySnapshotWithNewDetails(old, { ...old, gstin: "33B", termsAndConditions: "Pay in 7 days." })!;
  assert.equal(now.gstin, "33A");
  assert.equal(footTermsOf({ companySnapshot: now }, "bill"), "Pay in 7 days.");
  assert.equal(footTermsOf({ footTerms: "Mine", companySnapshot: now }, "bill"), "Mine");
});
