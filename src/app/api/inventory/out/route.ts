import { NextResponse } from "next/server";
import { checkAnyPermissionGuardAsync, getActorFromRequestAsync } from "@/lib/auth/serverAuth";
import { ROUTE_PERMISSIONS } from "@/lib/auth/routePermissions";
import { friendlyApiError } from "@/lib/db/friendlyError";
import { bookedAhead, piecesOut } from "@/lib/inventory/stockStory";

/** GET /api/inventory/out: every item that is out now (bill, customer, place, return date), and every item booked ahead. */
export async function GET(req: Request) {
  const denied = await checkAnyPermissionGuardAsync(req, ["products:view", "inventory:availability"]);
  if (denied) return denied;
  try {
    const [out, booked] = await Promise.all([piecesOut(), bookedAhead()]);
    // Customers and bill numbers only for accounts that may see bills
    const actor = await getActorFromRequestAsync(req);
    if (!ROUTE_PERMISSIONS.billRead.some((p) => actor.hasPermission(p))) {
      return NextResponse.json({
        out: out.map((o) => ({ ...o, billId: null, billNumber: "", customerName: "", customerPhone: null })),
        booked: booked.map((b) => ({ ...b, id: "", number: "", customerName: "" })),
      });
    }
    return NextResponse.json({ out, booked });
  } catch (err) {
    return NextResponse.json({ error: friendlyApiError(err, "Could not load the goods that are out.") }, { status: 500 });
  }
}
