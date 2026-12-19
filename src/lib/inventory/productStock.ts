import { NextResponse } from "next/server";
import store from "@/lib/db/store";
import modulesStore from "@/lib/db/modulesStore";

/**
 * One way to change stock: Stock count, Stock entry, Purchase entry, and bills / returns.
 * The product edit screen and API only change an item's details.
 */

/** A new item's starting stock, saved as Stock in (and Found damaged) entries so it shows in the stock history. */
export async function addOpeningStock(productId: string, owned: number, damaged: number, createdBy: string | null) {
  if (owned > 0) {
    await modulesStore.createStockEntry({ productId, entryType: "STOCK_IN", quantity: owned, notes: "Opening stock when the item was added", createdBy });
  }
  if (damaged > 0) {
    await modulesStore.createStockEntry({ productId, entryType: "MARK_DAMAGED", quantity: damaged, notes: "Damaged when the item was added", createdBy });
  }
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
