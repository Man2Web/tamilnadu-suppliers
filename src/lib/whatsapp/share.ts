// ============================================================================
// WHATSAPP DOCUMENT SHARING ENGINE
// Web Handoff & WhatsApp Business Platform API Preparation
// ============================================================================

import { Bill, Quotation, WhatsAppLog } from "../types";
import { formatINR } from "../calculations/financial";
import { generateUuid } from "../utils/uuid";
import { quoteDateSummary } from "../calculations/quoteDates";

export interface WhatsAppShareOptions {
  recipientPhone: string;
  recipientName: string;
  documentType: "QUOTATION" | "BILL" | "GATE_PASS" | "RECEIPT";
  documentId: string;
  documentNumber: string;
  customNote?: string;
}

export function formatWhatsAppPhone(phone?: string | null): string {
  // Normalize phone number to 91XXXXXXXXXX. No phone: empty, so WhatsApp asks whom to send to.
  let cleaned = String(phone ?? "").replace(/[^0-9]/g, "");
  if (/^0*$/.test(cleaned)) return "";
  if (cleaned.length === 10) {
    cleaned = "91" + cleaned;
  }
  return cleaned;
}

/** "2026-11-26" -> "26-11-2026" for the message. */
const msgDate = (iso: unknown) => {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(iso ?? ""));
  return m ? `${m[3]}-${m[2]}-${m[1]}` : String(iso ?? "");
};

/** File name of the PDF sent on WhatsApp, e.g. "Bill_TNS-2026-27-0007.pdf" (no slashes). */
export function whatsAppPdfFileName(kind: "Bill" | "Quotation", documentNumber: string): string {
  return `${kind}_${String(documentNumber || "").replace(/[^A-Za-z0-9-]+/g, "-").replace(/^-+|-+$/g, "") || "document"}.pdf`;
}

/**
 * Message sent with the quotation PDF on WhatsApp. No link: the PDF itself goes with the message
 * (customers cannot open the app's links, they need a sign-in).
 */
export function buildQuotationWhatsAppMessage(quote: Quotation, _appUrl?: string): string {
  const comp = quote.companySnapshot || ({} as Quotation["companySnapshot"]);
  const compName = comp?.displayName || comp?.name || "Tamilnadu Suppliers";
  const dates = quoteDateSummary(quote);
  const phone = String(comp?.phone || "").trim();
  return (
    `*Quotation ${quote.quotationNumber} - ${compName}*\n\n` +
    `Dear ${quote.customerName},\n` +
    `Thank you for your enquiry. Please find our quotation attached (PDF).\n\n` +
    `Quotation No: ${quote.quotationNumber}\n` +
    `${dates.label}: ${dates.text.replace(/(\d{4})-(\d{2})-(\d{2})/g, "$3-$2-$1")}\n` +
    (quote.placeOfSupply ? `Place: ${quote.placeOfSupply}\n` : "") +
    `Total: ${formatINR(quote.grandTotal)}\n` +
    (quote.advanceRequired > 0 ? `Advance needed: ${formatINR(quote.advanceRequired)}\n` : "") +
    (quote.securityDepositRequired > 0 ? `Security deposit: ${formatINR(quote.securityDepositRequired)}\n` : "") +
    `\nPlease reply *OK* to confirm the booking.` +
    (phone ? `\nFor any questions, call ${phone}.` : "") +
    `\n\nThank you,\n${compName}`
  );
}

/**
 * Message sent with the bill PDF on WhatsApp. No link: the PDF itself goes with the message.
 */
export function buildBillWhatsAppMessage(bill: Bill, _appUrl?: string): string {
  const comp = bill.companySnapshot || ({} as Bill["companySnapshot"]);
  const compName = comp?.displayName || comp?.name || "Tamilnadu Suppliers";
  const paid = (Number(bill.amountPaid) || 0) + (Number(bill.advancePaid) || 0);
  const due = Number(bill.balanceDue) || 0;
  const phone = String(comp?.phone || "").trim();
  return (
    `*Bill ${bill.billNumber} - ${compName}*\n\n` +
    `Dear ${bill.customerName},\n` +
    `Please find your bill attached (PDF).\n\n` +
    `Bill No: ${bill.billNumber}\n` +
    `Date: ${msgDate(bill.billDate)}\n` +
    `Total: ${formatINR(bill.grandTotal)}\n` +
    (paid > 0 ? `Paid: ${formatINR(paid)}\n` : "") +
    (due > 0.005 ? `Balance to pay: ${formatINR(due)}\n` : "") +
    (phone ? `\nFor any questions, call ${phone}.` : "") +
    `\n\nThank you,\n${compName}`
  );
}

/**
 * Generates WhatsApp Click-to-Chat Web Handoff Link
 */
export function generateWhatsAppHandoffUrl(
  phone: string | null | undefined,
  message: string
): string {
  const cleanPhone = formatWhatsAppPhone(phone);
  const encoded = encodeURIComponent(message);
  return `https://wa.me/${cleanPhone}?text=${encoded}`;
}

/**
 * Creates a log record for WhatsApp sharing action
 */
export function createWhatsAppLogRecord(
  options: WhatsAppShareOptions,
  messagePayload: string,
  shareMethod: "HANDOFF_WEB" | "API_CLOUD" = "HANDOFF_WEB"
): WhatsAppLog {
  return {
    id: generateUuid(),
    documentType: options.documentType,
    documentId: options.documentId,
    documentNumber: options.documentNumber,
    recipientPhone: options.recipientPhone,
    recipientName: options.recipientName,
    shareMethod,
    status: "PREPARED",
    messagePayload,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };
}

export interface WhatsAppSharePayloadInput {
  customerPhone: string;
  customerName: string;
  documentNumber: string;
  documentType: "QUOTATION" | "BILL" | "GATE_PASS" | "RECEIPT";
  companyName: string;
  grandTotal: number;
  balanceDue?: number;
  documentUrl?: string;
}

export function formatWhatsAppMessage(input: WhatsAppSharePayloadInput): string {
  const docTitle = input.documentType === "BILL" ? "RENTAL BILL" : "RENTAL QUOTATION";
  return (
    `*${docTitle} - ${input.companyName}*\n\n` +
    `Dear ${input.customerName},\n` +
    `Your ${input.documentType.toLowerCase()} #${input.documentNumber} has been generated.\n` +
    `💰 Total: ₹${input.grandTotal.toLocaleString("en-IN")}\n` +
    (input.balanceDue !== undefined ? `⚖️ Balance Due: ₹${input.balanceDue.toLocaleString("en-IN")}\n` : "") +
    // No link: the PDF goes with the message (customers cannot open the app's links)
    "\n" +
    `Thank you for choosing ${input.companyName}!`
  );
}

export function generateWhatsAppSharePayload(input: WhatsAppSharePayloadInput): {
  phone: string;
  message: string;
  shareUrl: string;
} {
  const phone = formatWhatsAppPhone(input.customerPhone);
  const message = formatWhatsAppMessage(input);
  const shareUrl = `https://api.whatsapp.com/send?phone=${phone}&text=${encodeURIComponent(message)}`;
  return {
    phone,
    message,
    shareUrl,
  };
}

