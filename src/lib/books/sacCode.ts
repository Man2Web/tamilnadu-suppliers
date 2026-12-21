// SAC code of a company's service (the HSN/SAC summary of the GST report shows it).
// Renting tents, chairs and other goods is usually 997319 or 997329 – the CA confirms which.

/** The SAC code as saved: spaces removed, "" when none. */
export const cleanSacCode = (v: unknown): string => String(v ?? "").replace(/\s+/g, "");

/** What is wrong with a typed SAC code, in plain words, or null when it is fine (an empty code is fine). */
export function sacCodeProblem(v: unknown): string | null {
  const code = cleanSacCode(v);
  if (!code) return null;
  return /^\d{4,8}$/.test(code) ? null : "The SAC code must be 4 to 8 numbers, for example 997319.";
}
