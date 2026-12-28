// The browser part: which presses carry the SAME request key. First with a pretend server and a pretend clock,
// then joined to the real payment route with the reply "lost on the way". Throwaway copy tns_idem only.
import { applyMigration, check, load, run, today } from "./helpers";
import { withRequestKeys } from "@/lib/idempotency/client";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Any = any;
const SITE = "http://10.0.0.5:3000"; // plain http, like a phone on the shop's own network

function pretend(reply: (n: number) => Any = () => new Response("{}", { status: 200 })) {
  const sent: Array<{ url: string; init: Any; key: string | null }> = [];
  let time = 1_000_000;
  const app = withRequestKeys(
    (async (input: Any, init: Any) => {
      sent.push({ url: String(input?.url || input), init, key: new Headers(init?.headers ?? input?.headers).get("Idempotency-Key") });
      return reply(sent.length);
    }) as Any,
    () => SITE,
    () => time
  );
  const post = (url: string, body: Any = "{}", init: Any = {}) => app(url, { method: "POST", body, ...init }).catch((e: Error) => e);
  return { app, post, sent, keys: () => sent.map((s) => s.key), wait: (ms: number) => { time += ms; } };
}
const settle = () => new Promise((r) => setTimeout(r, 0));

run("browser part", async () => {
  // ---------- which requests get a key ----------
  {
    const t = pretend();
    await t.app("/api/bills");
    await t.app("/api/bills", { method: "GET" });
    await t.app("https://other.example/api/bills", { method: "POST", body: "{}" });
    await t.app("/somewhere", { method: "POST", body: "{}" });
    await t.app("/api/auth/login", { method: "POST", body: "{}" });
    await t.app("/api/auth/logout", { method: "POST" });
    check("reading, other sites, sign in and sign out: no key", t.keys().every((k) => k === null), t.keys());
    const u = pretend();
    for (const m of ["POST", "PUT", "PATCH", "DELETE", "post"]) await u.app(`/api/bills/${m}x`, { method: m });
    await u.app(`${SITE}/api/bills`, { method: "POST", body: "{}" });
    await u.app(new URL(`${SITE}/api/bills2`) as Any, { method: "POST", body: "{}" });
    check("every save to our own app has a key of its own", u.keys().every((k) => /^[A-Za-z0-9_-]{16,100}$/.test(String(k))) && new Set(u.keys()).size === 7, u.keys());
  }
  {
    const t = pretend();
    const stop = new AbortController();
    const answer = await t.app("/api/x", { method: "POST", body: "a", credentials: "include", signal: stop.signal, headers: { "Content-Type": "application/json", "X-Own": "1" } });
    const h = new Headers(t.sent[0].init.headers);
    check("everything else is passed on as it was", t.sent[0].init.signal === stop.signal && t.sent[0].init.credentials === "include" && t.sent[0].init.body === "a" && h.get("content-type") === "application/json" && h.get("x-own") === "1" && answer instanceof Response);
    await t.app("/api/x", { method: "POST", body: "a", headers: { "Idempotency-Key": "my-own-key-0123456789" } });
    check("a key already set by the page is kept", t.sent[1].key === "my-own-key-0123456789");
    await t.app("/api/x", { method: "POST", body: "a", headers: [["X-Own", "2"]] });
    check("headers given as a list work too", new Headers(t.sent[2].init.headers).get("x-own") === "2" && Boolean(t.sent[2].key));
  }

  // ---------- pressed twice ----------
  {
    let answer: (r: Response) => void = () => {};
    const t = pretend(() => new Promise((r) => { answer = r; }));
    void t.post("/api/bills", '{"a":1}');
    const second = t.post("/api/bills", '{"a":1}');
    void t.post("/api/bills", '{"a":2}');
    check("pressed twice while saving: same key; other details: another key", t.keys()[0] === t.keys()[1] && t.keys()[0] !== t.keys()[2], t.keys());
    answer(new Response("{}"));
    void second;
  }
  {
    const t = pretend();
    await t.post("/api/bills/1/payments");
    await settle();
    t.wait(2500);
    await t.post("/api/bills/1/payments");
    await settle();
    t.wait(3500);
    await t.post("/api/bills/1/payments");
    const k = t.keys();
    check("again within 3 seconds of Saved: same key; later: a new save", k[0] === k[1] && k[1] !== k[2], k);
  }

  // ---------- reply lost ----------
  {
    const t = pretend((n) => (n === 1 ? Promise.reject(new TypeError("Failed to fetch")) : new Response("{}")));
    const first = await t.post("/api/bills/1/payments");
    check("no internet: the page still sees the error", first instanceof TypeError);
    t.wait(5 * 60_000);
    await t.post("/api/customers", '{"name":"in between"}');
    await t.post("/api/bills/1/payments");
    const k = t.keys();
    check("pressed again after the reply was lost (even with another save in between): same key", k[0] === k[2] && k[0] !== k[1], k);
    const u = pretend(() => Promise.reject(new TypeError("Failed to fetch")));
    await u.post("/api/bills");
    u.wait(16 * 60_000);
    await u.post("/api/bills");
    check("a quarter of an hour later it is a new save", u.keys()[0] !== u.keys()[1]);
  }
  for (const [what, status, headers, same] of [
    ["server error (500)", 500, {}, true],
    ["gateway time-out (504)", 504, {}, true],
    ["Still saving (409)", 409, { "Idempotency-Status": "in-progress" }, true],
    ["refused (400)", 400, {}, false],
    ["other 409 (pieces already sent, yes or no?)", 409, {}, false],
    ["signed out (401)", 401, {}, false],
  ] as const) {
    const t = pretend(() => new Response("{}", { status, headers }));
    await t.post("/api/bills");
    await settle();
    await t.post("/api/bills");
    check(`${what}: the next press has ${same ? "the same key" : "a new key"}`, (t.keys()[0] === t.keys()[1]) === same, t.keys());
  }

  // ---------- change, change back ----------
  for (const [what, method, url] of [["PUT", "PUT", "/api/shortcuts"], ["PATCH", "PATCH", "/api/quotations/1"], ["bill items", "POST", "/api/bills/1/items"], ["stock count", "POST", "/api/stock-entries/count"], ["special rate", "POST", "/api/customer-rates"]] as const) {
    const t = pretend();
    const save = (body: string) => t.app(url, { method, body });
    await save("A"); await settle();
    await save("B"); await settle();
    await save("A"); await settle();
    const lost = pretend((n) => (n === 1 ? Promise.reject(new TypeError("lost")) : new Response("{}")));
    const save2 = (body: string) => lost.app(url, { method, body }).catch(() => null);
    await save2("A"); await save2("B"); await save2("A");
    check(`${what}: A, then B, then A again within 3 seconds is really saved again`, t.keys()[0] !== t.keys()[2] && lost.keys()[0] !== lost.keys()[2]);
  }
  {
    const t = pretend();
    await t.post("/api/bills/1/close"); await settle();
    await t.post("/api/bills/1/reopen"); await settle();
    await t.post("/api/bills/1/close"); await settle();
    check("finish, open again, finish: three saves", new Set(t.keys()).size === 3);
    await t.post("/api/bills", "N"); await settle();
    await t.post("/api/whatsapp/share", "{}"); await settle();
    await t.post("/api/bills", "N");
    check("new bill, page opens WhatsApp by itself, button pressed again: still the same bill", t.keys()[3] === t.keys()[5], t.keys());
  }

  // ---------- files and other bodies ----------
  {
    const t = pretend();
    const at = 1700000000000;
    const photo = (name: string, lastModified = at) => {
      const f = new FormData();
      f.set("entityId", "1");
      f.set("file", new File(["abc"], name, { type: "image/png", lastModified }));
      return f;
    };
    const f1 = photo("a.png");
    await t.post("/api/attachments", f1);
    await t.post("/api/attachments", photo("a.png"));
    await t.post("/api/attachments", photo("b.png"));
    await t.post("/api/attachments", photo("a.png", at + 1));
    const k = t.keys();
    check("the same photo twice: same key; another photo: another key; the form is passed on untouched", k[0] === k[1] && new Set(k).size === 3 && t.sent[0].init.body === f1 && new Headers(t.sent[0].init.headers).get("content-type") === null, k);
    const u = pretend();
    await u.post("/api/x", new Blob(["1"]));
    await u.post("/api/x", new Blob(["1"]));
    await u.app(new Request(`${SITE}/api/x`, { method: "POST", body: "1" }));
    check("a body that cannot be compared: always a key of its own", new Set(u.keys()).size === 3 && u.keys().every(Boolean), u.keys());
  }
  {
    // Phones on plain http have no crypto.randomUUID
    const real = Object.getOwnPropertyDescriptor(globalThis, "crypto")!;
    Object.defineProperty(globalThis, "crypto", { configurable: true, value: { getRandomValues: (a: Uint8Array) => real.get ? (real.get.call(globalThis) as Crypto).getRandomValues(a) : (real.value as Crypto).getRandomValues(a) } });
    const t = pretend();
    await t.post("/api/x", "1");
    await t.post("/api/x", "2");
    Object.defineProperty(globalThis, "crypto", real);
    check("works on plain http too", new Set(t.keys()).size === 2 && t.keys().every((k) => String(k).length >= 16), t.keys());
  }
  {
    const { installRequestKeys } = await import("@/lib/idempotency/client");
    installRequestKeys(); // on the server: does nothing
    let calls = 0;
    const w: Any = { location: { origin: SITE }, fetch: async () => { calls++; return new Response("{}"); } };
    (globalThis as Any).window = w;
    installRequestKeys();
    const once = w.fetch;
    installRequestKeys();
    await w.fetch("/api/x", { method: "POST" });
    delete (globalThis as Any).window;
    check("it is put in place only once", w.fetch === once && calls === 1);
  }

  // ---------- browser and server together ----------
  {
    applyMigration();
    const { store, q, one, product, bill } = await load();
    const { createSessionToken, SESSION_COOKIE_NAME } = await import("@/lib/auth/session");
    const boss = (await q("select id from users where role = 'SUPER_ADMIN' and status = 'ACTIVE' limit 1"))[0].id;
    const session = await store.createSession(boss, "test", "127.0.0.1");
    const cookie = `${SESSION_COOKIE_NAME}=${await createSessionToken({ ...(await store.getUser(boss)), mustChangePassword: false }, session.id)}`;
    const { POST } = await import("@/app/api/bills/[id]/payments/route");
    const b = await bill(await product());
    let lose = 1;
    const phone = () =>
      withRequestKeys((async (url: string, init: Any) => {
        const headers = new Headers(init.headers);
        headers.set("cookie", cookie);
        const res = await POST(new Request(new URL(url, SITE), { ...init, headers }), { params: Promise.resolve({ id: b.id }) });
        if (lose-- > 0) throw new TypeError("Failed to fetch"); // saved, but the reply never arrives
        return res;
      }) as Any, () => SITE);
    const app = phone();
    const press = () => app(`/api/bills/${b.id}/payments`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ amount: 300, paymentType: "RENTAL_PAYMENT", paymentMethod: "CASH", paymentDate: today }) });
    const lost = await press().then(() => "", (e: Error) => e.message);
    const again = await press();
    const answer = await again.json();
    const paid = () => one("select count(*) from payments where bill_id = $1", [b.id]);
    check("₹300 taken, reply lost, pressed again: one payment, and the page gets its receipt", lost === "Failed to fetch" && again.status === 201 && Boolean(answer.payment?.paymentNumber) && (await paid()) === 1 && (await store.getBill(b.id)).amountPaid === 300, { lost, status: again.status, paid: await paid() });
  }
});
