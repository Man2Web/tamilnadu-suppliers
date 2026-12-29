import { NextResponse } from "next/server";
import { checkAnyPermissionGuardAsync } from "@/lib/auth/serverAuth";
import { ROUTE_PERMISSIONS } from "@/lib/auth/routePermissions";
import { companyScope, currentCompany } from "@/lib/company/current";
import store from "@/lib/db/store";
import { friendlyApiError } from "@/lib/db/friendlyError";
import { checkCustomerFields } from "@/lib/utils/customerFields";
import { withRequestKey } from "@/lib/idempotency/server";

export async function GET(req: Request) {
  const denied = await checkAnyPermissionGuardAsync(req, [...ROUTE_PERMISSIONS.customerRead]);
  if (denied) return denied;
  const { searchParams } = new URL(req.url);
  const q = searchParams.get("q")?.toLowerCase();

  const { scope, refused } = await companyScope(req);
  if (refused) return refused;
  let customers = (await store.getCustomers()).filter((c) => scope.has(c.companyId));
  const bills = await store.getBills();

  if (q) {
    customers = customers.filter(
      (c) =>
        c.name.toLowerCase().includes(q) ||
        (c.mobile || "").includes(q) ||
        (c.email && c.email.toLowerCase().includes(q)) ||
        (c.gstin && c.gstin.toLowerCase().includes(q)) ||
        (c.branches && c.branches.some((b) => b.branchName.toLowerCase().includes(q)))
    );
  }

  // Calculate genuine totals from actual transaction records (no fabricated values)
  const enrichedCustomers = customers.map((c) => {
    const customerBills = bills.filter((b) => b.customerId === c.id);
    const totalBills = customerBills.length;
    const outstandingBalance = customerBills.reduce((sum, b) => {
      // Exclude CANCELLED bills from balance calculation
      if (b.status === "CANCELLED") return sum;
      return sum + (b.balanceDue || 0);
    }, 0);

    return {
      ...c,
      totalBills,
      outstandingBalance: Math.max(0, Math.round(outstandingBalance * 100) / 100),
      customerType: c.gstin ? "With GST no." : "Without GST no.",
      status: c.isActive ? "Active" : "Inactive",
    };
  });

  return NextResponse.json(enrichedCustomers);
}

export const POST = withRequestKey(async function POST(req: Request) {
  const denied = await checkAnyPermissionGuardAsync(req, [...ROUTE_PERMISSIONS.customerCreate]);
  if (denied) return denied;
  try {
    const body = await req.json();
    // Only the name is needed; a phone, WhatsApp number, GST no. or email that is typed must be right
    const checked = checkCustomerFields(body && typeof body === "object" ? body : {});
    if ("error" in checked) return NextResponse.json({ error: checked.error }, { status: 400 });
    // A phone already saved for another customer is refused here ("This phone number is already saved for ...")
    // Every company has its own customers: the one a form is for, or the company this phone or computer works in
    const { company, companies } = await currentCompany(req);
    const companyId = companies.find((c) => c.id === body?.companyId)?.id || company?.id || null;
    const customer = await store.createCustomer({ ...checked.fields, companyId });
    return NextResponse.json(customer, { status: 201 });
  } catch (err: any) {
    return NextResponse.json({ error: friendlyApiError(err) }, { status: 400 });
  }
});
