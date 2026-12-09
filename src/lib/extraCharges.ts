// Named extra charges that staff add themselves on an order or bill (for example "Generator rent" or "Decoration").
// Their total is stored as otherCharges, so every existing total, tax and balance calculation keeps working.

export interface ExtraCharge {
  id: string;
  label: string;
  amount: number;
}

const round2 = (n: number) => Math.round(n * 100) / 100;

/** Keeps only charges with a name or an amount; trims names, rounds amounts, never negative. */
export function cleanExtraCharges(list: unknown): ExtraCharge[] {
  if (!Array.isArray(list)) return [];
  return list
    .map((c, i) => {
      const raw = (c || {}) as Partial<ExtraCharge>;
      const amount = round2(Math.max(0, Number(raw.amount) || 0));
      const label = String(raw.label ?? "").trim().slice(0, 80);
      return { id: String(raw.id || `charge-${i + 1}`), label: label || "Other charges", amount };
    })
    .filter((c) => c.amount > 0);
}

export function extraChargesTotal(list: ExtraCharge[] | null | undefined): number {
  return round2((list || []).reduce((sum, c) => sum + (Number(c.amount) || 0), 0));
}

/**
 * Lines to print for "other charges": each named charge, plus one "Other charges" line for any part of the old single
 * amount that has no name (orders and bills saved before named charges existed).
 */
export function otherChargeLines(doc: { otherCharges?: number | null; extraCharges?: ExtraCharge[] | null }): { label: string; amount: number }[] {
  const named = cleanExtraCharges(doc.extraCharges);
  const rest = round2((Number(doc.otherCharges) || 0) - extraChargesTotal(named));
  const lines = named.map((c) => ({ label: c.label, amount: c.amount }));
  if (rest > 0.004) lines.push({ label: "Other charges", amount: rest });
  return lines;
}
