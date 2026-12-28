import { NextResponse } from "next/server";
import store from "@/lib/db/store";
import { checkPermissionGuardAsync, checkAnyPermissionGuardAsync, getActorFromRequestAsync } from "@/lib/auth/serverAuth";
import { ROUTE_PERMISSIONS } from "@/lib/auth/routePermissions";
import { friendlyApiError } from "@/lib/db/friendlyError";
import { addOpeningStock, refuseStockChange } from "@/lib/inventory/productStock";
import { categoryOrDefault, MAX_STOCK_QUANTITY, MAX_STOCK_QUANTITY_MESSAGE } from "@/lib/inventory/productKey";
import { withRequestKey } from "@/lib/idempotency/server";

/** Blank means 0; anything else must be a whole number 0 or more (null when it is not). */
function wholeCount(value: unknown): number | null {
  if (value === undefined || value === null || value === "") return 0;
  const n = Number(value);
  return Number.isInteger(n) && n >= 0 ? n : null;
}

export async function GET(req: Request) {
  const denied = await checkAnyPermissionGuardAsync(req, [...ROUTE_PERMISSIONS.catalogRead]);
  if (denied) return denied;
  const { searchParams } = new URL(req.url);
  const query = searchParams.get("q")?.toLowerCase();
  const category = searchParams.get("category");

  let products = await store.getProducts();
  // Items ticked "Not in use" are hidden from bills, quotations and the other item lists;
  // the Products page asks for all=1 so the owner can still see and switch them back on.
  if (searchParams.get("all") !== "1") {
    products = products.filter((p) => p.isActive !== false);
  }

  if (query) {
    products = products.filter(
      (p) =>
        p.name.toLowerCase().includes(query) ||
        (p.alias && p.alias.toLowerCase().includes(query)) ||
        (p.sizeSpec && p.sizeSpec.toLowerCase().includes(query))
    );
  }

  if (category) {
    // An item with no category is in "General"
    products = products.filter((p) => categoryOrDefault(p.categoryName) === categoryOrDefault(category));
  }

  return NextResponse.json(products);
}

export const POST = withRequestKey(async function POST(req: Request) {
  const denied = await checkPermissionGuardAsync(req, "products:create");
  if (denied) return denied;

  try {
    const body = await req.json();
    if (!body || typeof body !== "object" || !String(body.name ?? "").trim()) {
      return NextResponse.json({ error: "Type the item name." }, { status: 400 });
    }
    // A new product starts with nothing on rent, reserved or missing: ready to rent = owned - damaged.
    const owned = wholeCount(body.totalOwnedQuantity);
    const damaged = wholeCount(body.damagedQuantity);
    if (owned === null) return NextResponse.json({ error: "Total owned must be a whole number, 0 or more." }, { status: 400 });
    if (damaged === null) return NextResponse.json({ error: "Damaged must be a whole number, 0 or more." }, { status: 400 });
    if (owned > MAX_STOCK_QUANTITY || damaged > MAX_STOCK_QUANTITY) {
      return NextResponse.json({ error: MAX_STOCK_QUANTITY_MESSAGE }, { status: 400 });
    }
    if (damaged > owned) return NextResponse.json({ error: "Damaged cannot be more than total owned." }, { status: 400 });
    // The item starts at 0; its opening stock is saved as a Stock in entry so it shows in the stock history.
    // createProduct trims the name, saves a blank category as "General", checks the rates and refuses a second
    // item in use with the same name and size.
    const product = await store.createProduct({
      ...body,
      totalOwnedQuantity: 0,
      damagedQuantity: 0,
      availableQuantity: 0,
      reservedQuantity: 0,
      rentedQuantity: 0,
      missingQuantity: 0,
      maintenanceQuantity: 0,
    });
    const actor = await getActorFromRequestAsync(req);
    // On failure addOpeningStock removes the new item again.
    await addOpeningStock(product.id, owned, damaged, actor.name || actor.username || null);
    return NextResponse.json((await store.getProduct(product.id)) || product, { status: 201 });
  } catch (err: any) {
    return NextResponse.json({ error: friendlyApiError(err) }, { status: 400 });
  }
});

export const PUT = withRequestKey(async function PUT(req: Request) {
  const denied = await checkPermissionGuardAsync(req, "products:edit");
  if (denied) return denied;

  try {
    const body = await req.json();
    const { id, ...updates } = body;
    if (!id) return NextResponse.json({ error: "Product ID is required" }, { status: 400 });
    const stockRefusal = await refuseStockChange(id, updates);
    if (stockRefusal) return stockRefusal;
    // Details only: stock changes go through Stock count / Stock entry so they show in the stock history.
    const actor = await getActorFromRequestAsync(req);
    const product = await store.updateProductDetails(id, updates, actor.name || actor.username || null);
    return NextResponse.json(product);
  } catch (err: any) {
    return NextResponse.json({ error: friendlyApiError(err) }, { status: 400 });
  }
});
