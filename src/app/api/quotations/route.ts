import { NextResponse } from "next/server";
import { companyScope } from "@/lib/company/current";
import store from "@/lib/db/store";
import { getActorFromRequestAsync, checkPermissionGuardAsync, checkAnyPermissionGuardAsync } from "@/lib/auth/serverAuth";
import { ROUTE_PERMISSIONS } from "@/lib/auth/routePermissions";
import { friendlyApiError } from "@/lib/db/friendlyError";
import { phoneDigits } from "@/lib/utils/phone";
import { withRequestKey } from "@/lib/idempotency/server";

export async function GET(req: Request) {
  const denied = await checkAnyPermissionGuardAsync(req, [...ROUTE_PERMISSIONS.quotationRead]);
  if (denied) return denied;
  const actor = await getActorFromRequestAsync(req);
  if (!actor.isAuthenticated) {
    return NextResponse.json(
      { error: "You are signed out. Please sign in again.", code: actor.isSessionRejected ? "SESSION_REJECTED" : "UNAUTHENTICATED" },
      { status: 401 }
    );
  }

  const { searchParams } = new URL(req.url);
  const status = searchParams.get("status");
  const { scope, refused } = await companyScope(req);
  if (refused) return refused;

  let quotations = (await store.getQuotations()).filter((q) => scope.has(q.companyId));

  if (status) {
    quotations = quotations.filter((q) => q.status === status);
  }

  return NextResponse.json(quotations);
}

export const POST = withRequestKey(async function POST(req: Request) {
  const denied = await checkPermissionGuardAsync(req, "quotations:create");
  if (denied) return denied;
  try {
    const actor = await getActorFromRequestAsync(req);
    if (!actor.isAuthenticated) {
      return NextResponse.json(
        { error: "You are signed out. Please sign in again.", code: actor.isSessionRejected ? "SESSION_REJECTED" : "UNAUTHENTICATED" },
        { status: 401 }
      );
    }
    const body = await req.json();
    if (!body.companyId) {
      return NextResponse.json({ error: "Issuing company is required" }, { status: 400 });
    }
    // Only the customer name is needed. The phone may be left empty, but a typed phone must be a real 10-digit number.
    const customerName = String(body.customerName ?? "").trim();
    const customerPhone = String(body.customerPhone ?? "").trim();
    if (!customerName) {
      return NextResponse.json({ error: "Type the customer name." }, { status: 400 });
    }
    if (customerPhone && phoneDigits(customerPhone).length !== 10) {
      return NextResponse.json({ error: "Type a 10-digit phone number, or leave the phone empty." }, { status: 400 });
    }
    const quotation = await store.createQuotation({ ...body, customerName, customerPhone, actor });
    return NextResponse.json(quotation, { status: 201 });
  } catch (err: any) {
    return NextResponse.json({ error: friendlyApiError(err) }, { status: 400 });
  }
});
