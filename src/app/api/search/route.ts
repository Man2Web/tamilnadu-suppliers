import { NextResponse } from "next/server";
import { checkAnyPermissionGuardAsync, getActorFromRequestAsync } from "@/lib/auth/serverAuth";
import { ROUTE_PERMISSIONS } from "@/lib/auth/routePermissions";
import { companyScope, ewayBillsOf } from "@/lib/company/current";
import store from "@/lib/db/store";
import modulesStore from "@/lib/db/modulesStore";
import { friendlyApiError } from "@/lib/db/friendlyError";

export interface SearchHit {
  kind: "BILL" | "QUOTATION" | "CUSTOMER" | "PRODUCT" | "VENDOR" | "PURCHASE" | "EWAY_BILL";
  id: string;
  title: string;
  subtitle: string;
  status?: string;
  amount?: number;
  date?: string;
  href: string;
}

const LIMIT_PER_KIND = 25;

const has = (q: string, ...values: (string | null | undefined)[]) =>
  values.some((v) => v && String(v).toLowerCase().includes(q));

// GET ?q=... searches bills, quotations, customers, products, vendors, purchases and e-way bills
// that the signed-in account is allowed to see. Each kind is searched only when the account can open the page
// its results link to (same checks as those pages), so no result leads to an "Access denied" screen.
export async function GET(req: Request) {
  const denied = await checkAnyPermissionGuardAsync(req, [...ROUTE_PERMISSIONS.globalSearch]);
  if (denied) return denied;
  const actor = await getActorFromRequestAsync(req);
  const can = (perms: readonly string[]) => perms.some((p) => actor.hasPermission(p));

  const q = String(new URL(req.url).searchParams.get("q") || "").trim().toLowerCase();
  if (q.length < 2) return NextResponse.json({ query: q, results: [] });
  const digits = q.replace(/\D/g, "");

  try {
    const { scope, refused } = await companyScope(req);
    if (refused) return refused;
    const results: SearchHit[] = [];
    const tasks: Promise<void>[] = [];

    if (can(ROUTE_PERMISSIONS.billRead)) {
      tasks.push(
        store.getBills().then((bills) => {
          bills
            .filter((b) => scope.has(b.companyId))
            .filter((b) =>
              has(q, b.billNumber, b.customerName, b.customerGstin, b.placeOfSupply, b.deliveryLocation) ||
              (digits.length >= 4 && String(b.customerPhone || "").includes(digits))
            )
            .slice(0, LIMIT_PER_KIND)
            .forEach((b) =>
              results.push({
                kind: "BILL",
                id: b.id,
                title: `Bill ${b.billNumber}`,
                subtitle: `${b.customerName}${b.customerPhone ? ` · ${b.customerPhone}` : ""}`,
                status: b.status,
                amount: b.grandTotal,
                date: b.billDate,
                href: `/bills/${b.id}`,
              })
            );
        })
      );
    }

    if (can(ROUTE_PERMISSIONS.quotationRead)) {
      tasks.push(
        store.getQuotations().then((quotes) => {
          quotes
            .filter((x) => scope.has(x.companyId))
            .filter((x) =>
              has(q, x.quotationNumber, x.customerName, x.customerGstin, x.placeOfSupply, x.deliveryLocation) ||
              (digits.length >= 4 && String(x.customerPhone || "").includes(digits))
            )
            .slice(0, LIMIT_PER_KIND)
            .forEach((x) =>
              results.push({
                kind: "QUOTATION",
                id: x.id,
                title: `Quotation ${x.quotationNumber}`,
                subtitle: `${x.customerName}${x.customerPhone ? ` · ${x.customerPhone}` : ""}`,
                status: x.status,
                amount: x.grandTotal,
                date: x.quotationDate,
                href: `/quotations/${x.id}`,
              })
            );
        })
      );
    }

    // Results open the Customers page, which needs customers:view
    if (actor.hasPermission("customers:view")) {
      tasks.push(
        store.getCustomers().then((customers) => {
          customers
            .filter((c) => scope.has(c.companyId))
            .filter((c) =>
              has(q, c.name, c.contactPerson, c.gstin, c.email, c.billingAddress) ||
              (digits.length >= 4 && String(c.mobile || "").includes(digits))
            )
            .slice(0, LIMIT_PER_KIND)
            .forEach((c) =>
              results.push({
                kind: "CUSTOMER",
                id: c.id,
                title: c.name,
                subtitle: [c.mobile, c.gstin].filter(Boolean).join(" · "),
                href: `/customers?q=${encodeURIComponent(c.mobile || c.name)}`,
              })
            );
        })
      );
    }

    // Results open the Products page, which needs products:view
    if (actor.hasPermission("products:view")) {
      tasks.push(
        store.getProducts().then((products) => {
          products
            .filter((p) => has(q, p.name, (p as any).alias, (p as any).sku, p.categoryName))
            .slice(0, LIMIT_PER_KIND)
            .forEach((p) =>
              results.push({
                kind: "PRODUCT",
                id: p.id,
                title: p.name,
                subtitle: `In godown: ${p.availableQuantity} of ${p.totalOwnedQuantity}`,
                href: `/inventory/products?q=${encodeURIComponent(p.name)}`,
              })
            );
        })
      );
    }

    if (can([...ROUTE_PERMISSIONS.purchaseRead, ...ROUTE_PERMISSIONS.purchaseManage])) {
      tasks.push(
        modulesStore.getVendors().then((vendors) => {
          vendors
            .filter((v) => has(q, v.name, v.contactPerson, v.gstin, v.supplies) || (digits.length >= 4 && String(v.mobile || "").includes(digits)))
            .slice(0, LIMIT_PER_KIND)
            .forEach((v) =>
              results.push({
                kind: "VENDOR",
                id: v.id,
                title: v.name,
                subtitle: [v.mobile, v.gstin, v.supplies].filter(Boolean).join(" · "),
                href: `/vendors?q=${encodeURIComponent(v.name)}`,
              })
            );
        }),
        modulesStore.getPurchases().then((purchases) => {
          purchases
            .filter((p) => has(q, p.purchaseNumber, p.vendorName, p.vendorInvoiceNumber, ...p.items.map((i) => i.itemName)))
            .slice(0, LIMIT_PER_KIND)
            .forEach((p) =>
              results.push({
                kind: "PURCHASE",
                id: p.id,
                title: `Purchase ${p.purchaseNumber}`,
                subtitle: `${p.vendorName}${p.vendorInvoiceNumber ? ` · Inv ${p.vendorInvoiceNumber}` : ""}`,
                amount: p.totalAmount,
                date: p.purchaseDate,
                href: `/purchases?open=${p.id}`,
              })
            );
        })
      );
    }

    if (can(ROUTE_PERMISSIONS.ewayRead)) {
      tasks.push(
        ewayBillsOf(scope).then((ewbs) => {
          ewbs
            .filter((e) => has(q, e.ewayBillNumber, e.billNumber, e.customerName, e.vehicleNumber, e.toPlace))
            .slice(0, LIMIT_PER_KIND)
            .forEach((e) =>
              results.push({
                kind: "EWAY_BILL",
                id: e.id,
                title: `E-way bill ${e.ewayBillNumber}`,
                subtitle: [e.billNumber && `Bill ${e.billNumber}`, e.customerName, e.vehicleNumber].filter(Boolean).join(" · "),
                amount: e.documentValue,
                date: e.ewayDate,
                href: `/eway-bills?q=${encodeURIComponent(e.ewayBillNumber)}`,
              })
            );
        })
      );
    }

    await Promise.all(tasks);
    return NextResponse.json({ query: q, results });
  } catch (err) {
    return NextResponse.json({ error: friendlyApiError(err, "Search failed. Please try again.") }, { status: 500 });
  }
}
