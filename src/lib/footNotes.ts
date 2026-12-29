// The foot of a printed bill or quotation, always in this order: Notes, Bank Details, Terms and Conditions.
// The PDF and the page on the screen both take it from footBlocks(). Notes are typed on the form (footNotes). Terms are the
// ones typed for that bill or quotation (footTerms); until then a bill prints the company's own terms (Settings,
// Companies, "Terms printed on bills") and a quotation its usual two lines.

export const USUAL_TERMS = {
  bill: "Subject to Vellore Jurisdiction.",
  quotation: "1. Quotation valid for 7 days.\n2. Advance mandatory for reservation.",
} as const;
/** For one day these lines stood in the notes box itself: they are terms now, not printed twice */
const TERMS_KEPT_IN_NOTES = ["Subject to Vellore Jurisdiction.", "Terms: 1. Quotation valid for 7 days. 2. Advance mandatory for reservation."];

/** What fits at the foot of the page, also on half paper */
export const FOOT_MAX_LINES = 10;
export const FOOT_MAX_LETTERS = 600;

type Line = { entryType?: string | null; productId?: string | null; text?: string | null; itemName?: string | null; quantity?: number | null };
type Doc = {
  footNotes?: string | null;
  footTerms?: string | null;
  companySnapshot?: unknown;
  notes?: string | null;
  notesList?: string[] | null;
  documentLines?: Line[] | null;
  items?: Line[] | null;
  branches?: { items?: Line[] | null }[] | null;
};

const key = (v: unknown) => String(v ?? "").replace(/^[\s•*-]+/, "").replace(/\s+/g, " ").trim().toLowerCase();
const isNote = (l: Line) => l.entryType === "note" || (l.entryType !== "product" && !l.productId && Boolean(l.text || (l.itemName && !l.quantity)));

/** Notes of an old record that are not already printed as a line between the items. */
export function oldNotes(d: Doc): string[] {
  const all = [...(d.documentLines || []), ...(d.items || []), ...(d.branches || []).flatMap((b) => b.items || [])];
  const skip = new Set(all.filter(isNote).map((l) => key(l.text || l.itemName)));
  const raw = d.notesList && d.notesList.length > 0 ? d.notesList : String(d.notes || "").split("\n");
  const out: string[] = [];
  for (const n of raw) {
    const k = key(n);
    if (!k || skip.has(k)) continue;
    skip.add(k);
    out.push(String(n).replace(/^[\s•*-]+/, "").trim());
  }
  return out;
}

/** Lines of a text; terms saved by the first version have the two letters "\\n" in place of a new line. */
const linesOf = (v: unknown) => String(v ?? "").replace(/\\n/g, "\n").split("\n").map((l) => l.trim()).filter(Boolean);
const typed = (v: string | null | undefined): v is string => v !== null && v !== undefined;

/** The notes as they are printed, one per line. */
export function footNotesOf(d: Doc | null): string {
  if (!d) return "";
  const lines = typed(d.footNotes) ? linesOf(d.footNotes) : oldNotes(d);
  const terms = new Set(TERMS_KEPT_IN_NOTES.map(key));
  return lines.filter((l) => typed(d.footTerms) || !terms.has(key(l))).join("\n");
}

/** The terms and conditions as they are printed, one per line. */
export function footTermsOf(d: Pick<Doc, "footTerms" | "companySnapshot"> | null, kind: "bill" | "quotation"): string {
  if (d && typed(d.footTerms)) return linesOf(d.footTerms).join("\n");
  const company = d?.companySnapshot as { termsAndConditions?: string | null } | null | undefined;
  return (kind === "bill" && linesOf(company?.termsAndConditions).join("\n")) || USUAL_TERMS[kind];
}

/** Bank details that have a value; none when the company has no bank details. */
export function bankLinesOf(company: unknown): string[] {
  const c = (company || {}) as { bankName?: unknown; bankBranch?: unknown; bankAccountNo?: unknown; bankIfsc?: unknown };
  const field = (v: unknown) => String(v ?? "").trim();
  const bank = [field(c.bankName), field(c.bankBranch)].filter(Boolean).join(", ");
  return [field(c.bankAccountNo) && `A/c. No. : ${field(c.bankAccountNo)}`, bank && `Bank Name : ${bank}`, field(c.bankIfsc) && `IFSC Code : ${field(c.bankIfsc)}`].filter(Boolean);
}

/** The foot of the page, in the order it is printed. A part with nothing in it is left out. */
export function footBlocks(d: Doc, kind: "bill" | "quotation"): { title: string; lines: string[] }[] {
  return [
    { title: "Notes", lines: linesOf(footNotesOf(d)) },
    { title: "Bank Details", lines: bankLinesOf(d.companySnapshot) },
    { title: "Terms and Conditions", lines: linesOf(footTermsOf(d, kind)) },
  ].filter((b) => b.lines.length > 0);
}

/** Typed notes or terms, tidied. Too many are refused, never cut off without a word. */
export function cleanFootText(v: unknown, what: "notes" | "terms"): string {
  const lines = String(v ?? "").replace(/\r/g, "").split("\n").map((l) => l.replace(/\s+/g, " ").trim()).filter(Boolean);
  const text = lines.join("\n");
  if (lines.length > FOOT_MAX_LINES || text.length > FOOT_MAX_LETTERS) throw new Error(`The ${what === "terms" ? "terms and conditions" : "notes"} at the bottom are too long for the page. Make them shorter.`);
  return text;
}

/** The bill made from a quotation takes over the notes typed there. Its terms are the bill's own. */
export function footNotesForBill(quote: Doc): string | null {
  return typed(quote.footNotes) ? footNotesOf(quote) : null;
}
