// ============================================================================
// One way to tell whether two items are the same: name + size, ignoring case and extra spaces.
// Used by the product store (add / edit), the product APIs, quick add and the Excel import.
// Safe to use in the browser too (no database access).
// ============================================================================

/** Trims, joins repeated spaces into one. Empty for null / undefined. */
export function cleanText(value: unknown): string {
  return String(value ?? "").trim().replace(/\s+/g, " ");
}

/** "Steel Plate " + "10  inch" -> "steel plate|10 inch" */
export function productKey(name: unknown, sizeSpec?: unknown): string {
  return `${cleanText(name).toLowerCase()}|${cleanText(sizeSpec).toLowerCase()}`;
}

/** Category used when none is chosen. */
export const DEFAULT_CATEGORY = "General";

/** Blank category -> "General"; otherwise the trimmed name. */
export function categoryOrDefault(value: unknown): string {
  return cleanText(value) || DEFAULT_CATEGORY;
}

/** Biggest number of pieces one stock entry, stock count line or new item may have. */
export const MAX_STOCK_QUANTITY = 1_000_000;
export const MAX_STOCK_QUANTITY_MESSAGE = "That number is too big. Type 1,000,000 or less.";

/** Item name with its size, e.g. "Chair – Plastic". */
export function productLabel(p: { name?: string | null; sizeSpec?: string | null }): string {
  const size = cleanText(p.sizeSpec);
  return `${cleanText(p.name)}${size ? " – " + size : ""}`;
}
