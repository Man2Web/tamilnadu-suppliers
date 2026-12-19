// ============================================================================
// OLD BILLS BROUGHT IN WITH "IMPORT OLD RECORDS"
// These are records of rentals that already happened before the app was used: their goods went out and
// came back long ago, so they must never show as "Deliveries due" and must never be dispatched.
//
// How to recognise one: the import saves every bill with notes that START with IMPORTED_BILL_NOTE
// ("Imported historical record."). Bills imported before this helper existed have the same start, so they
// are recognised too. (An imported bill also has no financial year and keeps its old bill number.)
// ============================================================================

/** The first words of the notes of every bill made by Import old records. */
export const IMPORTED_BILL_NOTE = "Imported historical record.";

/** True for a bill made by Import old records (an old rental: no delivery, no dispatch, no stock change). */
export function isImportedBill(bill: { notes?: string | null } | null | undefined): boolean {
  return String(bill?.notes ?? "").trimStart().startsWith(IMPORTED_BILL_NOTE);
}

/** Message shown when someone tries to send goods on an imported old bill. */
export const IMPORTED_BILL_NO_DISPATCH =
  "This is an old bill brought in with Import old records. Its goods are not sent from here.";
