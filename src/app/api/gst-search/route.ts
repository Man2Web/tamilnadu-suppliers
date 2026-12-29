import { NextResponse } from "next/server";
import { checkAnyPermissionGuardAsync, getActorFromRequestAsync } from "@/lib/auth/serverAuth";
import { ROUTE_PERMISSIONS } from "@/lib/auth/routePermissions";
import { companyScope } from "@/lib/company/current";
import store from "@/lib/db/store";
import modulesStore from "@/lib/db/modulesStore";
import { friendlyApiError } from "@/lib/db/friendlyError";
import { checkGstin, GST_PORTAL_SEARCH_URL } from "@/lib/utils/gstin";

interface GstMatch {
  source: "CUSTOMER" | "VENDOR" | "COMPANY";
  id: string;
  name: string;
  gstin: string;
  phone?: string | null;
  address?: string | null;
  href: string;
}

// GET ?q=<GSTIN or name>
// - A 15-character GSTIN is checked offline (format, check digit, state, PAN) and matched against
//   customers, vendors and our own companies.
// - A name returns matching customers/vendors/companies that have a GSTIN, each with its check result.
export async function GET(req: Request) {
  const denied = await checkAnyPermissionGuardAsync(req, [...ROUTE_PERMISSIONS.gstSearch]);
  if (denied) return denied;
  const raw = String(new URL(req.url).searchParams.get("q") || "").trim();
  if (raw.length < 2) return NextResponse.json({ check: null, matches: [], portalUrl: GST_PORTAL_SEARCH_URL });

  // Only matches whose page this account can open (same checks as the Customers, Vendors and Companies pages)
  const actor = await getActorFromRequestAsync(req);
  const canCustomers = actor.hasPermission("customers:view");
  const canVendors = [...ROUTE_PERMISSIONS.purchaseRead, ...ROUTE_PERMISSIONS.purchaseManage].some((p) => actor.hasPermission(p));
  const canCompanies = actor.role === "SUPER_ADMIN";

  try {
    const compact = raw.toUpperCase().replace(/\s+/g, "");
    const looksLikeGstin = /^[0-9]{2}[A-Z0-9]{13}$/.test(compact);
    const check = looksLikeGstin ? checkGstin(compact) : null;
    const needle = raw.toLowerCase();

    const { scope, refused } = await companyScope(req);
    if (refused) return refused;
    const [customers, vendors, companies] = await Promise.all([
      canCustomers ? store.getCustomers().then((list) => list.filter((c) => scope.has(c.companyId))) : [],
      canVendors ? modulesStore.getVendors().catch(() => []) : [],
      canCompanies ? store.getCompanies() : [],
    ]);

    const matches: GstMatch[] = [];
    const take = (gstin: string | null | undefined, name: string) =>
      Boolean(gstin) &&
      (looksLikeGstin ? String(gstin).toUpperCase() === compact : name.toLowerCase().includes(needle) || String(gstin).toLowerCase().includes(needle));

    for (const c of customers) {
      if (take(c.gstin, c.name)) {
        matches.push({ source: "CUSTOMER", id: c.id, name: c.name, gstin: String(c.gstin).toUpperCase(), phone: c.mobile, address: c.billingAddress, href: `/customers?q=${encodeURIComponent(c.mobile || c.name)}` });
      }
    }
    for (const v of vendors) {
      if (take(v.gstin, v.name)) {
        matches.push({ source: "VENDOR", id: v.id, name: v.name, gstin: String(v.gstin).toUpperCase(), phone: v.mobile, address: v.address, href: `/vendors?q=${encodeURIComponent(v.name)}` });
      }
    }
    for (const co of companies) {
      const name = co.displayName || co.name;
      if (take(co.gstin, name)) {
        matches.push({ source: "COMPANY", id: co.id, name, gstin: String(co.gstin).toUpperCase(), phone: co.phone, address: co.address, href: `/companies/${co.id}/edit` });
      }
    }

    return NextResponse.json({
      check,
      matches: matches.slice(0, 100).map((m) => ({ ...m, check: checkGstin(m.gstin) })),
      portalUrl: GST_PORTAL_SEARCH_URL,
    });
  } catch (err) {
    return NextResponse.json({ error: friendlyApiError(err, "GST search failed.") }, { status: 500 });
  }
}
