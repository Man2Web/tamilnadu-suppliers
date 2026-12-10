import store from "@/lib/db/store";
import { generateBillPDF } from "@/lib/pdf/generator";
import { getActorFromRequestAsync, checkAnyPermissionGuardAsync } from "@/lib/auth/serverAuth";
import { ROUTE_PERMISSIONS } from "@/lib/auth/routePermissions";
import { friendlyApiError } from "@/lib/db/friendlyError";
import { documentDenied, documentErrorResponse, pdfFileResponse } from "@/lib/pdf/pdfResponse";

export async function GET(
  req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const denied = await checkAnyPermissionGuardAsync(req, [...ROUTE_PERMISSIONS.billPdf]);
  if (denied) return documentDenied(req, denied);
  try {
    const { id } = await params;
    const bill = await store.getBill(id);
    if (!bill) {
      return documentErrorResponse(req, 404, "This bill was not found. It may have been deleted.");
    }

    const doc = generateBillPDF(bill);
    const pdfBuffer = Buffer.from(doc.output("arraybuffer"));

    const actor = await getActorFromRequestAsync(req);
    await store.recordAuditLog({
      entityType: "BILL",
      entityId: bill.id,
      entityNumber: bill.billNumber,
      customerName: bill.customerName,
      action: "BILL_PDF_GENERATED",
      actionLabel: "Bill PDF Generated",
      actor,
      details: {
        summary: `Generated PDF for bill #${bill.billNumber}`,
      },
    });

    return pdfFileResponse(req, pdfBuffer, `Bill_${bill.billNumber}`);
  } catch (err: any) {
    return documentErrorResponse(req, 500, friendlyApiError(err));
  }
}
