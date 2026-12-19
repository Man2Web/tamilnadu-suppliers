import { NextResponse } from "next/server";
import store from "@/lib/db/store";
import { checkPermissionGuardAsync, checkAnyPermissionGuardAsync, getActorFromRequestAsync } from "@/lib/auth/serverAuth";
import { ROUTE_PERMISSIONS } from "@/lib/auth/routePermissions";
import { friendlyApiError } from "@/lib/db/friendlyError";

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

  if (query) {
    products = products.filter(
      (p) =>
        p.name.toLowerCase().includes(query) ||
        (p.alias && p.alias.toLowerCase().includes(query)) ||
        (p.sizeSpec && p.sizeSpec.toLowerCase().includes(query))
    );
  }

  if (category) {
    products = products.filter((p) => p.categoryName === category);
  }

  return NextResponse.json(products);
}

export async function POST(req: Request) {
  const denied = await checkPermissionGuardAsync(req, "products:create");
  if (denied) return denied;

  try {
    const body = await req.json();
    if (!body.name || body.name.trim().length === 0) {
      return NextResponse.json({ error: "Product name is required" }, { status: 400 });
    }
    // A new product starts with nothing on rent, reserved or missing: ready to rent = owned - damaged.
    const owned = wholeCount(body.totalOwnedQuantity);
    const damaged = wholeCount(body.damagedQuantity);
    if (owned === null) return NextResponse.json({ error: "Total owned must be a whole number, 0 or more." }, { status: 400 });
    if (damaged === null) return NextResponse.json({ error: "Damaged must be a whole number, 0 or more." }, { status: 400 });
    if (damaged > owned) return NextResponse.json({ error: "Damaged cannot be more than total owned." }, { status: 400 });
    // Same name and size twice would split stock across two items
    const key = (n: unknown, sz: unknown) => `${String(n || "").trim().toLowerCase()}|${String(sz || "").trim().toLowerCase()}`;
    const wanted = key(body.name, body.sizeSpec);
    if ((await store.getProducts()).some((p) => key(p.name, p.sizeSpec) === wanted)) {
      return NextResponse.json({ error: "An item with this name and size already exists. Add stock to it instead (Stock entry)." }, { status: 400 });
    }
    const product = await store.createProduct({
      ...body,
      totalOwnedQuantity: owned,
      damagedQuantity: damaged,
      availableQuantity: owned - damaged,
      reservedQuantity: 0,
      rentedQuantity: 0,
      missingQuantity: 0,
      maintenanceQuantity: 0,
    });
    return NextResponse.json(product, { status: 201 });
  } catch (err: any) {
    return NextResponse.json({ error: friendlyApiError(err) }, { status: 400 });
  }
}

export async function PUT(req: Request) {
  const denied = await checkPermissionGuardAsync(req, "products:edit");
  if (denied) return denied;

  try {
    const body = await req.json();
    const { id, ...updates } = body;
    if (!id) return NextResponse.json({ error: "Product ID is required" }, { status: 400 });
    // Live stock counts are kept by the server; only details, total owned and damaged can change here.
    const actor = await getActorFromRequestAsync(req);
    const product = await store.updateProductDetails(id, updates, actor.name || actor.username || null);
    return NextResponse.json(product);
  } catch (err: any) {
    return NextResponse.json({ error: friendlyApiError(err) }, { status: 400 });
  }
}
