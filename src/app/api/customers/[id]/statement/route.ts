import { NextResponse } from "next/server";
import store from "@/lib/db/store";
import { checkPermissionGuardAsync } from "@/lib/auth/serverAuth";
import { friendlyApiError } from "@/lib/db/friendlyError";
import { todayInIndia } from "@/lib/books/dashboard";
import { buildCustomerStatement, customerBalanceNow, customerLiveBills, statementCompany, statementRange } from "@/lib/books/statement";

/** Customer statement needs both "see customers" and "see bills". */
async function statementGuard(req: Request) {
  return (await checkPermissionGuardAsync(req, "customers:view")) || (await checkPermissionGuardAsync(req, "bills:view"));
}

/**
 * GET /api/customers/[id]/statement?period=this-year|last-year|dates&from=YYYY-MM-DD&to=YYYY-MM-DD
 * The customer's statement for the period (this financial year when no period is given),
 * what they owe today, and the bills with money still to collect (for the reminder).
 */
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const denied = await statementGuard(req);
  if (denied) return denied;
  try {
    const { id } = await params;
    const customer = await store.getCustomer(id);
    if (!customer) return NextResponse.json({ error: "Customer not found." }, { status: 404 });

    const search = new URL(req.url).searchParams;
    const today = todayInIndia();
    const range = statementRange(search.get("period"), today, { from: search.get("from"), to: search.get("to") });
    if ("error" in range) return NextResponse.json({ error: range.error }, { status: 400 });

    const [bills, payments, companies] = await Promise.all([store.getBills(), store.getPayments(), store.getCompanies()]);
    const statement = buildCustomerStatement({ customerId: id, bills, payments, from: range.from, to: range.to });
    const owingBills = customerLiveBills(id, bills)
      .filter((b) => Number(b.balanceDue || 0) > 0.005)
      .sort((a, b) => String(a.billDate).localeCompare(String(b.billDate)) || String(a.billNumber).localeCompare(String(b.billNumber)))
      .map((b) => ({ id: b.id, billNumber: b.billNumber, billDate: String(b.billDate).slice(0, 10), balanceDue: Number(b.balanceDue || 0) }));

    return NextResponse.json({
      customer: {
        id: customer.id,
        companyId: customer.companyId,
        name: customer.name,
        mobile: customer.mobile || "",
        whatsapp: customer.whatsapp || "",
        address: customer.billingAddress || "",
        gstin: customer.gstin || "",
      },
      company: statementCompany(id, bills, companies),
      range,
      today,
      statement,
      dueNow: customerBalanceNow(id, bills, payments),
      owingBills,
    });
  } catch (err) {
    return NextResponse.json({ error: friendlyApiError(err, "Could not load the statement.") }, { status: 500 });
  }
}
