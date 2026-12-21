// ============================================================================
// TAMILNADU SUPPLIERS - EACH PERSON'S KEYBOARD SHORTCUTS (users.shortcuts)
// Read and written only for the signed-in person (see /api/shortcuts). Uses the same backend switch
// as the main store (DB_PROVIDER). Migration: 20261221_user_shortcuts.sql.
// ============================================================================

import { friendlyDbError } from "./friendlyError";
import { getSupabaseAdminClient } from "./supabaseClient";
import { resolveDbProvider } from "./provider";
import { postgresExecutor } from "./postgresClient";
import { readSavedShortcuts, type UserShortcut } from "@/lib/shortcuts";

// The two backends' query builders share the calls used here but not one type
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Exec = any;

function db(): Exec {
  return resolveDbProvider() === "postgres" ? postgresExecutor : getSupabaseAdminClient();
}

/** The column is added by a migration; until it runs, everyone simply has the standard shortcuts. */
function isMissingColumn(error: { code?: string; message?: string; details?: string } | null): boolean {
  const text = `${error?.message || ""} ${error?.details || ""}`;
  return error?.code === "42703" || error?.code === "PGRST204" || (/shortcuts/i.test(text) && /does not exist|could not find/i.test(text));
}

/** The person's own list, or null when they never saved one (then the standard ones apply). */
export async function getUserShortcuts(userId: string): Promise<UserShortcut[] | null> {
  const { data, error } = await db().from("users").select("shortcuts").eq("id", userId).maybeSingle();
  if (error) {
    if (isMissingColumn(error)) return null;
    throw new Error(friendlyDbError("loading your shortcuts", error));
  }
  return readSavedShortcuts(data?.shortcuts);
}

/** Saves the person's list (already checked with checkShortcuts). null = back to the standard ones. */
export async function saveUserShortcuts(userId: string, shortcuts: UserShortcut[] | null): Promise<void> {
  const { error } = await db().from("users").update({ shortcuts }).eq("id", userId);
  if (error) {
    if (isMissingColumn(error)) {
      throw new Error("Shortcuts cannot be saved yet: the database needs an update. Please tell the owner.");
    }
    throw new Error(friendlyDbError("saving your shortcuts", error));
  }
}
