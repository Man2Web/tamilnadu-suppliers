import { NextResponse } from "next/server";
import store from "@/lib/db/store";
import { checkAnyPermissionGuardAsync, getActorFromRequestAsync } from "@/lib/auth/serverAuth";
import { friendlyApiError } from "@/lib/db/friendlyError";
import { addOpeningStock } from "@/lib/inventory/productStock";
import { cleanText, DEFAULT_CATEGORY, MAX_STOCK_QUANTITY, MAX_STOCK_QUANTITY_MESSAGE } from "@/lib/inventory/productKey";
import { withRequestKey } from "@/lib/idempotency/server";

/**
 * Add a new stock item while filling a bill or order ("Add new item" in the item list).
 * Allowed for anyone who can make bills or orders, not only stock managers, and limited to the few fields a bill needs.
 * If an item with the same name and size already exists it is returned instead of making a duplicate.
 */
export const POST = withRequestKey(async function POST(req: Request) {
  const denied = await checkAnyPermissionGuardAsync(req, ["products:create", "bills:create", "bills:amend", "quotations:create", "quotations:edit"]);
  if (denied) return denied;
  try {
    const body = await req.json().catch(() => ({}));
    const name = cleanText(body.name);
    const sizeSpec = cleanText(body.sizeSpec);
    const rate = Math.round(Number(body.rate) * 100) / 100;
    const quantity = Number(body.quantity);

    if (!name) return NextResponse.json({ error: "Type the item name." }, { status: 400 });
    if (name.length > 120) return NextResponse.json({ error: "The item name is too long." }, { status: 400 });
    if (sizeSpec.length > 60) return NextResponse.json({ error: "The size is too long." }, { status: 400 });
    if (!Number.isFinite(rate) || rate < 0 || rate > 10_000_000) return NextResponse.json({ error: "Type a valid rent per day." }, { status: 400 });
    if (!Number.isInteger(quantity) || quantity < 0) {
      return NextResponse.json({ error: "Type how many you have, as a whole number." }, { status: 400 });
    }
    if (quantity > MAX_STOCK_QUANTITY) return NextResponse.json({ error: MAX_STOCK_QUANTITY_MESSAGE }, { status: 400 });

    // Same name and size as an item in use: give back that item (same check as the store's duplicate rule)
    const existing = await store.findActiveProductByKey(name, sizeSpec);
    if (existing) return NextResponse.json({ product: existing, existing: true });

    const actor = await getActorFromRequestAsync(req);
    const product = await store.createProduct({
      name,
      sizeSpec: sizeSpec || null,
      unit: "Nos",
      categoryName: DEFAULT_CATEGORY,
      defaultRentalRate: rate,
      rentalRateUnit: "PER_DAY",
      minRentalDuration: 1,
      totalOwnedQuantity: 0,
      availableQuantity: 0,
      isActive: true,
      notes: `Added from a bill or order by ${actor?.name || "staff"}`,
    });
    // Starting stock saved as a Stock in entry so it shows in the stock history (the item is removed again if that fails)
    await addOpeningStock(product.id, quantity, 0, actor?.name || null);
    return NextResponse.json({ product: (await store.getProduct(product.id)) || product, existing: false }, { status: 201 });
  } catch (err) {
    return NextResponse.json({ error: friendlyApiError(err) }, { status: 400 });
  }
});
