// The server part on its own: lost replies, a server that stops half way, wrong person, wrong body, missing table.
// Throwaway copy tns_idem only.
import { spawnSync } from "node:child_process";
import path from "node:path";
import { applyMigration, asOwner, check, load, ROOT, run } from "./helpers";
import { requestKeyTiming, resetRequestKeyMemory, withRequestKey } from "@/lib/idempotency/server";
import { getPostgresPool } from "@/lib/db/postgresClient";

const LATER = async <T>(ms: number, v?: T) => new Promise<T>((r) => setTimeout(() => r(v as T), ms));
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Any = any;

const request = (cookie: string, key: string | null, body: BodyInit | null, extra: Record<string, string> = {}, url = "/api/test") =>
  new Request(`http://localhost${url}`, { method: "POST", headers: { ...(cookie ? { cookie } : {}), ...(key ? { "Idempotency-Key": key } : {}), ...extra }, body });
const read = async (res: Response) => ({ status: res.status, body: (await res.text()).slice(0, 400), replay: res.headers.get("Idempotent-Replay"), busy: res.headers.get("Idempotency-Status") });

// The server that stops: this same file, started again as a separate program that dies in the middle of a save.
async function dieHalfWay(mode: string) {
  const { store } = await load();
  const work = withRequestKey(async () => {
    if (mode === "before-commit") {
      await store.withTransaction(async (tx: Any) => {
        await tx.createCustomer({ name: "Crash before", mobile: "" });
        process.exit(9);
      });
    } else if (mode === "after-commit") {
      await store.withTransaction((tx: Any) => tx.createCustomer({ name: "Crash after", mobile: "" }));
      process.exit(9);
    } else {
      await store.supabase.from("categories").insert({ id: crypto.randomUUID(), name: "Crash single" });
      process.exit(9);
    }
    return new Response("{}");
  });
  await work(request(process.env.IDEM_COOKIE!, `crash-${mode}-0123456789`, `{"mode":"${mode}"}`));
}

