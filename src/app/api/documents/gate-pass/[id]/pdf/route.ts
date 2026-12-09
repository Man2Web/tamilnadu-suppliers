import { NextResponse } from "next/server";
import store from "@/lib/db/store";
import { checkAnyPermissionGuardAsync } from "@/lib/auth/serverAuth";
import { friendlyApiError } from "@/lib/db/friendlyError";
import { GATE_PASS_PRINT_PERMISSIONS, gatePassPdfResponse } from "@/lib/pdf/gatePassResponse";

/** Gate pass for staff: items and quantities only, no rates. */
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const denied = await checkAnyPermissionGuardAsync(req, GATE_PASS_PRINT_PERMISSIONS);
  if (denied) return denied;
  try {
    const { id } = await params;
    const gatePass = await store.getGatePass(id);
    if (!gatePass) return NextResponse.json({ error: "Gate pass not found" }, { status: 404 });
    const bill = gatePass.billId ? await store.getBill(gatePass.billId) : null;
    return await gatePassPdfResponse(req, [gatePass], bill);
  } catch (err) {
    return NextResponse.json({ error: friendlyApiError(err) }, { status: 500 });
  }
}
