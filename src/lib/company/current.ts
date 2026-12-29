// ============================================================================
// The company this phone or computer works in (Switch company at the top of the menu). Remembered in a cookie.
// Bills, quotations, customers, payments, deliveries, expenses and the dashboard show that company only.
// Items and stock are one godown for all companies.
// ============================================================================
import { NextResponse } from "next/server";
import store from "@/lib/db/store";
import modulesStore from "@/lib/db/modulesStore";
import type { Company } from "@/lib/types";
import type { EwayBill } from "@/lib/types/modules";
import { mainCompany, pickReportCompany, recordCompanyId } from "@/lib/books/companies";

export const COMPANY_COOKIE = "tns_company";

function cookieOf(req: Request, name: string): string {
  for (const part of (req.headers.get("cookie") || "").split(";")) {
    const at = part.indexOf("=");
    if (at > 0 && part.slice(0, at).trim() === name) {
      try {
        return decodeURIComponent(part.slice(at + 1).trim());
      } catch {
        return "";
      }
    }
  }
  return "";
}

/** The chosen company; the main company until somebody chooses. Null only when there is no company at all. */
export async function currentCompany(req: Request): Promise<{ company: Company | null; companies: Company[]; mainId: string | null }> {
  const companies = await store.getCompanies();
  const wanted = cookieOf(req, COMPANY_COOKIE);
  const main = mainCompany(companies);
  return { company: companies.find((c) => c.id === wanted) || main, companies, mainId: main?.id || null };
}

export interface CompanyScope {
  /** Null = all companies together (only with ?companyId=all). */
  id: string | null;
  /** The company of rows saved without one. */
  mainId: string | null;
  /** True for a record of the company being looked at. */
  has: (companyId: string | null | undefined) => boolean;
}

/**
 * Whose records a list shows: the company in the address (?companyId=, "all" = every company), or the chosen company.
 * A company that does not exist is refused, so a wrong link never shows an empty list as if it had no bills.
 */
export async function companyScope(req: Request): Promise<{ scope: CompanyScope; refused?: undefined } | { scope?: undefined; refused: NextResponse }> {
  const asked = (new URL(req.url).searchParams.get("companyId") || "").trim();
  const { company, companies, mainId } = await currentCompany(req);
  if (asked && asked !== "all" && !companies.some((c) => c.id === asked)) {
    return { refused: NextResponse.json({ error: "That company was not found. Choose the company again." }, { status: 400 }) };
  }
  const id = asked === "all" ? null : asked || company?.id || null;
  return { scope: { id, mainId, has: (companyId) => id === null || recordCompanyId(companyId, mainId) === id } };
}

/** E-way bills go with their bill's company (one typed without a bill belongs to the main company). */
export async function ewayBillsOf(scope: CompanyScope): Promise<EwayBill[]> {
  const [list, bills] = await Promise.all([modulesStore.getEwayBills(), store.getBills()]);
  const billCompany = new Map(bills.map((b) => [b.id, b.companyId]));
  return list.filter((e) => scope.has(e.billId ? billCompany.get(e.billId) : null));
}

/** The company a report is for: ?companyId= ("all" = every company together), or the chosen company. */
export async function reportCompany(req: Request) {
  const { company, companies } = await currentCompany(req);
  return pickReportCompany(companies, new URL(req.url).searchParams.get("companyId") || company?.id);
}
