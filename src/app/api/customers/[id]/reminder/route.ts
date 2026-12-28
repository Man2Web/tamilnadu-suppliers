import { NextResponse } from "next/server";
import store from "@/lib/db/store";
import { checkAnyPermissionGuardAsync, getActorFromRequestAsync } from "@/lib/auth/serverAuth";
import { friendlyApiError } from "@/lib/db/friendlyError";
import { customerBalanceNow, customerLiveBills, whatsAppNumber } from "@/lib/books/statement";
import { REMINDER_ACTION, REMINDER_LABEL, REMINDER_PERMISSIONS } from "@/lib/db/remindersStore";
import { formatINR } from "@/lib/calculations/financial";
import { withRequestKey } from "@/lib/idempotency/server";

/**
 * POST /api/customers/[id]/reminder: a payment reminder for everything this customer owes was sent on
 * WhatsApp from the statement page (the screen opens WhatsApp itself). Saved in the history of every bill
 * with money still to collect, so Money to collect shows "Reminded on" for those bills too.
 */
export const POST = withRequestKey(async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const denied = await checkAnyPermissionGuardAsync(req, [...REMINDER_PERMISSIONS]);
  if (denied) return denied;
  try {
    const { id } = await params;
    const customer = await store.getCustomer(id);
    if (!customer) return NextResponse.json({ error: "Customer not found." }, { status: 404 });
    if (!whatsAppNumber(customer.whatsapp, customer.mobile)) {
      return NextResponse.json({ error: "This customer has no phone number." }, { status: 400 });
    }

    const [bills, payments] = await Promise.all([store.getBills(), store.getPayments()]);
    const dueNow = customerBalanceNow(id, bills, payments);
    const owing = customerLiveBills(id, bills).filter((b) => Number(b.balanceDue || 0) > 0.005);
    if (dueNow <= 0.005 || owing.length === 0) {
      return NextResponse.json({ error: "Nothing is pending for this customer." }, { status: 400 });
    }

    const actor = await getActorFromRequestAsync(req);
    const phone = customer.whatsapp || customer.mobile;
    let remindedAt = new Date().toISOString();
    for (const bill of owing) {
      const log = await store.recordAuditLog({
        entityType: "BILL",
        entityId: bill.id,
        entityNumber: bill.billNumber,
        customerName: bill.customerName,
        action: REMINDER_ACTION,
        actionLabel: REMINDER_LABEL,
        actor,
        details: {
          summary: `Payment reminder for ${formatINR(dueNow)} (all pending bills) sent on WhatsApp to ${phone}`,
          balanceDue: Number(bill.balanceDue || 0),
          customerDue: dueNow,
          phone,
          from: "Customer statement",
        },
      });
      remindedAt = log.createdAt || remindedAt;
    }
    return NextResponse.json({ success: true, remindedAt, billCount: owing.length });
  } catch (err) {
    return NextResponse.json({ error: friendlyApiError(err, "Could not save the reminder.") }, { status: 500 });
  }
});
