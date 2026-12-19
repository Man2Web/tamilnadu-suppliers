// ============================================================================
// PRODUCT CATEGORIES: one list used by the Products page, Stock count and the Excel import.
// The list is every category saved in the categories table plus any name an item already uses,
// and always "General" (the category of an item with none chosen).
// Uses the same backend switch as the main store (DB_PROVIDER).
// ============================================================================

import crypto from "crypto";
import { friendlyDbError } from "@/lib/db/friendlyError";
import { getSupabaseAdminClient } from "@/lib/db/supabaseClient";
import { resolveDbProvider } from "@/lib/db/provider";
import { postgresExecutor } from "@/lib/db/postgresClient";
import { categoryOrDefault, cleanText, DEFAULT_CATEGORY } from "./productKey";

type Exec = any;

function db(): Exec {
  return resolveDbProvider() === "postgres" ? postgresExecutor : getSupabaseAdminClient();
}

async function inTransaction<T>(fn: (exec: Exec) => Promise<T>): Promise<T> {
  if (resolveDbProvider() === "postgres") return postgresExecutor.transaction((tx) => fn(tx));
  return fn(getSupabaseAdminClient());
}

function fail(context: string, error: unknown): never {
  throw new Error(friendlyDbError(context, error as any));
}

export interface CategoryListItem {
  /** Row id in the categories table (null for a name only used by items so far). */
  id: string | null;
  name: string;
  /** Items (in use or not) with this category. */
  productCount: number;
}

const same = (a: unknown, b: unknown) => cleanText(a).toLowerCase() === cleanText(b).toLowerCase();

/** Every category name, sorted, with how many items use it. */
export async function listCategories(exec: Exec = db()): Promise<CategoryListItem[]> {
  const { data: rows, error } = await exec.from("categories").select("id, name");
  if (error) fail("loading the categories", error);
  const { data: products, error: productError } = await exec.from("products").select("category_name");
  if (productError) fail("counting items per category", productError);

  const list: CategoryListItem[] = [];
  const find = (name: string) => list.find((c) => same(c.name, name));
  for (const r of Array.isArray(rows) ? rows : []) {
    if (cleanText(r.name) && !find(r.name)) list.push({ id: r.id, name: cleanText(r.name), productCount: 0 });
  }
  for (const p of Array.isArray(products) ? products : []) {
    const name = categoryOrDefault(p.category_name);
    const hit = find(name);
    if (hit) hit.productCount++;
    else list.push({ id: null, name, productCount: 1 });
  }
  if (!find(DEFAULT_CATEGORY)) list.push({ id: null, name: DEFAULT_CATEGORY, productCount: 0 });
  return list.sort((a, b) => a.name.localeCompare(b.name));
}

function checkName(raw: unknown): string {
  const name = cleanText(raw);
  if (!name) throw new Error("Type the category name.");
  if (name.length > 60) throw new Error("The category name is too long.");
  return name;
}

/** Adds a category (refused when the name is already in the list). */
export async function addCategory(rawName: unknown): Promise<CategoryListItem> {
  const name = checkName(rawName);
  const existing = (await listCategories()).find((c) => same(c.name, name));
  if (existing) throw new Error(`"${existing.name}" is already in the list.`);
  const id = crypto.randomUUID();
  const now = new Date().toISOString();
  const { error } = await db()
    .from("categories")
    .insert({ id, name, code: name.replace(/[^A-Za-z0-9]/g, "").slice(0, 4).toUpperCase() || null, is_active: true, created_at: now, updated_at: now });
  if (error) fail("adding the category", error);
  return { id, name, productCount: 0 };
}

/**
 * Renames a category everywhere: the category list and every item in it. Renaming to a name already in the
 * list moves the items into that category (handy for joining "Other" into "General").
 */
export async function renameCategory(rawFrom: unknown, rawTo: unknown): Promise<{ name: string; moved: number }> {
  const from = checkName(rawFrom);
  const to = checkName(rawTo);
  if (from === to) return { name: to, moved: 0 };
  return inTransaction(async (exec) => {
    const all = await listCategories(exec);
    const source = all.find((c) => same(c.name, from));
    if (!source) throw new Error(`There is no category called "${from}". Reload the page and try again.`);
    const target = all.find((c) => same(c.name, to) && c !== source);
    const now = new Date().toISOString();

    // The row in the categories table: renamed, or removed when its items join another category.
    const { data: rows, error } = await exec.from("categories").select("id, name");
    if (error) fail("loading the categories", error);
    const sourceRows = (Array.isArray(rows) ? rows : []).filter((r: any) => same(r.name, from));
    let targetRow = (Array.isArray(rows) ? rows : []).find((r: any) => same(r.name, to) && !sourceRows.includes(r));
    if (!targetRow && !target) {
      if (sourceRows[0]) {
        const { error: renameError } = await exec.from("categories").update({ name: to, updated_at: now }).eq("id", sourceRows[0].id);
        if (renameError) fail("renaming the category", renameError);
        targetRow = { id: sourceRows[0].id, name: to };
        sourceRows.shift();
      } else {
        const id = crypto.randomUUID();
        const { error: addError } = await exec.from("categories").insert({ id, name: to, is_active: true, created_at: now, updated_at: now });
        if (addError) fail("adding the category", addError);
        targetRow = { id, name: to };
      }
    }
    const finalName = targetRow ? cleanText(targetRow.name) : target ? target.name : to;

    // Every item in the old category (a blank category counts as "General")
    const { data: products, error: productError } = await exec.from("products").select("id, category_name");
    if (productError) fail("loading the items", productError);
    const moving = (Array.isArray(products) ? products : []).filter((p: any) => same(categoryOrDefault(p.category_name), from));
    for (const p of moving) {
      const { error: moveError } = await exec
        .from("products")
        .update({ category_name: finalName, category_id: targetRow ? targetRow.id : null, updated_at: now })
        .eq("id", p.id);
      if (moveError) fail("moving the items to the new category", moveError);
    }
    for (const r of sourceRows) {
      const { error: delError } = await exec.from("categories").delete().eq("id", r.id);
      if (delError) fail("removing the old category", delError);
    }
    return { name: finalName, moved: moving.length };
  });
}
