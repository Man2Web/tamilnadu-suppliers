import { NextResponse } from "next/server";
import { checkAnyPermissionGuardAsync, getActorFromRequestAsync } from "@/lib/auth/serverAuth";
import { isWaitingForOk } from "@/lib/statusLabels";
import { ROUTE_PERMISSIONS } from "@/lib/auth/routePermissions";
import store from "@/lib/db/store";
import {
  buildBillWhatsAppMessage,
  buildQuotationWhatsAppMessage,
  generateWhatsAppHandoffUrl,
  createWhatsAppLogRecord,
  whatsAppPdfFileName,
} from "@/lib/whatsapp/share";
import { friendlyApiError } from "@/lib/db/friendlyError";
import { withRequestKey } from "@/lib/idempotency/server";

export const POST = withRequestKey(async function POST(req: Request) {
  const denied = await checkAnyPermissionGuardAsync(req, [...ROUTE_PERMISSIONS.share]);
  if (denied) return denied;
  try {
    const body = await req.json();
    const { documentType, documentId } = body;
    // prepareOnly: just the message and file name (nothing is recorded). via SHARE_FILE: the PDF went through the
    // phone's share sheet, where staff choose the customer in WhatsApp, so a number is not needed.
    const prepareOnly = body.prepareOnly === true;
    const via: "SHARE_FILE" | "CHAT" = body.via === "SHARE_FILE" ? "SHARE_FILE" : "CHAT";
    const phone = typeof body.phone === "string" ? body.phone.trim() : "";
    const phoneOk = phone.replace(/\D/g, "").length >= 10;
    if (phone && !phoneOk) {
      return NextResponse.json({ error: "Type the customer's 10-digit WhatsApp number." }, { status: 400 });
    }
    if (!phone && !prepareOnly && via === "CHAT") {
      return NextResponse.json({ error: "Type the customer's WhatsApp number." }, { status: 400 });
    }

    let message = "";
    let docNumber = "";
    let recipientName = "";

    if (documentType === "BILL") {
      const bill = await store.getBill(documentId);
      if (!bill) return NextResponse.json({ error: "Bill not found" }, { status: 404 });
      message = buildBillWhatsAppMessage(bill);
      docNumber = bill.billNumber;
      recipientName = bill.customerName;
    } else if (documentType === "QUOTATION") {
      const quotation = await store.getQuotation(documentId);
      if (!quotation) return NextResponse.json({ error: "Quotation not found" }, { status: 404 });
      message = buildQuotationWhatsAppMessage(quotation);
      docNumber = quotation.quotationNumber;
      recipientName = quotation.customerName;
    } else {
      return NextResponse.json({ error: "Invalid document type" }, { status: 400 });
    }

    const fileName = whatsAppPdfFileName(documentType === "BILL" ? "Bill" : "Quotation", docNumber);
    const handoffUrl = phone ? generateWhatsAppHandoffUrl(phone, message) : null;
    if (prepareOnly) return NextResponse.json({ success: true, message, fileName, handoffUrl });

    const logRecord = createWhatsAppLogRecord(
      {
        recipientPhone: phone,
        recipientName,
        documentType,
        documentId,
        documentNumber: docNumber,
      },
      message
    );

    // Track status
    logRecord.status = "WINDOW_OPENED";

    // Sharing counts as sending: a bill stops being a Draft, a quotation is marked as sent.
    try {
      const actor = await getActorFromRequestAsync(req);
      if (documentType === "BILL") {
        await store.markBillSent(documentId, actor);
      } else {
        const quotation = await store.getQuotation(documentId);
        if (quotation && isWaitingForOk(quotation.status) && !quotation.convertedBillId) {
          await store.setQuotationStatus(documentId, "SENT", actor);
        }
      }
    } catch (markErr) {
      console.error("[whatsapp/share] Could not mark as sent:", markErr);
    }

    return NextResponse.json({
      success: true,
      handoffUrl,
      message,
      fileName,
      log: logRecord,
    });
  } catch (err: any) {
    return NextResponse.json({ error: friendlyApiError(err) }, { status: 500 });
  }
});
