import { NextResponse } from "next/server";
import { getActorFromRequestAsync, requireAuthenticatedAsync, requireSuperAdminAsync } from "@/lib/auth/serverAuth";
import store from "@/lib/db/store";
import { friendlyApiError } from "@/lib/db/friendlyError";
import { withRequestKey } from "@/lib/idempotency/server";

/** GET: one company. A Super Admin also gets `nextBill` (the number the next bill gets this financial year). */
export async function GET(
  req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const denied = await requireAuthenticatedAsync(req);
  if (denied) return denied;
  try {
    const { id } = await params;
    const company = await store.getCompany(id);
    if (!company) {
      return NextResponse.json({ error: "Company not found" }, { status: 404 });
    }
    if ((await getActorFromRequestAsync(req)).role === "SUPER_ADMIN") {
      const nextBill = await store.getNextBillNumberInfo(company.id).catch(() => null);
      return NextResponse.json({ ...company, nextBill });
    }
    return NextResponse.json(company);
  } catch (err: any) {
    return NextResponse.json({ error: friendlyApiError(err) }, { status: 400 });
  }
}

/** DELETE: remove a company with no bills, quotations or delivery challans (Super Admin only). */
export const DELETE = withRequestKey(async function DELETE(
  req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const denied = await requireSuperAdminAsync(req);
  if (denied) return denied;
  try {
    const role = (await getActorFromRequestAsync(req)).role;
    const { id } = await params;
    const result = await store.deleteCompany(id, role);
    return NextResponse.json(result);
  } catch (err: any) {
    return NextResponse.json({ error: friendlyApiError(err) }, { status: 400 });
  }
});

/**
 * PUT: change a company (Super Admin only), including switching it on/off ({ isActive }).
 * { nextBillNumber: n } sets the number the next bill of the current financial year gets.
 * The running counters are not changed here: bills, quotations and delivery challans number themselves.
 */
export const PUT = withRequestKey(async function PUT(
  req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const denied = await requireSuperAdminAsync(req);
  if (denied) return denied;
  try {
    const actor = await getActorFromRequestAsync(req);
    const role = actor.role;
    const { id } = await params;
    const body = await req.json().catch(() => ({}));
    if (!body || typeof body !== "object") return NextResponse.json({ error: "Nothing to save." }, { status: 400 });
    const {
      id: _id,
      createdAt: _createdAt,
      updatedAt: _updatedAt,
      nextInvoiceNo: _nextInvoiceNo,
      nextQuotationNo: _nextQuotationNo,
      nextGatePassNo: _nextGatePassNo,
      nextBill: _nextBill,
      nextBillNumber,
      ...updates
    } = body as Record<string, any>;
    void _id; void _createdAt; void _updatedAt; void _nextInvoiceNo; void _nextQuotationNo; void _nextGatePassNo; void _nextBill;

    const company = await store.getCompany(id);
    if (!company) return NextResponse.json({ error: "Company not found" }, { status: 404 });

    let updated = company;
    if (Object.keys(updates).length > 0) {
      // A changed name, address, phone or bank details also show on old bills and quotations (not the GSTIN)
      updated = await store.updateCompany(id, updates, role as any, actor.name || actor.username || null);
    }
    let nextBill = null;
    if (nextBillNumber !== undefined && nextBillNumber !== null && String(nextBillNumber).trim() !== "") {
      const n = Number(String(nextBillNumber).trim());
      const current = await store.getNextBillNumberInfo(id);
      if (n !== current.nextNo) {
        nextBill = await store.setNextBillNumber(id, n, role);
      } else {
        nextBill = current;
      }
    }
    return NextResponse.json({ ...updated, nextBill: nextBill ?? (await store.getNextBillNumberInfo(id).catch(() => null)) });
  } catch (err: any) {
    return NextResponse.json({ error: friendlyApiError(err) }, { status: 400 });
  }
});
