// ============================================================================
// TAMILNADU SUPPLIERS - ONE PRESS, ONE SAVE (server, shared with the database client)
// While a save with a request key is running, this remembers which row of
// request_keys it belongs to, so a database transaction can mark that row
// "committed" in the very same transaction. If the server stops between the
// commit and the reply, the next try then knows the save already happened.
// ============================================================================

import { AsyncLocalStorage } from "node:async_hooks";

type Query = (sql: string, params: unknown[]) => Promise<unknown>;

export interface RequestKeyRun {
  /** Row in request_keys. */
  id: string;
  /** Something of this request is already saved for good (a transaction or a single statement). */
  saved: boolean;
  /** The row already says "writing" or "committed". */
  marked: boolean;
}

// On globalThis: Next.js can load this file once per route bundle, and all of them must see the same run.
const holder = globalThis as typeof globalThis & { __tnsRequestKeyRun?: AsyncLocalStorage<RequestKeyRun> };
export const requestKeyRun: AsyncLocalStorage<RequestKeyRun> = (holder.__tnsRequestKeyRun ??= new AsyncLocalStorage<RequestKeyRun>());

const WRITE_SQL = /^\s*(INSERT|UPDATE|DELETE|SELECT \* FROM public\."[a-z_]+"\()/i;

/** Just before COMMIT, on the transaction's own connection. */
export async function markCommitted(query: Query): Promise<void> {
  const run = requestKeyRun.getStore();
  if (!run) return;
  await query("UPDATE public.request_keys SET state = 'committed', touched_at = now() WHERE id = $1 AND state <> 'done'", [run.id]);
}

/** After COMMIT went through. */
export function noteCommitted(): void {
  const run = requestKeyRun.getStore();
  if (run) {
    run.saved = true;
    run.marked = true;
  }
}

/** A single statement outside a transaction: note "writing" first, because it is saved the moment it runs. */
export async function runSingleStatement<T>(sql: string, run: () => Promise<T>, query: Query): Promise<T> {
  const current = requestKeyRun.getStore();
  if (!current || !WRITE_SQL.test(sql)) return run();
  if (!current.marked) {
    await query("UPDATE public.request_keys SET state = 'writing', touched_at = now() WHERE id = $1 AND state = 'running'", [current.id]);
    current.marked = true;
  }
  const result = await run();
  current.saved = true;
  return result;
}
