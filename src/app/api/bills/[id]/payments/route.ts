import { NextResponse } from "next/server";
import store from "@/lib/db/store";
import { checkPermissionGuardAsync, getActorFromRequestAsync } from "@/lib/auth/serverAuth";
import { friendlyApiError } from "@/lib/db/friendlyError";
import { withRequestKey } from "@/lib/idempotency/server";

export const POST = withRequestKey(async function POST(
  req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  // Permission guard: Account must have permission to record payments
  const denied = await checkPermissionGuardAsync(req, "payments:record");
  if (denied) return denied;

  try {
    const actor = await getActorFromRequestAsync(req);
    const { id } = await params;
    const bill = await store.getBill(id);
    if (!bill) {
      return NextResponse.json({ error: "Bill not found" }, { status: 404 });
    }

    const body = await req.json().catch(() => ({}));
    if (!body?.amount || Number(body.amount) <= 0) {
      return NextResponse.json({ error: "Type an amount more than ₹0." }, { status: 400 });
    }

    // Only what the Payments panel asks for; the bill, customer, receipt number and who took it are set here
    const payment = await store.recordPayment({
      amount: body.amount,
      paymentType: body.paymentType,
      paymentMethod: body.paymentMethod ?? body.method,
      paymentDate: body.paymentDate,
      referenceNumber: body.referenceNumber,
      notes: body.notes,
      tdsAmount: body.tdsAmount,
      tdsPercent: body.tdsPercent,
      billId: id,
      companyId: bill.companyId,
      customerId: bill.customerId,
      customerName: bill.customerName,
      actor,
    });

    const updatedBill = await store.getBill(id);
    return NextResponse.json({ success: true, payment, bill: updatedBill }, { status: 201 });
  } catch (err: any) {
    return NextResponse.json({ error: friendlyApiError(err) }, { status: 400 });
  }
});
