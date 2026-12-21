import { NextResponse } from "next/server";
import { checkAnyPermissionGuardAsync } from "@/lib/auth/serverAuth";
import { friendlyApiError } from "@/lib/db/friendlyError";
import { REMINDER_PERMISSIONS, lastRemindersFor } from "@/lib/db/remindersStore";

/**
 * GET /api/bills/reminders?ids=billId1,billId2,…  →  { reminders: { [billId]: last reminder time (ISO) } }
 * One read for all the bills on a screen. Bills never reminded are left out.
 */
export async function GET(req: Request) {
  const denied = await checkAnyPermissionGuardAsync(req, [...REMINDER_PERMISSIONS]);
  if (denied) return denied;
  try {
    const ids = (new URL(req.url).searchParams.get("ids") || "")
      .split(",")
      .map((s) => s.trim())
      .filter((s) => /^[A-Za-z0-9_-]{1,100}$/.test(s));
    if (ids.length > 500) return NextResponse.json({ error: "Ask for 500 bills or fewer at a time." }, { status: 400 });
    const reminders = ids.length > 0 ? await lastRemindersFor(ids) : {};
    return NextResponse.json({ reminders });
  } catch (err) {
    return NextResponse.json({ error: friendlyApiError(err, "Could not load the reminders.") }, { status: 500 });
  }
}
