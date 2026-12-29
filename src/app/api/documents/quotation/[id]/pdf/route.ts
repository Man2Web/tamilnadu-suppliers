import store from "@/lib/db/store";
import { generateQuotationPDF } from "@/lib/pdf/generator";
import { getActorFromRequestAsync, checkAnyPermissionGuardAsync } from "@/lib/auth/serverAuth";
import { ROUTE_PERMISSIONS } from "@/lib/auth/routePermissions";
import { friendlyApiError } from "@/lib/db/friendlyError";
import { paperOf } from "@/lib/pdf/paper";
import { documentDenied, documentErrorResponse, pdfFileResponse } from "@/lib/pdf/pdfResponse";

export async function GET(
  req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const denied = await checkAnyPermissionGuardAsync(req, [...ROUTE_PERMISSIONS.quotationPdf]);
  if (denied) return documentDenied(req, denied);
  try {
    const { id } = await params;
    const quotation = await store.getQuotation(id);
    if (!quotation) {
      return documentErrorResponse(req, 404, "This quotation was not found. It may have been deleted.");
    }

    const doc = generateQuotationPDF(quotation, paperOf(req));
    const pdfBuffer = Buffer.from(doc.output("arraybuffer"));

    // ?share=1: the PDF is only being made ready for WhatsApp; the send itself is recorded by /api/whatsapp/share
    const forShare = new URL(req.url).searchParams.get("share") === "1";
    const actor = await getActorFromRequestAsync(req);
    if (!forShare) await store.recordAuditLog({
      entityType: "QUOTATION",
      entityId: quotation.id,
      entityNumber: quotation.quotationNumber,
      customerName: quotation.customerName,
      action: "QUOTATION_PDF_GENERATED",
      actionLabel: "Quotation PDF Generated",
      actor,
      details: {
        summary: `Generated PDF for quotation #${quotation.quotationNumber}`,
      },
    });

    return pdfFileResponse(req, pdfBuffer, `Quotation_${quotation.quotationNumber}`);
  } catch (err: any) {
    return documentErrorResponse(req, 500, friendlyApiError(err));
  }
}
