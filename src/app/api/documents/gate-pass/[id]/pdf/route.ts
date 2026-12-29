import store from "@/lib/db/store";
import { checkAnyPermissionGuardAsync } from "@/lib/auth/serverAuth";
import { friendlyApiError } from "@/lib/db/friendlyError";
import { GATE_PASS_PRINT_PERMISSIONS, gatePassPdfResponse } from "@/lib/pdf/gatePassResponse";
import { documentDenied, documentErrorResponse } from "@/lib/pdf/pdfResponse";

/** Delivery challan for staff: items and quantities only, no rates. */
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const denied = await checkAnyPermissionGuardAsync(req, GATE_PASS_PRINT_PERMISSIONS);
  if (denied) return documentDenied(req, denied);
  try {
    const { id } = await params;
    const gatePass = await store.getGatePass(id);
    if (!gatePass) return documentErrorResponse(req, 404, "This delivery challan was not found.");
    const bill = gatePass.billId ? await store.getBill(gatePass.billId) : null;
    return await gatePassPdfResponse(req, [gatePass], bill);
  } catch (err) {
    return documentErrorResponse(req, 500, friendlyApiError(err));
  }
}
