// ============================================================================
// TAMILNADU SUPPLIERS - ONE PRESS, ONE SAVE (server)
// Every saving route is wrapped with withRequestKey(). The browser sends a
// request key with each save (src/lib/idempotency/client.ts). When the same
// key comes again (button pressed twice, or tried again after the reply was
// lost), the work is not done again: the first reply is given back.
// No key, or the request_keys table not there yet: the route works as before.
// ============================================================================

import { createHash, createHmac } from "node:crypto";
import { NextResponse } from "next/server";
import { getActorFromRequestAsync, type RequestActor } from "@/lib/auth/serverAuth";
import { getPostgresPool } from "@/lib/db/postgresClient";
import { resolveDbProvider } from "@/lib/db/provider";
import { cleanEnvValue } from "@/lib/db/guard";
import { requestKeyRun, type RequestKeyRun } from "./context";
import { REPLAY_HEADER, REQUEST_KEY_HEADER, STILL_SAVING, STATUS_HEADER } from "./names";

const ALREADY_SAVED = "This was already saved. Refresh the page to see it.";
const MAY_BE_SAVED = "This may already be saved. Refresh the page and check before saving again.";
const STILL_SAVING_MESSAGE = "Still saving. Please wait a moment.";
const DIFFERENT_BODY = "This was already sent with other details. Refresh the page and try again.";
const TRY_AGAIN = "Could not save just now. Please try again.";

/** Changed only by tests. */
export const requestKeyTiming = {
  /** How long a second press waits for the first one's reply. */
  waitMs: 15_000,
  /** A save that showed no life for this long has stopped (server restarted). */
  staleSeconds: 60,
  heartbeatMs: 15_000,
  keepDays: 3,
  cleanEveryMs: 60 * 60 * 1000,
};

const MAX_STORED_REPLY = 1_000_000;
const KEY_PATTERN = /^[A-Za-z0-9_-]{16,100}$/;

const memory = globalThis as typeof globalThis & { __tnsRequestKeys?: { tableMissingUntil: number; cleanedAt: number } };
const shared = (memory.__tnsRequestKeys ??= { tableMissingUntil: 0, cleanedAt: 0 });

interface KeyRow {
  id: string;
  state: "running" | "writing" | "committed" | "done";
  body_hash: string;
  access_hash: string;
  response_status: number | null;
  response_type: string | null;
  response_body: string | null;
  stale: boolean;
}

/** Straight to the pool: these statements are the bookkeeping itself, not part of the save. */
const sql = <T = KeyRow>(text: string, params: unknown[]): Promise<{ rows: T[] }> =>
  getPostgresPool().query(text, params as never[]) as unknown as Promise<{ rows: T[] }>;

/** Signed, so a password inside a saved form can never be guessed from the stored value. */
const fingerprint = (value: string | Buffer): string =>
  createHmac("sha256", cleanEnvValue(process.env.SESSION_SECRET) || "tns-request-keys").update(value).digest("hex");

async function hashBody(req: Request): Promise<string> {
  try {
    return await readAndHash(req.clone());
  } catch {
    return fingerprint("unreadable"); // the route itself answers a broken upload in plain words
  }
}

async function readAndHash(copy: Request): Promise<string> {
  const type = copy.headers.get("content-type") || "";
  if (!/multipart\/form-data/i.test(type)) return fingerprint(Buffer.from(await copy.arrayBuffer()));
  // The browser puts a different separator into every file upload, so the fields and files are compared, not the raw bytes.
  const form = await copy.formData();
  const parts: string[] = [];
  for (const [name, value] of form.entries()) {
    if (typeof value === "string") parts.push(JSON.stringify([name, value]));
    else {
      const content = createHash("sha256").update(Buffer.from(await value.arrayBuffer())).digest("hex");
      parts.push(JSON.stringify([name, value.name, value.type, value.size, content]));
    }
  }
  return fingerprint(parts.join("\n"));
}

