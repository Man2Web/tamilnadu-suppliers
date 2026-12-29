import { NextResponse } from "next/server";
import { checkAnyPermissionGuardAsync, getActorFromRequestAsync } from "@/lib/auth/serverAuth";
import { ROUTE_PERMISSIONS } from "@/lib/auth/routePermissions";
import { recordCompanyId, mainCompany } from "@/lib/books/companies";
import store from "@/lib/db/store";
import { friendlyApiError } from "@/lib/db/friendlyError";
import { findCustomerByPhone, phoneDigits } from "@/lib/utils/phone";
import { checkCustomerFields } from "@/lib/utils/customerFields";
import { withRequestKey } from "@/lib/idempotency/server";

export async function GET(
  req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const denied = await checkAnyPermissionGuardAsync(req, [...ROUTE_PERMISSIONS.customerRead]);
  if (denied) return denied;
  try {
    const { id } = await params;
    const customer = await store.getCustomer(id);
    if (!customer) {
      return NextResponse.json({ error: "Customer not found" }, { status: 404 });
    }

    const allBills = await store.getBills();
    const bills = allBills.filter((b) => b.customerId === id);
    const totalBills = bills.length;
    const outstandingBalance = bills.reduce((sum, b) => {
      if (b.status === "CANCELLED") return sum;
      return sum + (b.balanceDue || 0);
    }, 0);

    return NextResponse.json({
      ...customer,
      totalBills,
      outstandingBalance: Math.max(0, Math.round(outstandingBalance * 100) / 100),
      customerType: customer.gstin ? "With GST no." : "Without GST no.",
      status: customer.isActive ? "Active" : "Inactive",
    });
  } catch (err: any) {
    return NextResponse.json({ error: friendlyApiError(err) }, { status: 500 });
  }
}

export const PUT = withRequestKey(async function PUT(
  req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const denied = await checkAnyPermissionGuardAsync(req, [...ROUTE_PERMISSIONS.customerEdit]);
  if (denied) return denied;
  try {
    const { id } = await params;
    const body = await req.json();
    const saved = await store.getCustomer(id);
    if (!saved) return NextResponse.json({ error: "Customer not found" }, { status: 404 });

    // Only the name is needed; a phone, WhatsApp number, GST no. or email that is typed (or changed) must be right
    const checked = checkCustomerFields(body && typeof body === "object" ? body : {}, saved);
    if ("error" in checked) return NextResponse.json({ error: checked.error }, { status: 400 });
    const fields = checked.fields;

    // One phone, one customer in a company: changing the phone to one saved for someone else is refused (an empty phone is fine)
    if (typeof fields.mobile === "string" && phoneDigits(fields.mobile) && phoneDigits(fields.mobile) !== phoneDigits(saved.mobile)) {
      const mainId = mainCompany(await store.getCompanies())?.id;
      const sameCompany = (await store.getCustomers()).filter((c) => recordCompanyId(c.companyId, mainId) === recordCompanyId(saved.companyId, mainId));
      const owner = findCustomerByPhone(sameCompany, fields.mobile, id);
      if (owner) {
        return NextResponse.json({ error: `This phone number is already saved for ${owner.name}.` }, { status: 400 });
      }
    }

    // A changed name, phone or address also goes on the customer's old bills and quotations (not the GST no.)
    const actor = await getActorFromRequestAsync(req);
    const updated = await store.updateCustomer(id, fields, actor.name || actor.username || null);
    return NextResponse.json(updated);
  } catch (err: any) {
    return NextResponse.json({ error: friendlyApiError(err) }, { status: 400 });
  }
});
