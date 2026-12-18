// Owner's Home dashboard figures: billed and received by month, money to
// collect, deposits held, top customers owing, latest payments.
// Owner and accountant only (Admin or Super Admin).

import { NextRequest, NextResponse } from "next/server";
import store from "@/lib/db/store";
import { getActorFromRequestAsync } from "@/lib/auth/serverAuth";
import { buildBooksDashboard } from "@/lib/books/dashboard";

export async function GET(req: NextRequest) {
  const actor = await getActorFromRequestAsync(req);
  if (!actor.isAuthenticated) {
    return NextResponse.json({ error: "Please sign in again." }, { status: 401 });
  }
  if (actor.role !== "ADMIN" && actor.role !== "SUPER_ADMIN") {
    return NextResponse.json({ error: "Only the owner or an admin can see these figures.", code: "PERMISSION_DENIED" }, { status: 403 });
  }

  try {
    const fy = req.nextUrl.searchParams.get("fy") === "previous" ? "previous" : "current";
    const [bills, payments] = await Promise.all([store.getBills(), store.getPayments()]);
    const data = buildBooksDashboard(bills, payments, { financialYear: fy });
    return NextResponse.json(data, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    console.error("Books dashboard error:", error);
    return NextResponse.json({ error: "Could not load the figures. Please try again." }, { status: 500 });
  }
}
