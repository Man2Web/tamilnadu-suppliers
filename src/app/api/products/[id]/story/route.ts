import { NextResponse } from "next/server";
import { checkAnyPermissionGuardAsync, getActorFromRequestAsync } from "@/lib/auth/serverAuth";
import { ROUTE_PERMISSIONS } from "@/lib/auth/routePermissions";
import { friendlyApiError } from "@/lib/db/friendlyError";
import { itemStory } from "@/lib/inventory/stockStory";

/** GET /api/products/:id/story: the item, where its pieces are now, what is booked ahead, and its stock history. */
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const denied = await checkAnyPermissionGuardAsync(req, ["products:view", "inventory:availability"]);
  if (denied) return denied;
  try {
    const story = await itemStory((await params).id);
    if (!story) return NextResponse.json({ error: "This item was not found. It may have been deleted." }, { status: 404 });
    // Customers and bill numbers only for accounts that may see bills; the counts and dates are for everyone here
    const actor = await getActorFromRequestAsync(req);
    if (!ROUTE_PERMISSIONS.billRead.some((p) => actor.hasPermission(p))) {
      const hide = { billId: null, billNumber: "", customerName: "", customerPhone: null };
      return NextResponse.json({
        ...story,
        out: story.out.map((o) => ({ ...o, ...hide })),
        booked: story.booked.map((b) => ({ ...b, id: "", number: "", customerName: "" })),
        history: story.history.map((h) => ({ ...h, ...hide })),
      });
    }
    return NextResponse.json(story);
  } catch (err) {
    return NextResponse.json({ error: friendlyApiError(err, "Could not load this item.") }, { status: 500 });
  }
}
