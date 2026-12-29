import { NextResponse } from "next/server";
import { getActorFromRequestAsync } from "@/lib/auth/serverAuth";
import { isCookieSecureForRequest } from "@/lib/auth/session";
import { COMPANY_COOKIE, currentCompany } from "@/lib/company/current";
import { companyLabel } from "@/lib/books/companies";
import { friendlyApiError } from "@/lib/db/friendlyError";
import type { Company } from "@/lib/types";

const signedOut = () => NextResponse.json({ error: "You are signed out. Please sign in again." }, { status: 401 });
const shown = (c: Company, mainId: string | null) => ({ id: c.id, name: companyLabel(c), isActive: c.isActive !== false, isMain: c.id === mainId, logoUrl: c.logoUrl || null });

/** The companies to switch between, and the one this phone or computer works in. */
export async function GET(req: Request) {
  if (!(await getActorFromRequestAsync(req)).isAuthenticated) return signedOut();
  try {
    const { company, companies, mainId } = await currentCompany(req);
    // Switched-off companies last: their old bills can still be looked at
    const list = [...companies.filter((c) => c.isActive !== false), ...companies.filter((c) => c.isActive === false)];
    return NextResponse.json({ current: company ? shown(company, mainId) : null, companies: list.map((c) => ({ ...shown(c, mainId), logoUrl: null })) }, { headers: { "Cache-Control": "private, no-store" } });
  } catch (err) {
    return NextResponse.json({ error: friendlyApiError(err, "Could not load the companies.") }, { status: 500 });
  }
}

/** Switch company: POST { id }. Only this phone or computer changes, and nothing in the records. */
export async function POST(req: Request) {
  if (!(await getActorFromRequestAsync(req)).isAuthenticated) return signedOut();
  try {
    const id = String((await req.json().catch(() => null))?.id || "");
    const company = (await currentCompany(req)).companies.find((c) => c.id === id);
    if (!company) return NextResponse.json({ error: "That company was not found. Refresh the page and choose again." }, { status: 400 });
    const res = NextResponse.json({ ok: true });
    res.cookies.set(COMPANY_COOKIE, company.id, { httpOnly: true, sameSite: "lax", secure: isCookieSecureForRequest(req), path: "/", maxAge: 60 * 60 * 24 * 365 });
    return res;
  } catch (err) {
    return NextResponse.json({ error: friendlyApiError(err, "Could not switch the company. Try again.") }, { status: 500 });
  }
}
