// "Bill saved. New total …": written by the form just before it leaves, shown once by the page it goes to.
const KEY = "tns_saved_message";

export function keepSavedMessage(id: string, text: string) {
  try {
    sessionStorage.setItem(KEY, JSON.stringify({ id, text }));
  } catch {
    /* private mode: the page simply shows no message */
  }
}

export function takeSavedMessage(id: string): string | null {
  try {
    const kept = JSON.parse(sessionStorage.getItem(KEY) || "null");
    if (!kept || kept.id !== id) return null;
    sessionStorage.removeItem(KEY);
    return String(kept.text || "") || null;
  } catch {
    return null;
  }
}