/** What this person may do right now. A stored reply is given back only while this is unchanged. */
function accessOf(actor: RequestActor): string {
  const permissions = Array.isArray(actor.user?.permissions) ? [...actor.user.permissions].map(String).sort() : [];
  return fingerprint(JSON.stringify([actor.role, permissions]));
}

const problem = (error: string, status: number, headers: Record<string, string> = {}) => NextResponse.json({ error }, { status, headers });

function giveBack(row: KeyRow, access: string): Response {
  if (row.access_hash !== access || row.response_body === null) return problem(ALREADY_SAVED, 409);
  return new NextResponse(row.response_status === 204 ? null : row.response_body, {
    status: row.response_status || 200,
    headers: { "content-type": row.response_type || "application/json", [REPLAY_HEADER]: "true" },
  });
}

const tableMissing = (err: unknown) => ["42P01", "42501"].includes(String((err as { code?: string })?.code || ""));

function cleanOldRows(): void {
  if (Date.now() - shared.cleanedAt < requestKeyTiming.cleanEveryMs) return;
  shared.cleanedAt = Date.now();
  sql("DELETE FROM public.request_keys WHERE created_at < now() - make_interval(days => $1)", [requestKeyTiming.keepDays]).catch(() => {});
}

/**
 * Takes the key for this request, or answers from the first request with the same key.
 * Returns the row id to run with, or the finished answer.
 */
async function takeKey(
  who: { key: string; userId: string; method: string; path: string; body: string; access: string }
): Promise<{ id: string } | { answer: Response }> {
  const until = Date.now() + requestKeyTiming.waitMs;
  let pause = 60;
  for (;;) {
    const taken = await sql<{ id: string }>(
      `INSERT INTO public.request_keys (request_key, user_id, method, path, body_hash, access_hash)
       VALUES ($1, $2, $3, $4, $5, $6)
       ON CONFLICT (request_key, user_id, method, path) DO NOTHING RETURNING id`,
      [who.key, who.userId, who.method, who.path, who.body, who.access]
    );
    if (taken.rows[0]) return { id: taken.rows[0].id };

    const found = await sql(
      `SELECT id, state, body_hash, access_hash, response_status, response_type, response_body,
              touched_at < now() - make_interval(secs => $5) AS stale
         FROM public.request_keys WHERE request_key = $1 AND user_id = $2 AND method = $3 AND path = $4`,
      [who.key, who.userId, who.method, who.path, requestKeyTiming.staleSeconds]
    );
    const row = found.rows[0];
    // The first one failed in between and gave the key free: try to take it.
    if (!row) continue;
    if (row.body_hash !== who.body) return { answer: problem(DIFFERENT_BODY, 422) };
    if (row.state === "done") return { answer: giveBack(row, who.access) };
    if (row.stale) {
      if (row.state === "committed") return { answer: problem(ALREADY_SAVED, 409) };
      if (row.state === "writing") return { answer: problem(MAY_BE_SAVED, 409) };
      // Stopped before anything was saved: safe to do now. Only one request can take it over.
      const over = await sql<{ id: string }>(
        `UPDATE public.request_keys SET touched_at = now(), access_hash = $3
          WHERE id = $1 AND state = 'running' AND touched_at < now() - make_interval(secs => $2) RETURNING id`,
        [row.id, requestKeyTiming.staleSeconds, who.access]
      );
      if (over.rows[0]) return { id: over.rows[0].id };
    }
    if (Date.now() >= until) return { answer: problem(STILL_SAVING_MESSAGE, 409, { [STATUS_HEADER]: STILL_SAVING, "Retry-After": "2" }) };
    await new Promise((r) => setTimeout(r, pause));
    pause = Math.min(400, pause * 1.5);
  }
}

/** Frees the key so the person can correct and save again; keeps it when part of the work is already saved. */
async function closeFailed(run: RequestKeyRun, serverError: boolean): Promise<void> {
  try {
    if (serverError && run.saved) {
      await sql("UPDATE public.request_keys SET state = 'writing', touched_at = now() - interval '1 day' WHERE id = $1", [run.id]);
    } else {
      await sql("DELETE FROM public.request_keys WHERE id = $1", [run.id]);
    }
  } catch (err) {
    console.error("[requestKeys] Could not close a failed request:", (err as Error)?.message);
  }
}

