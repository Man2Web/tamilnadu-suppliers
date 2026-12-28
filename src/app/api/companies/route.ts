import { NextResponse } from "next/server";
import store from "@/lib/db/store";
import { getActorFromRequestAsync, requireAuthenticatedAsync, requireSuperAdminAsync } from "@/lib/auth/serverAuth";
import { friendlyApiError } from "@/lib/db/friendlyError";
import { withRequestKey } from "@/lib/idempotency/server";

/**
 * GET: the companies (every signed-in person needs them to make bills and quotations).
 * GET ?withNextBill=1 (Super Admin, Companies page): each company also gets `nextBill`, the number its next
 * bill will get in the current financial year.
 */
export async function GET(req: Request) {
  const denied = await requireAuthenticatedAsync(req);
  if (denied) return denied;
  try {
    const companies = await store.getCompanies();
    const wantsNextBill = new URL(req.url).searchParams.get("withNextBill") === "1";
    if (!wantsNextBill || (await getActorFromRequestAsync(req)).role !== "SUPER_ADMIN") {
      return NextResponse.json(companies);
    }
    const withNext = await Promise.all(
      companies.map(async (c) => ({ ...c, nextBill: await store.getNextBillNumberInfo(c.id).catch(() => null) }))
    );
    return NextResponse.json(withNext);
  } catch (err) {
    return NextResponse.json({ error: friendlyApiError(err, "Could not load the companies.") }, { status: 500 });
  }
}

/** POST: add a company (Super Admin only). Change or delete a company at /api/companies/[id]. */
export const POST = withRequestKey(async function POST(req: Request) {
  const denied = await requireSuperAdminAsync(req);
  if (denied) return denied;

  try {
    const actor = await getActorFromRequestAsync(req);
    const body = await req.json();
    const newCompany = await store.createCompany(body, actor.role);
    return NextResponse.json(newCompany, { status: 201 });
  } catch (err: any) {
    return NextResponse.json({ error: friendlyApiError(err) }, { status: 400 });
  }
});
