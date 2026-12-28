import { NextResponse } from "next/server";
import store from "@/lib/db/store";
import { checkPermissionGuardAsync, getActorFromRequestAsync } from "@/lib/auth/serverAuth";
import { friendlyApiError } from "@/lib/db/friendlyError";
import { withRequestKey } from "@/lib/idempotency/server";

/**
 * Change "Billed to" (customerName, customerPhone, customerAddress, customerGstin) and "Shipped to"
 * (shipToName, shipToAddress; empty = same as Billed to) on one bill. Only this bill changes.
 * A finished bill can be changed by the owner or admin only.
 */
export const POST = withRequestKey(async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const denied = await checkPermissionGuardAsync(req, "bills:amend");
  if (denied) return denied;

  try {
    const actor = await getActorFromRequestAsync(req);
    const { id } = await params;
    const body = await req.json().catch(() => ({}));
    const str = (v: unknown) => (typeof v === "string" ? v : "");
    const bill = await store.changeBillParties(
      id,
      {
        customerName: str(body?.customerName),
        customerPhone: str(body?.customerPhone),
        customerAddress: str(body?.customerAddress),
        customerGstin: str(body?.customerGstin),
        shipToName: str(body?.shipToName),
        shipToAddress: str(body?.shipToAddress),
        allowFinished: actor.role === "SUPER_ADMIN" || actor.role === "ADMIN",
      },
      actor
    );
    return NextResponse.json({ success: true, bill });
  } catch (err: any) {
    return NextResponse.json({ error: friendlyApiError(err) }, { status: 400 });
  }
});
