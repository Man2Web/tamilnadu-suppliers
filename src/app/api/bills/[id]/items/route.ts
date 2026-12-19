import { NextResponse } from "next/server";
import store from "@/lib/db/store";
import { checkPermissionGuardAsync, getActorFromRequestAsync } from "@/lib/auth/serverAuth";
import { friendlyApiError } from "@/lib/db/friendlyError";

/**
 * "Change items" on the bill page: the full list of item lines after the change.
 * Each line is { id } for a line already on the bill (with its new quantity and rate), or { productId } for a new item.
 * Lines left out are removed. The server works the totals out again and refuses anything unsafe.
 */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const denied = await checkPermissionGuardAsync(req, "bills:amend");
  if (denied) return denied;

  try {
    const actor = await getActorFromRequestAsync(req);
    const { id } = await params;
    const body = await req.json().catch(() => ({}));
    const lines = Array.isArray(body?.lines)
      ? body.lines.map((l: any) => ({
          id: typeof l?.id === "string" ? l.id : undefined,
          productId: typeof l?.productId === "string" ? l.productId : undefined,
          quantity: l?.quantity,
          unitPrice: l?.unitPrice,
        }))
      : null;
    if (!lines) return NextResponse.json({ error: "No items were sent. Open Change items again." }, { status: 400 });
    const bill = await store.changeBillItems(id, { lines }, actor);
    return NextResponse.json({ success: true, bill });
  } catch (err: any) {
    return NextResponse.json({ error: friendlyApiError(err) }, { status: 400 });
  }
}
