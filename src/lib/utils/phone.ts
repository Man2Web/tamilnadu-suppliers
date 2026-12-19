// ============================================================================
// PHONE NUMBERS
// A customer is the same person when the phone is the same. Phones are compared by their digits only, so
// "+91 98765 43210", "098765-43210" and "9876543210" are one phone. A name alone never decides it.
// ============================================================================

/** The digits of a phone number, without the +91 or leading 0. Empty when there is no real number. */
export function phoneDigits(phone?: string | null): string {
  let digits = String(phone ?? "").replace(/\D/g, "");
  if (digits.length === 12 && digits.startsWith("91")) digits = digits.slice(2);
  else if (digits.length === 11 && digits.startsWith("0")) digits = digits.slice(1);
  // "0000000000" was used as a stand-in when no phone was typed: it is not anyone's number
  if (/^0*$/.test(digits)) return "";
  return digits;
}

/** True when both are the same real phone number. */
export function samePhone(a?: string | null, b?: string | null): boolean {
  const da = phoneDigits(a);
  return da !== "" && da === phoneDigits(b);
}

/** The saved customer whose phone is this number (the oldest one if there are several), leaving out `exceptId`. */
export function findCustomerByPhone<T extends { id: string; mobile?: string | null; created_at?: string | null; createdAt?: string | null }>(
  customers: T[],
  phone?: string | null,
  exceptId?: string | null
): T | undefined {
  const digits = phoneDigits(phone);
  if (!digits) return undefined;
  const matches = customers.filter((c) => c.id !== exceptId && phoneDigits(c.mobile) === digits);
  const when = (c: T) => String(c.created_at ?? c.createdAt ?? "");
  return matches.sort((a, b) => when(a).localeCompare(when(b)))[0];
}