async function keepReply(run: RequestKeyRun, res: Response): Promise<void> {
  const type = res.headers.get("content-type") || "";
  const body = res.status === 204 ? "" : /json|text/i.test(type) ? await res.clone().text() : null;
  const kept = body !== null && body.length <= MAX_STORED_REPLY && !body.includes("\u0000") ? body : null;
  const save = () =>
    sql(
      `UPDATE public.request_keys SET state = 'done', response_status = $2, response_type = $3, response_body = $4, touched_at = now() WHERE id = $1`,
      [run.id, res.status, type || null, kept]
    );
  try {
    await save().catch(save);
  } catch (err) {
    // The work itself is saved and its reply still goes out; a repeat is then told it was already saved.
    console.error("[requestKeys] Could not keep the reply:", (err as Error)?.message);
  }
}

/**
 * Wraps a saving route: the same request key never does the work twice.
 * `export const POST = withRequestKey(async function POST(req, ctx) { ... });`
 */
export function withRequestKey<R extends Request, A extends unknown[]>(
  handler: (req: R, ...rest: A) => Promise<Response>
): (req: R, ...rest: A) => Promise<Response> {
  return async function keyed(req: R, ...rest: A): Promise<Response> {
    const key = (req.headers.get(REQUEST_KEY_HEADER) || "").trim();
    // A route that calls another wrapped route (PATCH -> PUT) is already covered by the outer one.
    if (!KEY_PATTERN.test(key) || requestKeyRun.getStore() || Date.now() < shared.tableMissingUntil) return handler(req, ...rest);
    let onPostgres = false;
    try {
      onPostgres = resolveDbProvider() === "postgres";
    } catch {
      /* the route itself reports a wrong setup */
    }
    if (!onPostgres) return handler(req, ...rest);

    // Not signed in, signed out or switched off: the route refuses, and nothing is ever given back from the store.
    const actor = await getActorFromRequestAsync(req);
    if (!actor.isAuthenticated || !actor.userId) return handler(req, ...rest);

    let taken: Awaited<ReturnType<typeof takeKey>>;
    try {
      const url = new URL(req.url);
      taken = await takeKey({
        key,
        userId: String(actor.userId),
        method: req.method.toUpperCase(),
        path: url.pathname + url.search,
        body: await hashBody(req),
        access: accessOf(actor),
      });
    } catch (err) {
      if (tableMissing(err)) {
        // The code is live but the database change is not applied yet: save as before, look again in a minute.
        shared.tableMissingUntil = Date.now() + 60_000;
        return handler(req, ...rest);
      }
      console.error("[requestKeys] Could not check the request key:", (err as Error)?.message);
      return problem(TRY_AGAIN, 503);
    }
    if ("answer" in taken) return taken.answer;
    cleanOldRows();

    const run: RequestKeyRun = { id: taken.id, saved: false, marked: false };
    const heartbeat = setInterval(() => {
      sql("UPDATE public.request_keys SET touched_at = now() WHERE id = $1 AND state <> 'done'", [run.id]).catch(() => {});
    }, requestKeyTiming.heartbeatMs);
    (heartbeat as { unref?: () => void }).unref?.();
    try {
      const res = await requestKeyRun.run(run, () => handler(req, ...rest));
      if (res.ok) await keepReply(run, res);
      else await closeFailed(run, res.status >= 500);
      return res;
    } catch (err) {
      await closeFailed(run, true);
      throw err;
    } finally {
      clearInterval(heartbeat);
    }
  };
}

/** For tests: forget that the table was missing and when old rows were cleaned. */
export function resetRequestKeyMemory(): void {
  shared.tableMissingUntil = 0;
  shared.cleanedAt = 0;
}
