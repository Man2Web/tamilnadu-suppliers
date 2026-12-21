// ============================================================================
// Which company a record belongs to, for company-wise reports.
//
// The "main company" is the first company that is switched on, oldest first
// (by when it was added). Expenses and purchases are filled in with it, and an
// expense or purchase saved without a company counts for it. The migration
// supabase/migrations/20261223_expense_company.sql uses the same rule in SQL.
// ============================================================================

export interface CompanyLike {
  id: string;
  isActive?: boolean | null;
  createdAt?: string | null;
}

const when = (v?: string | null) => {
  const t = Date.parse(String(v || ""));
  return Number.isFinite(t) ? t : Number.MAX_SAFE_INTEGER;
};

/** The first switched-on company, oldest first; if none is switched on, the oldest company. Null when there are none. */
export function mainCompany<T extends CompanyLike>(companies: T[]): T | null {
  const sorted = [...companies].sort(
    (a, b) =>
      Number(b.isActive !== false) - Number(a.isActive !== false) || when(a.createdAt) - when(b.createdAt) || String(a.id).localeCompare(String(b.id))
  );
  return sorted[0] || null;
}

/** The company an expense or purchase counts for: its own, or the main company when it has none. */
export const recordCompanyId = (companyId: string | null | undefined, mainCompanyId: string | null | undefined): string | null =>
  (companyId && String(companyId).trim()) || mainCompanyId || null;

/** The name shown for a company in lists and report titles. */
export const companyLabel = (c: { name?: string | null; displayName?: string | null }) => String(c.displayName || c.name || "").trim() || "Company";

/**
 * The company chosen for a report (?companyId=). Empty or "all" means all companies together.
 * An id that is not a company is refused, so a wrong link never shows another company's figures.
 */
export function pickReportCompany<T extends { id: string; name?: string | null; displayName?: string | null }>(
  companies: T[],
  asked: string | null | undefined
): { company: T | null; error: string | null } {
  const id = String(asked || "").trim();
  if (!id || id === "all") return { company: null, error: null };
  const company = companies.find((c) => c.id === id);
  if (!company) return { company: null, error: "That company was not found. Choose the company again." };
  return { company, error: null };
}
