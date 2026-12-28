// ============================================================================
// TAMILNADU SUPPLIERS - ONE PRESS, ONE SAVE (browser)
// Adds a request key to every save the app sends (window.fetch to /api/...).
// The SAME key goes out again when it is the same save: the button was pressed
// twice, or it is tried again after the reply was lost. The server then gives
// back the first reply instead of saving again (src/lib/idempotency/server.ts).
// Nothing is ever sent again by itself; only the person's own press sends.
// ============================================================================

import { withPlainErrors } from "@/lib/utils/plainFetch";
import { generateUuid } from "@/lib/utils/uuid";
import { REQUEST_KEY_HEADER, STATUS_HEADER, STILL_SAVING } from "./names";

/** A second press this soon after "Saved" is the same press. */
const DOUBLE_PRESS_MS = 3_000;
/** A save whose reply was lost can be tried again for this long with the same key. */
const LOST_REPLY_MS = 15 * 60_000;
const MAX_REMEMBERED = 60;

/** Not saves of business records, or they must run each time. */
const LEFT_ALONE = [/^\/api\/auth\//, /^\/api\/admin\/notifications$/];

/**
 * Saves that put the whole thing in place (the last one wins): after A then B, saving A again must really
 * run again. Other POSTs add something new, so a lost one keeps its key while other things are saved.
 */
const LAST_ONE_WINS = /\/(items|parties|amend|count|close|cancel|reopen|revise|sent|customer-rates|purchases\/[^/]+)$/;

interface Remembered {
  key: string;
  url: string;
  lastOneWins: boolean;
  running: number;
  /** When it was saved (2xx); 0 = not known to be saved. */
  savedAt: number;
  usedAt: number;
}

type Fetch = typeof globalThis.fetch;

/** The save in words, to tell whether two presses are the same one. null = cannot tell, so never reuse. */
function describeBody(body: BodyInit | null | undefined): string | null {
  if (body === null || body === undefined) return "";
  if (typeof body === "string") return body;
  if (typeof URLSearchParams !== "undefined" && body instanceof URLSearchParams) return body.toString();
  if (typeof FormData !== "undefined" && body instanceof FormData) {
    const parts: unknown[] = [];
    body.forEach((value, name) => {
      if (typeof value === "string") parts.push([name, value]);
      else parts.push([name, value.name, value.size, value.type, value.lastModified]);
    });
    return JSON.stringify(parts);
  }
  return null;
}

export function withRequestKeys(send: Fetch, origin: () => string, clock: () => number = Date.now): Fetch {
  const remembered = new Map<string, Remembered>();

  const forgetOld = () => {
    const t = clock();
    for (const [id, r] of remembered) {
      if (r.running > 0) continue;
      if (r.savedAt ? t - r.savedAt > DOUBLE_PRESS_MS : t - r.usedAt > LOST_REPLY_MS) remembered.delete(id);
    }
    for (const [id, r] of remembered) {
      if (remembered.size <= MAX_REMEMBERED) break;
      if (r.running === 0) remembered.delete(id);
    }
  };

  return function fetchWithRequestKey(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
    let url: URL;
    let method: string;
    const asRequest = typeof Request !== "undefined" && input instanceof Request ? input : null;
    try {
      method = String(init?.method || asRequest?.method || "GET").toUpperCase();
      if (!["POST", "PUT", "PATCH", "DELETE"].includes(method)) return send(input, init);
      url = new URL(asRequest ? asRequest.url : String(input), origin());
      if (url.origin !== new URL(origin()).origin || !url.pathname.startsWith("/api/")) return send(input, init);
      if (LEFT_ALONE.some((p) => p.test(url.pathname))) return send(input, init);
    } catch {
      return send(input, init);
    }

    const headers = new Headers(init?.headers ?? asRequest?.headers);
    if (headers.has(REQUEST_KEY_HEADER)) return send(input, init);

    const body = asRequest && init?.body === undefined ? null : describeBody(init?.body);
    if (body === null) {
      headers.set(REQUEST_KEY_HEADER, generateUuid());
      return send(input, { ...init, headers });
    }

    forgetOld();
    const place = `${method} ${url.pathname}${url.search}`;
    const id = `${place}\n${body}`;
    const lastOneWins = method !== "POST" || LAST_ONE_WINS.test(url.pathname);
    // Another save came in between: putting the first thing back is a new save, not "the same press".
    for (const [otherId, r] of remembered) {
      if (otherId === id || !r.lastOneWins) continue;
      if ((r.savedAt && r.running === 0) || r.url === place) remembered.delete(otherId);
    }
    let entry = remembered.get(id);
    if (!entry) {
      entry = { key: generateUuid(), url: place, lastOneWins, running: 0, savedAt: 0, usedAt: clock() };
      remembered.set(id, entry);
    }
    const mine = entry;
    mine.running++;
    mine.usedAt = clock();
    headers.set(REQUEST_KEY_HEADER, mine.key);

    const forget = () => {
      if (remembered.get(id) === mine) remembered.delete(id);
    };
    let sent: Promise<Response>;
    try {
      sent = send(input, { ...init, headers });
    } catch (err) {
      mine.running--;
      throw err;
    }
    sent.then(
      (res) => {
        mine.running--;
        if (res.ok) mine.savedAt = clock();
        // 5xx or "still saving": it may be saved, so the next press asks about the same one.
        else if (res.status < 500 && res.headers.get(STATUS_HEADER) !== STILL_SAVING) forget();
      },
      () => {
        // No internet, page closed the request, reply lost: keep the key for the next press.
        mine.running--;
      }
    );
    return sent;
  };
}

/** Puts it in place once for the whole app (called when AuthContext is loaded in the browser). */
export function installRequestKeys(): void {
  if (typeof window === "undefined") return;
  const w = window as typeof window & { __tnsRequestKeysOn?: boolean };
  if (w.__tnsRequestKeysOn) return;
  w.__tnsRequestKeysOn = true;
  const origin = () => window.location.origin;
  window.fetch = withPlainErrors(withRequestKeys(window.fetch.bind(window), origin), origin);
}
