import { NextResponse } from "next/server";
import store from "@/lib/db/store";
import { checkAnyPermissionGuardAsync } from "@/lib/auth/serverAuth";
import { friendlyApiError } from "@/lib/db/friendlyError";
import { GATE_PASS_PRINT_PERMISSIONS, gatePassPdfResponse } from "@/lib/pdf/gatePassResponse";

/** Gate pass(es) of a bill for staff: items and quantities only, no rates. One page per trip, oldest first. */
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const denied = await checkAnyPermissionGuardAsync(req, GATE_PASS_PRINT_PERMISSIONS);
  if (denied) return denied;
  try {
    const { id } = await params;
    const bill = await store.getBill(id);
    if (!bill) return NextResponse.json({ error: "Bill not found" }, { status: 404 });
    const gatePasses = (await store.getGatePassesByBillId(id))
      .filter((g) => (g.items || []).length > 0)
      .sort((a, b) => String(a.dispatchDate || a.createdAt).localeCompare(String(b.dispatchDate || b.createdAt)));
    if (gatePasses.length === 0) {
      return NextResponse.json({ error: "Goods for this bill have not been sent yet, so there is no gate pass." }, { status: 404 });
    }
    return await gatePassPdfResponse(req, gatePasses, bill);
  } catch (err) {
    return NextResponse.json({ error: friendlyApiError(err) }, { status: 500 });
  }
}
