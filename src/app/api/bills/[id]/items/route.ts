import { NextResponse } from "next/server";
import store from "@/lib/db/store";
import { checkPermissionGuardAsync, getActorFromRequestAsync } from "@/lib/auth/serverAuth";
import { friendlyApiError } from "@/lib/db/friendlyError";

/**
 * "Edit bill" on the bill page: the full list of item lines after the change, plus the charges and discount.
 * Each line is { id } for a line already on the bill (with its new quantity and rate), or { productId } for a new item.
 * Lines left out are removed. The server works the totals out again and refuses anything unsafe.
 * companyId (optional) moves the bill to another company: its GST and its bill number follow that company.
 * supplyState (optional): the state of the place; another state than the company's means IGST.
 * A finished bill can be edited by the owner or admin only.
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
          days: l?.days,
        }))
      : null;
    if (!lines) return NextResponse.json({ error: "No items were sent. Press Edit bill again." }, { status: 400 });
    const c = body?.charges && typeof body.charges === "object" ? body.charges : null;
    const charges = c
      ? {
          transportCharges: c.transportCharges,
          loadingCharges: c.loadingCharges,
          laborCharges: c.laborCharges,
          discountAmount: c.discountAmount,
          extraCharges: Array.isArray(c.extraCharges)
            ? c.extraCharges.slice(0, 50).map((x: any) => ({ id: typeof x?.id === "string" ? x.id : undefined, label: String(x?.label ?? ""), amount: x?.amount }))
            : undefined,
        }
      : undefined;
    const allowFinished = actor.role === "SUPER_ADMIN" || actor.role === "ADMIN";
    const companyId = typeof body?.companyId === "string" && body.companyId ? body.companyId : undefined;
    const supplyState = typeof body?.supplyState === "string" && body.supplyState.trim() ? body.supplyState.trim().slice(0, 60) : undefined;
    const bill = await store.changeBillItems(id, { lines, charges, companyId, supplyState, allowFinished }, actor);
    return NextResponse.json({ success: true, bill });
  } catch (err: any) {
    return NextResponse.json({ error: friendlyApiError(err) }, { status: 400 });
  }
}
