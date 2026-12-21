// ============================================================================
// Add / Edit customer: only the name is needed. Anything else may be left
// empty, but what is typed must be right: a 10-digit phone, a real GSTIN,
// an email with @. On Edit, a value that was not changed is not checked again,
// so an old record never blocks saving another field.
// (A phone saved for another customer is refused separately: findCustomerByPhone.)
// ============================================================================

import { phoneDigits } from "./phone";
import { checkGstin } from "./gstin";

type Fields = Record<string, unknown>;

const text = (v: unknown) => (v === null || v === undefined ? "" : String(v).trim());
const has = (body: Fields, key: string) => Object.prototype.hasOwnProperty.call(body, key);
const cleanGstin = (v: unknown) => text(v).toUpperCase().replace(/\s+/g, "");

/**
 * Checks and tidies the fields typed for a customer.
 * `saved` is the customer before the change (Edit); leave it out when adding a customer.
 * Returns the tidied fields to save, or the problem in plain words.
 */
export function checkCustomerFields(
  body: Fields,
  saved?: { mobile?: string | null; whatsapp?: string | null; gstin?: string | null; email?: string | null }
): { fields: Fields } | { error: string } {
  const creating = !saved;
  const fields: Fields = { ...body };

  if (creating || has(body, "name")) {
    const name = text(body.name);
    if (!name) return { error: "Type the customer's name." };
    fields.name = name;
  }

  // Phone (saved as mobile; some callers send it as phone)
  if (has(body, "mobile") || has(body, "phone") || creating) {
    const mobile = text(has(body, "mobile") ? body.mobile : body.phone);
    delete fields.phone;
    const changed = creating || mobile !== text(saved?.mobile);
    if (mobile && changed && phoneDigits(mobile).length !== 10) {
      return { error: "Type a 10-digit phone number, or leave the phone empty." };
    }
    fields.mobile = mobile;
  }

  if (has(body, "whatsapp")) {
    const whatsapp = text(body.whatsapp);
    const changed = creating || whatsapp !== text(saved?.whatsapp);
    if (whatsapp && changed && phoneDigits(whatsapp).length !== 10) {
      return { error: "Type a 10-digit WhatsApp number, or leave it empty." };
    }
    fields.whatsapp = whatsapp || null;
  }

  if (has(body, "gstin")) {
    const gstin = cleanGstin(body.gstin);
    const changed = creating || gstin !== cleanGstin(saved?.gstin);
    if (gstin && changed) {
      const check = checkGstin(gstin);
      if (!check.isValid) return { error: `GST no. ${gstin}: ${check.problem || "this is not a valid GST number."} Check it, or leave it empty.` };
    }
    fields.gstin = gstin || null;
  }

  if (has(body, "email")) {
    const email = text(body.email);
    const changed = creating || email.toLowerCase() !== text(saved?.email).toLowerCase();
    if (email && changed && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return { error: "Type the email like name@example.com, or leave it empty." };
    }
    fields.email = email || null;
  }

  return { fields };
}
