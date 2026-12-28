import { phoneDigits } from "@/lib/utils/phone";
import { NextResponse } from "next/server";
import store from "@/lib/db/store";
import { getActorFromRequestAsync, checkAnyPermissionGuardAsync } from "@/lib/auth/serverAuth";
import { ROUTE_PERMISSIONS } from "@/lib/auth/routePermissions";
import { friendlyApiError } from "@/lib/db/friendlyError";
import { withRequestKey } from "@/lib/idempotency/server";

export async function GET(req: Request) {
  const denied = await checkAnyPermissionGuardAsync(req, [...ROUTE_PERMISSIONS.billRead]);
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
  const companyId = searchParams.get("companyId");

  let bills = await store.getBills();

  if (status) {
    if (status === "ISSUED" || status === "ACTIVE") {
      bills = bills.filter((b) => b.status === "ISSUED" || b.status === "ACTIVE");
    } else {
      bills = bills.filter((b) => b.status === status);
    }
  }
  if (companyId) {
    // A wrong company never shows an empty list as if it had no bills.
    if (!(await store.getCompanies()).some((c) => c.id === companyId)) {
      return NextResponse.json({ error: "That company was not found. Choose the company again." }, { status: 400 });
    }
    bills = bills.filter((b) => b.companyId === companyId);
  }

  return NextResponse.json(bills);
}

export const POST = withRequestKey(async function POST(req: Request) {
  const denied = await checkAnyPermissionGuardAsync(req, [...ROUTE_PERMISSIONS.billCreate]);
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
    // Only the customer name is needed. A typed phone must be a real 10-digit number.
    if (!String(body.customerName || "").trim()) {
      return NextResponse.json({ error: "Type the customer name." }, { status: 400 });
    }
    if (String(body.customerPhone || "").trim() && phoneDigits(body.customerPhone).length !== 10) {
      return NextResponse.json({ error: "Type a 10-digit phone number, or leave the phone empty." }, { status: 400 });
    }
    // A bill is linked to a quotation only by making it from an OK'd quotation, never from this form.
    // It also starts as a Draft until it is shared, printed or marked as sent, and its number always comes from the
    // company's own series. The company must be switched on, and the advance cannot be more than the bill total.
    const fields = Object.fromEntries(
      Object.entries(body).filter(([k]) => !["sourceQuotationId", "sentAt", "sentBy", "billNumber"].includes(k))
    );
    const bill = await store.createBill({ ...fields, actor });
    return NextResponse.json(bill, { status: 201 });
  } catch (err: any) {
    return NextResponse.json({ error: friendlyApiError(err) }, { status: 400 });
  }
});
