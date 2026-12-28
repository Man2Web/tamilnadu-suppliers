// Half-typed bills and quotations kept on this device (src/components/ui/UnfinishedCopy.tsx).
export const KEEP_PREFIX = "tns_typing_";
const KEEP_MS = 24 * 60 * 60_000;

/** Removes copies older than a day; all of them when somebody signs out (a shared computer shows nothing to the next person). */
export function forgetOldCopies(all = false) {
  try {
    for (const k of Object.keys(localStorage)) {
      if (!k.startsWith(KEEP_PREFIX)) continue;
      let at = 0;
      try {
        at = Number(JSON.parse(localStorage.getItem(k) || "{}").at) || 0;
      } catch {
        // unreadable: remove it
      }
      if (all || Date.now() - at > KEEP_MS) localStorage.removeItem(k);
    }
  } catch {
    // no storage in this browser
  }
}
