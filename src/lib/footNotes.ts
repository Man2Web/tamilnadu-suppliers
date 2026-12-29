// Notes at the bottom of a bill or quotation ("Note :" on the printed page). Staff can change them on the form.
// Until somebody does (footNotes is null), the usual line is printed, with any notes an old record brought along.

export const USUAL_NOTES = {
  bill: "Subject to Vellore Jurisdiction.",
  quotation: "Terms: 1. Quotation valid for 7 days. 2. Advance mandatory for reservation.",
} as const;

/** What fits at the foot of the page, also on half paper */
export const FOOT_MAX_LINES = 10;
export const FOOT_MAX_LETTERS = 600;

type Line = { entryType?: string | null; productId?: string | null; text?: string | null; itemName?: string | null; quantity?: number | null };
type Doc = {
  footNotes?: string | null;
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

/** The notes as they are printed, one per line. */
export function footNotesOf(d: Doc | null, kind: "bill" | "quotation"): string {
  if (d && d.footNotes !== null && d.footNotes !== undefined) return d.footNotes;
  return [...(d ? oldNotes(d) : []), USUAL_NOTES[kind]].join("\n");
}

/** Typed notes, tidied. Too many are refused, never cut off without a word. */
export function cleanFootNotes(v: unknown): string {
  const lines = String(v ?? "").replace(/\r/g, "").split("\n").map((l) => l.replace(/\s+/g, " ").trim()).filter(Boolean);
  const text = lines.join("\n");
  if (lines.length > FOOT_MAX_LINES || text.length > FOOT_MAX_LETTERS) throw new Error("The notes at the bottom are too long for the page. Make them shorter.");
  return text;
}

/** The bill made from a quotation takes over what was typed there, with the bill's own usual line instead of the quotation's. */
export function footNotesForBill(quote: Doc): string | null {
  if (quote.footNotes === null || quote.footNotes === undefined) return null;
  const typed = quote.footNotes.split("\n").filter((l) => l.trim() && key(l) !== key(USUAL_NOTES.quotation));
  if (typed.length === 0) return quote.footNotes.trim() ? null : "";
  const both = [...typed, USUAL_NOTES.bill];
  return both.length > FOOT_MAX_LINES || both.join("\n").length > FOOT_MAX_LETTERS ? typed.join("\n") : both.join("\n");
}
