import { NextResponse } from "next/server";
import { checkAnyPermissionGuardAsync, getActorFromRequestAsync } from "@/lib/auth/serverAuth";
import { ROUTE_PERMISSIONS } from "@/lib/auth/routePermissions";
import store from "@/lib/db/store";
import { friendlyApiError } from "@/lib/db/friendlyError";

export async function GET(req: Request) {
  const denied = await checkAnyPermissionGuardAsync(req, [...ROUTE_PERMISSIONS.operationsRead]);
  if (denied) return denied;
  // ?billId= loads one bill's gate passes only (the bill screens use this; the full list gets slow over time)
  const billId = new URL(req.url).searchParams.get("billId");
  const gatePasses = billId ? await store.getGatePassesByBillId(billId) : await store.getGatePasses();
  return NextResponse.json(gatePasses);
}

export async function POST(req: Request) {
  const denied = await checkAnyPermissionGuardAsync(req, [...ROUTE_PERMISSIONS.dispatch]);
  if (denied) return denied;
  try {
    const actor = await getActorFromRequestAsync(req);
    const body = await req.json();
    // Goods only go out against a bill (returns need the bill), and the number and status are set by the server
    if (!body?.billId) {
      return NextResponse.json({ error: "Open the bill and press \"Send goods\" to make a gate pass." }, { status: 400 });
    }
    const safeBody = Object.fromEntries(
      Object.entries(body).filter(([k]) => k !== "gatePassNumber" && k !== "status" && k !== "id")
    );
    const gp = await store.createGatePass({ ...safeBody, actor });
    return NextResponse.json(gp, { status: 201 });
  } catch (err: any) {
    return NextResponse.json({ error: friendlyApiError(err) }, { status: 400 });
  }
}
