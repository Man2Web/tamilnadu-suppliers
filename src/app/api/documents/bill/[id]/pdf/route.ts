import store from "@/lib/db/store";
import { generateBillPDF } from "@/lib/pdf/generator";
import { getActorFromRequestAsync, checkAnyPermissionGuardAsync } from "@/lib/auth/serverAuth";
import { ROUTE_PERMISSIONS } from "@/lib/auth/routePermissions";
import { friendlyApiError } from "@/lib/db/friendlyError";
import { paperOf } from "@/lib/pdf/paper";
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

    const doc = generateBillPDF(bill, paperOf(req));
    const pdfBuffer = Buffer.from(doc.output("arraybuffer"));

    // ?share=1: the PDF is only being made ready for WhatsApp; the send itself is recorded by /api/whatsapp/share
    if (new URL(req.url).searchParams.get("share") === "1") {
      return pdfFileResponse(req, pdfBuffer, `Bill_${bill.billNumber}`);
    }

    // History and the "sent" mark must never stop the bill from opening
    let actor: Awaited<ReturnType<typeof getActorFromRequestAsync>> | undefined;
    try {
      actor = await getActorFromRequestAsync(req);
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
    } catch (auditErr) {
      console.error("[bill pdf] Could not record the print in history:", auditErr);
    }

    // Printing or downloading a bill counts as sending it: it is no longer a Draft (a changed bill counts as sent again)
    if (bill.status !== "CANCELLED" && (!bill.sentAt || bill.changedAfterSentAt)) {
      try {
        await store.markBillSent(bill.id, actor);
      } catch (markErr) {
        console.error("[bill pdf] Could not mark the bill as sent:", markErr);
      }
    }

    return pdfFileResponse(req, pdfBuffer, `Bill_${bill.billNumber}`);
  } catch (err) {
    return documentErrorResponse(req, 500, friendlyApiError(err));
  }
}
