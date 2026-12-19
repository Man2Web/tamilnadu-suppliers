import { NextResponse } from "next/server";
import { checkAnyPermissionGuardAsync } from "@/lib/auth/serverAuth";
import { ROUTE_PERMISSIONS } from "@/lib/auth/routePermissions";
import store from "@/lib/db/store";
import { friendlyApiError } from "@/lib/db/friendlyError";
import { findCustomerByPhone } from "@/lib/utils/phone";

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

export async function PUT(
  req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const denied = await checkAnyPermissionGuardAsync(req, [...ROUTE_PERMISSIONS.customerEdit]);
  if (denied) return denied;
  try {
    const { id } = await params;
    const body = await req.json();

    // One phone, one customer: changing the phone to one saved for someone else is refused
    if (body.mobile !== undefined) {
      if (!String(body.mobile || "").trim()) {
        return NextResponse.json({ error: "Type the customer's phone." }, { status: 400 });
      }
      const owner = findCustomerByPhone(await store.getCustomers(), body.mobile, id);
      if (owner) {
        return NextResponse.json({ error: `This phone number is already saved for ${owner.name}.` }, { status: 400 });
      }
    }

    const updated = await store.updateCustomer(id, body);
    return NextResponse.json(updated);
  } catch (err: any) {
    return NextResponse.json({ error: friendlyApiError(err) }, { status: 400 });
  }
}
