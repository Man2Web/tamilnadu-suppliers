import { NextResponse } from "next/server";
import store from "@/lib/db/store";
import modulesStore from "@/lib/db/modulesStore";
import { MAX_STOCK_QUANTITY, MAX_STOCK_QUANTITY_MESSAGE } from "./productKey";

/**
 * One way to change stock: Stock count, Stock entry, Purchase entry, and bills / returns.
 * The product edit screen and API only change an item's details.
 */

/**
 * A new item's starting stock, saved as Stock in (and "Damaged in godown") entries so it shows in the stock history.
 * If saving the stock fails, the just-added item is removed again, so nothing is left half-made.
 */
export async function addOpeningStock(
  productId: string,
  owned: number,
  damaged: number,
  createdBy: string | null,
  notes = "Opening stock when the item was added"
) {
  try {
    if (!Number.isInteger(owned) || owned < 0 || !Number.isInteger(damaged) || damaged < 0) {
      throw new Error("Stock must be a whole number, 0 or more.");
    }
    if (owned > MAX_STOCK_QUANTITY) throw new Error(MAX_STOCK_QUANTITY_MESSAGE);
    if (damaged > owned) throw new Error("Damaged cannot be more than total owned.");
    if (owned > 0) {
      await modulesStore.createStockEntry({ productId, entryType: "STOCK_IN", quantity: owned, notes, createdBy });
    }
    if (damaged > 0) {
      await modulesStore.createStockEntry({ productId, entryType: "MARK_DAMAGED", quantity: damaged, notes: "Damaged when the item was added", createdBy });
    }
  } catch (err) {
    await store.deleteProduct(productId, { discardNewItem: true }).catch(() => undefined);
    throw err;
  }
}

/**
 * Brings an item's stock to `target` pieces in the godown with one Stock in / Stock out entry (like a stock count),
 * so the change shows in the stock history. Returns the change (0 when it already matched).
 */
export async function setStockTo(productId: string, target: number, createdBy: string | null, notes: string): Promise<number> {
  if (!Number.isInteger(target) || target < 0) throw new Error("Stock must be a whole number, 0 or more.");
  if (target > MAX_STOCK_QUANTITY) throw new Error(MAX_STOCK_QUANTITY_MESSAGE);
  const live = await store.getProduct(productId);
  if (!live) throw new Error("Product not found.");
  const diff = target - (live.availableQuantity || 0);
  if (diff === 0) return 0;
  await modulesStore.createStockEntry({
    productId: live.id,
    entryType: diff > 0 ? "STOCK_IN" : "STOCK_OUT",
    quantity: Math.abs(diff),
    notes,
    createdBy,
  });
  return diff;
}

/** Refuses a product edit that tries to change stock counts; removes unchanged counts from the edit. */
export async function refuseStockChange(id: string, updates: Record<string, unknown>): Promise<NextResponse | null> {
  const fields = ["totalOwnedQuantity", "damagedQuantity"] as const;
  if (!fields.some((f) => f in updates)) return null;
  const live = await store.getProduct(id);
  if (!live) return NextResponse.json({ error: "Product not found." }, { status: 404 });
  for (const f of fields) {
    if (!(f in updates)) continue;
    if (Number(updates[f]) !== Number(live[f] || 0)) {
      return NextResponse.json(
        { error: "Stock is changed in Stock count or Stock entry, so every change shows in the stock history." },
        { status: 400 }
      );
    }
    delete updates[f];
  }
  return null;
}