if (process.env.IDEM_DIE) dieHalfWay(process.env.IDEM_DIE).catch((e) => { console.log(e); process.exit(3); });
else run("server part", async () => {
  applyMigration();
  const { store, q, one } = await load();
  const { createSessionToken, SESSION_COOKIE_NAME } = await import("@/lib/auth/session");
  const cookieFor = async (id: string) => {
    const session = await store.createSession(id, "test", "127.0.0.1");
    return `${SESSION_COOKIE_NAME}=${await createSessionToken({ ...(await store.getUser(id)), mustChangePassword: false }, session.id)}`;
  };
  const boss = (await q("select id from users where role = 'SUPER_ADMIN' and status = 'ACTIVE' limit 1"))[0].id;
  const cookie = await cookieFor(boss);
  const staff = async (permissions: string[]) => {
    const id = crypto.randomUUID();
    await q(
      `insert into users (id, email, password_hash, name, username, role, status, permissions, must_change_password, created_at, updated_at)
       values ($1, $2, 'x', $3, $3, 'EMPLOYEE', 'ACTIVE', $4::jsonb, false, now(), now())`,
      [id, `${id}@test.local`, `t${id.slice(0, 8)}`, JSON.stringify(permissions)]
    );
    return { id, cookie: await cookieFor(id) };
  };
  const newKey = () => crypto.randomUUID();
  const rows = (key: string) => one("select count(*) from request_keys where request_key = $1", [key]);
  const named = (name: string) => one("select count(*) from customers where name = $1", [name]);

  /** A route that saves one customer, and counts how often its work really ran. */
  let ran = 0;
  const saves = (name: string, opts: { wait?: number; reply?: () => Response } = {}) =>
    withRequestKey(async (req: Request) => {
      ran++;
      const body = await req.text();
      await store.createCustomer({ name, mobile: "" });
      if (opts.wait) await LATER(opts.wait);
      return opts.reply ? opts.reply() : Response.json({ name, body, at: Date.now() }, { status: 201 });
    });

  // ---------- plain use ----------
  {
    const route = saves("No key");
    await route(request(cookie, null, "{}"));
    await route(request(cookie, null, "{}"));
    check("no key: works as before (two saves are two saves)", (await named("No key")) === 2);
    await route(request(cookie, "short", "{}"));
    check("a broken key is left out, the save still works", (await named("No key")) === 3 && (await rows("short")) === 0);
  }
  {
    const route = saves("Many");
    const key = newKey();
    const all = await Promise.all((await Promise.all(Array.from({ length: 25 }, () => route(request(cookie, key, "{}"))))).map(read));
    check("25 presses at the same moment: one save, the same reply 25 times", (await named("Many")) === 1 && new Set(all.map((r) => r.body)).size === 1 && all.every((r) => r.status === 201) && all.filter((r) => r.replay === "true").length === 24, all.map((r) => r.status));
  }
  {
    const route = saves("Body");
    const key = newKey();
    await route(request(cookie, key, '{"amount":1}'));
    const r = await read(await route(request(cookie, key, '{"amount":2}')));
    check("same key with other details: refused in plain words, nothing saved", r.status === 422 && /other details/.test(r.body) && (await named("Body")) === 1, r);
  }

  // ---------- refused and failed saves ----------
  {
    let bad = true;
    const route = withRequestKey(async () => (bad ? Response.json({ error: "Type the name." }, { status: 400 }) : Response.json({ ok: true })));
    const key = newKey();
    const first = await read(await route(request(cookie, key, "{}")));
    check("a refused save frees the key", first.status === 400 && (await rows(key)) === 0);
    bad = false;
    check("after correcting, the same press works", (await route(request(cookie, key, "{}"))).status === 200);
  }
  {
    const key = newKey();
    let n = 0;
    const route = withRequestKey(async () => {
      n++;
      await store.withTransaction(async (tx: Any) => {
        await tx.createCustomer({ name: "Rolled back", mobile: "" });
        if (n === 1) throw new Error("no luck");
      });
      return Response.json({ n });
    });
    const threw = await route(request(cookie, key, "{}")).then(() => "", (e: Error) => e.message);
    check("a save that broke (nothing saved) can be pressed again and is saved once", threw === "no luck" && (await route(request(cookie, key, "{}"))).status === 200 && (await named("Rolled back")) === 1);
  }
  {
    const route = saves("Half", { reply: () => Response.json({ error: "Something went wrong." }, { status: 500 }) });
    const key = newKey();
    await route(request(cookie, key, "{}"));
    const again = await read(await route(request(cookie, key, "{}")));
    check("an error AFTER the save: pressing again does not save twice", again.status === 409 && /already be saved/.test(again.body) && (await named("Half")) === 1, again);
  }
  {
    const key = newKey();
    const route = saves("Big reply", { reply: () => Response.json({ x: "y".repeat(1_100_000) }) });
    await route(request(cookie, key, "{}"));
    const again = await read(await route(request(cookie, key, "{}")));
    check("a very big reply is not kept, and still not saved twice", again.status === 409 && /already saved/.test(again.body) && (await named("Big reply")) === 1, again);
  }
  {
    const message = await store
      .withTransaction(async (tx: Any) => {
        await tx.createCustomer({ name: "Swallowed", mobile: "" });
        await tx.supabase.from("customers").insert({ id: "x", no_such_column: 1 }); // fails, and nobody looks at the error
      })
      .then(() => "said it was saved", (e: Error) => e.message);
    check("a save the database threw away is never reported as saved", /Nothing was saved/.test(message) && (await named("Swallowed")) === 0, message);
  }

  // ---------- slow saves ----------
  {
    ran = 0;
    const route = saves("Slow", { wait: 700 });
    const key = newKey();
    const first = route(request(cookie, key, "{}"));
    await LATER(150);
    const second = await read(await route(request(cookie, key, "{}")));
    const a = await read(await first);
    check("a second press waits for the first one and gets its reply", ran === 1 && second.body === a.body && second.replay === "true", { ran, second });
    requestKeyTiming.waitMs = 200;
    const slow = saves("Very slow", { wait: 900 });
    const k2 = newKey();
    const one2 = slow(request(cookie, k2, "{}"));
    await LATER(150);
    const busy = await read(await slow(request(cookie, k2, "{}")));
    check("still not ready: Still saving. Please wait a moment.", busy.status === 409 && busy.busy === "in-progress" && /Still saving\. Please wait a moment\./.test(busy.body), busy);
    await one2;
    check("and afterwards the same press gets the first reply", (await read(await slow(request(cookie, k2, "{}")))).replay === "true" && (await named("Very slow")) === 1);
    // A save that takes longer than the "it has stopped" time shows life, so nobody takes it over
    requestKeyTiming.waitMs = 15_000;
    requestKeyTiming.staleSeconds = 0.4;
    requestKeyTiming.heartbeatMs = 100;
    ran = 0;
    const long = saves("Long", { wait: 1200 });
    const k3 = newKey();
    const l1 = long(request(cookie, k3, "{}"));
    await LATER(100);
    const l2 = await read(await long(request(cookie, k3, "{}")));
    await l1;
    check("a long save that is still working is never started a second time", ran === 1 && l2.replay === "true" && (await named("Long")) === 1, { ran, l2 });
    requestKeyTiming.staleSeconds = 60;
    requestKeyTiming.heartbeatMs = 15_000;
  }

  // ---------- the server stops half way ----------
  {
    requestKeyTiming.waitMs = 150;
    const die = (mode: string) =>
      spawnSync(path.join(ROOT, "node_modules/.bin/jiti"), [__filename], { env: { ...process.env, IDEM_DIE: mode, IDEM_COOKIE: cookie }, encoding: "utf8", timeout: 40_000 }).status;
    const old = (key: string) => q("update request_keys set touched_at = now() - interval '2 minutes' where request_key = $1", [key]);
    const press = async (mode: string, name: string) => read(await saves(name)(request(cookie, `crash-${mode}-0123456789`, `{"mode":"${mode}"}`)));
    const [a, b, c] = [die("after-commit"), die("before-commit"), die("single")];
    check("the test server really stopped three times", a === 9 && b === 9 && c === 9, [a, b, c]);

    check("stopped after saving: the save is noted together with it", (await q("select state from request_keys where request_key = 'crash-after-commit-0123456789'"))[0]?.state === "committed" && (await named("Crash after")) === 1);
    const soon = await press("after-commit", "Crash after");
    check("pressed again at once: still saving", soon.status === 409 && soon.busy === "in-progress", soon);
    await old("crash-after-commit-0123456789");
    const later = await press("after-commit", "Crash after");
    check("pressed again later: This was already saved, and NOT saved twice", later.status === 409 && /This was already saved\. Refresh the page to see it\./.test(later.body) && !later.busy && (await named("Crash after")) === 1, later);

    check("stopped before saving: nothing is saved", (await named("Crash before")) === 0 && (await q("select state from request_keys where request_key = 'crash-before-commit-0123456789'"))[0]?.state === "running");
    await old("crash-before-commit-0123456789");
    ran = 0;
    requestKeyTiming.waitMs = 5_000;
    const two = await Promise.all([press("before-commit", "Crash before"), press("before-commit", "Crash before")]);
    check("pressed again twice: now saved, once", ran === 1 && two.every((r) => r.status === 201) && (await named("Crash before")) === 1, two);

    await old("crash-single-0123456789");
    const single = await press("single", "Never");
    check("stopped around a small save: asks to look first, does not save blindly", single.status === 409 && /may already be saved/.test(single.body) && (await named("Never")) === 0, single);
    requestKeyTiming.waitMs = 15_000;
  }

  // ---------- who may see the reply ----------
  {
    const a = await staff(["customers:create"]);
    const b = await staff(["customers:create"]);
    const { POST } = await import("@/app/api/customers/route");
    const key = newKey();
    const body = '{"name":"Private reply"}';
    const send = async (c: string) => read(await POST(request(c, key, body, { "content-type": "application/json" }, "/api/customers")));
    const first = await send(a.cookie);
    check("staff saves a customer", first.status === 201, first);
    const other = await send(b.cookie);
    check("another person with the same key never gets the first person's reply", other.replay === null && other.body !== first.body, other);
    const out = await send("");
    check("a signed-out person gets no stored reply", out.status === 401 && out.replay === null, out);
    await q("update users set permissions = '[]'::jsonb where id = $1", [a.id]);
    const noRight = await send(a.cookie);
    check("access taken away: the stored reply is not given out", noRight.replay === null && noRight.status >= 400 && !noRight.body.includes("Private reply"), noRight);
    await q("update users set status = 'INACTIVE' where id = $1", [b.id]);
    const off = await send(b.cookie);
    check("a switched-off account gets nothing", (off.status === 401 || off.status === 403) && off.replay === null, off);
  }

  // ---------- files ----------
  {
    const form = (fill: number, name = "bill.png") => {
      const f = new FormData();
      f.set("note", "photo");
      f.set("file", new File([new Uint8Array(300_000).fill(fill)], name, { type: "image/png" }));
      return f;
    };
    let sizes: number[] = [];
    const route = withRequestKey(async (req: Request) => {
      const f = (await req.formData()).get("file") as File;
      sizes.push((await f.arrayBuffer()).byteLength);
      return Response.json({ size: f.size });
    });
    const key = newKey();
    await route(request(cookie, key, form(1)));
    const again = await read(await route(request(cookie, key, form(1))));
    check("the same photo sent again: kept once, the file reached the save in full", sizes.length === 1 && sizes[0] === 300_000 && again.replay === "true", { sizes, again });
    check("another photo with the same key: refused", (await route(request(cookie, key, form(2)))).status === 422 && (await route(request(cookie, key, form(1, "other.png")))).status === 422);
    sizes = [];
    const broken = await read(await withRequestKey(async (req: Request) => req.formData().then(() => Response.json({}), () => Response.json({ error: "Send the file as a form upload." }, { status: 400 })))(
      request(cookie, newKey(), "not a form", { "content-type": "multipart/form-data; boundary=x" })
    ));
    check("a broken upload still gets the route's own answer", broken.status === 400 && /form upload/.test(broken.body), broken);
  }

  // ---------- the table ----------
  {
    const old = newKey(), fresh = newKey();
    for (const [k, days] of [[old, 4], [fresh, 2]] as const)
      await q("insert into request_keys (request_key, user_id, method, path, body_hash, access_hash, state, created_at) values ($1, 'x', 'POST', '/x', 'x', 'x', 'done', now() - make_interval(days => $2))", [k, days]);
    resetRequestKeyMemory();
    await saves("Clean")(request(cookie, newKey(), "{}"));
    await LATER(200);
    check("rows older than 3 days are removed, newer ones stay", (await rows(old)) === 0 && (await rows(fresh)) === 1);
  }
  check("the app's own database user may use the table but not change it", (await one("select count(*) from request_keys")) > 0 && /must be owner/.test(await q("alter table request_keys add column x int").then(() => "", (e: Error) => e.message)));
  asOwner("-c", "drop table request_keys");
  {
    const route = saves("No table");
    const key = newKey();
    const r = [await read(await route(request(cookie, key, "{}"))), await read(await route(request(cookie, key, "{}")))];
    check("before the database change is applied: saving works as before, without an error", r.every((x) => x.status === 201) && (await named("No table")) === 2, r);
  }
  applyMigration();
  applyMigration();
  resetRequestKeyMemory();
  {
    const route = saves("Table back");
    const key = newKey();
    await route(request(cookie, key, "{}"));
    await route(request(cookie, key, "{}"));
    check("after it is applied (even twice): protected", (await named("Table back")) === 1);
  }
  const pool = getPostgresPool();
  check("no connection is left waiting", pool.waitingCount === 0 && pool.totalCount === pool.idleCount, [pool.totalCount, pool.idleCount, pool.waitingCount]);
});
