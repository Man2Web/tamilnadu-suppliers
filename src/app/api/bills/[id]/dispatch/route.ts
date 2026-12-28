import { NextResponse } from "next/server";
import store from "@/lib/db/store";
import { getActorFromRequestAsync, checkAnyPermissionGuardAsync } from "@/lib/auth/serverAuth";
import { ROUTE_PERMISSIONS } from "@/lib/auth/routePermissions";
import { friendlyApiError } from "@/lib/db/friendlyError";
import { isImportedBill, IMPORTED_BILL_NO_DISPATCH } from "@/lib/excel/importedBill";
import { withRequestKey } from "@/lib/idempotency/server";

export const POST = withRequestKey(async function POST(
  req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const denied = await checkAnyPermissionGuardAsync(req, [...ROUTE_PERMISSIONS.dispatch]);
  if (denied) return denied;
  try {
    const actor = await getActorFromRequestAsync(req);
    const { id } = await params;
    const bill = await store.getBill(id);
    if (!bill) return NextResponse.json({ error: "Bill not found" }, { status: 404 });
    // Old bills from Import old records never send goods (the store refuses this too)
    if (isImportedBill(bill)) return NextResponse.json({ error: IMPORTED_BILL_NO_DISPATCH }, { status: 400 });

    const body = await req.json().catch(() => ({}));

    // What each item on the bill still has to go out: quantity on the bill − already sent on earlier trips
    const billLines: any[] =
      bill.documentLines && bill.documentLines.length > 0 ? bill.documentLines : (bill.branches || []).flatMap((b) => b.items || []);
    const toSend = new Map<string, { productId: string; itemName: string; sizeSpec?: string; ordered: number; sent: number }>();
    for (const l of billLines) {
      // Document notes are not goods: only product lines are sent
      if ((l.entryType || "product") === "note" || !l.productId) continue;
      const cur = toSend.get(l.productId) || { productId: l.productId, itemName: l.itemName, sizeSpec: l.sizeSpec, ordered: 0, sent: 0 };
      cur.ordered += Math.max(0, Number(l.quantity) || 0);
      toSend.set(l.productId, cur);
    }
    for (const gp of await store.getGatePassesByBillId(id)) {
      for (const gi of gp.items || []) {
        const cur = gi.productId ? toSend.get(gi.productId) : undefined;
        if (cur) cur.sent += Number(gi.quantityDispatched || 0);
      }
    }

    // The "Send goods" box sends { items: [{ productId, quantity }] }; with no list, everything still to send goes.
    // The store checks again (inside its lock) that no trip sends more than the bill has.
    const items = Array.isArray(body?.items)
      ? body.items.map((it: any) => {
          const line = toSend.get(it?.productId);
          return {
            productId: it?.productId,
            itemName: line?.itemName || it?.itemName,
            sizeSpec: line?.sizeSpec,
            quantityDispatched: it?.quantityDispatched ?? it?.quantity,
          };
        })
      : Array.from(toSend.values())
          .filter((l) => l.ordered - l.sent > 0)
          .map((l) => ({ productId: l.productId, itemName: l.itemName, sizeSpec: l.sizeSpec, quantityDispatched: l.ordered - l.sent }));

    const gatePass = await store.createGatePass({
      companyId: bill.companyId,
      customerId: bill.customerId,
      customerName: bill.customerName,
      destinationBranch: body.destinationBranch || bill.branches?.[0]?.branchName || "Main Branch",
      destinationAddress: body.destinationAddress || bill.customerAddress,
      billId: bill.id,
      expectedReturnDate: bill.expectedReturnDate,
      vehicleNumber: body.vehicleNumber || null,
      driverName: body.driverName || null,
      driverPhone: body.driverPhone || null,
      notes: body.notes || null,
      items,
      actor,
    });

    const updatedBill = await store.getBill(id);
    return NextResponse.json({ success: true, gatePass, bill: updatedBill });
  } catch (err: any) {
    return NextResponse.json({ error: friendlyApiError(err) }, { status: 400 });
  }
});
