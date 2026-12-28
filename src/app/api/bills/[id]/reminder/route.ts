import { NextResponse } from "next/server";
import store from "@/lib/db/store";
import { checkAnyPermissionGuardAsync, getActorFromRequestAsync } from "@/lib/auth/serverAuth";
import { friendlyApiError } from "@/lib/db/friendlyError";
import { isLiveBill } from "@/lib/books/dashboard";
import { whatsAppNumber } from "@/lib/books/statement";
import { REMINDER_ACTION, REMINDER_LABEL, REMINDER_PERMISSIONS } from "@/lib/db/remindersStore";
import { formatINR } from "@/lib/calculations/financial";
import { withRequestKey } from "@/lib/idempotency/server";

/**
 * POST /api/bills/[id]/reminder: a payment reminder for this bill was sent on WhatsApp (the screen opens
 * WhatsApp itself). Saved in the bill's history so Money to collect can show "Reminded on".
 */
export const POST = withRequestKey(async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const denied = await checkAnyPermissionGuardAsync(req, [...REMINDER_PERMISSIONS]);
  if (denied) return denied;
  try {
    const { id } = await params;
    const bill = await store.getBill(id);
    if (!bill) return NextResponse.json({ error: "Bill not found." }, { status: 404 });
    if (!isLiveBill(bill)) return NextResponse.json({ error: "This bill is cancelled or not sent yet, so no reminder is needed." }, { status: 400 });
    const balance = Math.round(Number(bill.balanceDue || 0) * 100) / 100;
    if (balance <= 0.005) return NextResponse.json({ error: "Nothing is pending on this bill." }, { status: 400 });
    const phone = whatsAppNumber(bill.customerPhone);
    if (!phone) return NextResponse.json({ error: "This bill has no phone number." }, { status: 400 });

    const actor = await getActorFromRequestAsync(req);
    const log = await store.recordAuditLog({
      entityType: "BILL",
      entityId: bill.id,
      entityNumber: bill.billNumber,
      customerName: bill.customerName,
      action: REMINDER_ACTION,
      actionLabel: REMINDER_LABEL,
      actor,
      details: {
        summary: `Payment reminder for ${formatINR(balance)} sent on WhatsApp to ${bill.customerPhone}`,
        balanceDue: balance,
        phone: bill.customerPhone,
        from: "Money to collect",
      },
    });
    return NextResponse.json({ success: true, remindedAt: log.createdAt });
  } catch (err) {
    return NextResponse.json({ error: friendlyApiError(err, "Could not save the reminder.") }, { status: 500 });
  }
});
