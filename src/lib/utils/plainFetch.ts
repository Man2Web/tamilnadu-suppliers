// ============================================================================
// Weak internet, in plain words. The browser's own messages ("Failed to fetch",
// "Load failed", "Unexpected token <") mean nothing to the person at the counter,
// and most screens show the message they are given. Only for the app's own /api/.
// ============================================================================

export const NO_INTERNET_SAVE = "No internet. Nothing is lost: when the internet is back, press the button again. It will not be saved twice.";
export const NO_INTERNET_OPEN = "No internet. When it is back, open this page again.";
export const SERVER_AWAY = "The app is not answering. Wait one minute and try again. It will not be saved twice.";

type Fetch = typeof globalThis.fetch;

// Another page is being opened. "beforeunload" comes first, before Safari stops the requests; the person may still stay
// (a file download also starts this way), so that one counts for a few seconds only.
let leaving = false;
let leavingUntil = 0;
if (typeof window !== "undefined") {
  window.addEventListener("beforeunload", () => (leavingUntil = Date.now() + 5000));
  window.addEventListener("pagehide", () => (leaving = true));
  window.addEventListener("pageshow", () => {
    leaving = false;
    leavingUntil = 0;
  });
}

export function withPlainErrors(send: Fetch, origin: () => string): Fetch {
  return async function fetchInPlainWords(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
    const asRequest = typeof Request !== "undefined" && input instanceof Request ? input : null;
    let ours = false;
    try {
      const url = new URL(asRequest ? asRequest.url : String(input), origin());
      ours = url.origin === new URL(origin()).origin && url.pathname.startsWith("/api/");
    } catch {
      // not an address we know: leave it alone
    }
    if (!ours) return send(input, init);
    const saving = !["GET", "HEAD"].includes(String(init?.method || asRequest?.method || "GET").toUpperCase());
    let res: Response;
    try {
      res = await send(input, init);
    } catch (err) {
      // The page itself stopped the request: that is not a problem with the internet
      if ((err as { name?: string })?.name === "AbortError") throw err;
      // Safari stops every request when another page is opened. That is not "no internet": wait a moment, and if the
      // person is leaving, say nothing.
      await new Promise((r) => setTimeout(r, 250));
      if (leaving || Date.now() < leavingUntil) throw err;
      throw new TypeError(saving ? NO_INTERNET_SAVE : NO_INTERNET_OPEN, { cause: err });
    }
    // The server is restarting: its error page is not JSON, and reading it as JSON would show computer language
    if (res.status >= 500 && !/json/i.test(res.headers.get("content-type") || "")) {
      const headers = new Headers(res.headers);
      headers.set("content-type", "application/json");
      headers.delete("content-length");
      headers.delete("content-encoding");
      return new Response(JSON.stringify({ error: SERVER_AWAY }), { status: res.status, statusText: res.statusText, headers });
    }
    return res;
  };
}
