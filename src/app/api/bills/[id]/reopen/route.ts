import { NextResponse } from "next/server";
import store from "@/lib/db/store";
import { getActorFromRequestAsync } from "@/lib/auth/serverAuth";
import { friendlyApiError } from "@/lib/db/friendlyError";
import { withRequestKey } from "@/lib/idempotency/server";

export const POST = withRequestKey(async function POST(
  req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const actor = await getActorFromRequestAsync(req);
  if (!actor.isAuthenticated) {
    return NextResponse.json(
      { error: "Please log in again." },
      { status: 401 }
    );
  }

  if (actor.role !== "SUPER_ADMIN" && actor.role !== "ADMIN") {
    return NextResponse.json(
      { error: "Only the owner or admin can open a finished bill again." },
      { status: 403 }
    );
  }

  try {
    const { id } = await params;
    const body = await req.json().catch(() => ({}));
    const reason = body.reason || "Opened again to correct a mistake";
    const bill = await store.reopenBill(id, reason, actor);

    return NextResponse.json({
      success: true,
      message: `Bill ${bill.billNumber} is open again.`,
      bill,
    });
  } catch (err: any) {
    return NextResponse.json(
      { error: friendlyApiError(err, "Could not open the bill again.") },
      { status: 400 }
    );
  }
});
