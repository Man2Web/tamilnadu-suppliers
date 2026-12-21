// ============================================================================
// Payment reminders sent on WhatsApp. Each reminder is a bill history entry
// (audit_logs, action PAYMENT_REMINDER_SENT); this reads the latest one for
// many bills in one go, for the "Reminded on" line on Money to collect.
// Same backend switch as booksStore (DB_PROVIDER).
// ============================================================================

import { friendlyDbError } from "./friendlyError";
import { getSupabaseAdminClient } from "./supabaseClient";
import { resolveDbProvider } from "./provider";
import { postgresExecutor } from "./postgresClient";

export const REMINDER_ACTION = "PAYMENT_REMINDER_SENT";
export const REMINDER_LABEL = "Reminder sent on WhatsApp";
/** Sending a reminder or seeing when one was sent: people who take payments or can see bills. */
export const REMINDER_PERMISSIONS = ["payments:record", "bills:view"] as const;

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Exec = any;

function db(): Exec {
  return resolveDbProvider() === "postgres" ? postgresExecutor : getSupabaseAdminClient();
}

/** billId → when the last payment reminder was sent (ISO time). Bills never reminded are left out. */
export async function lastRemindersFor(billIds: string[]): Promise<Record<string, string>> {
  const ids = [...new Set(billIds.map((id) => String(id || "").trim()).filter(Boolean))];
  const out: Record<string, string> = {};
  for (let i = 0; i < ids.length; i += 200) {
    const { data, error } = await db()
      .from("audit_logs")
      .select("entity_id, created_at")
      .eq("entity_type", "BILL")
      .eq("action", REMINDER_ACTION)
      .in("entity_id", ids.slice(i, i + 200))
      .order("created_at", { ascending: false });
    if (error) throw new Error(friendlyDbError("reading the reminders", error));
    // Newest first, so the first row of each bill is its last reminder
    for (const row of (data || []) as Array<{ entity_id: string; created_at: string | Date }>) {
      if (out[row.entity_id]) continue;
      const ms = new Date(row.created_at).getTime();
      out[row.entity_id] = Number.isFinite(ms) ? new Date(ms).toISOString() : String(row.created_at);
    }
  }
  return out;
}
