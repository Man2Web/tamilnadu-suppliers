// ============================================================================
// TAMILNADU SUPPLIERS - MENU LINKS (one list for the menus, the Shortcuts page and the server)
// The side menu, the phone tab bar and "More" (AppMenu.tsx) draw these; Settings -> Shortcuts
// offers their pages; the shortcuts API checks a saved shortcut opens one of them. Plain data, no React,
// so the server can read it. Icons are added by the menu component.
// ============================================================================

export type PermissionCheck = (permission: string) => boolean;

export const BILL_VIEW = ["bills:view", "bills:create", "bills:amend"];
export const QUOTE_VIEW = ["quotations:view", "quotations:create", "quotations:edit"];

// ---------------------------------------------------------------------------
// Owner and accountant (Admin / Super Admin): left sidebar, laid out like Zoho Books
// ---------------------------------------------------------------------------

export interface SideLink {
  name: string;
  href: string;
  anyOf: string[];
  /** A second list: one of these is needed as well (the page asks for both). */
  alsoAnyOf?: string[];
  /** Small "+" beside the link, like Zoho's quick create. */
  create?: { href: string; anyOf: string[]; label: string };
  badge?: "alerts";
  /** Super Admin only (these pages and their APIs refuse every other role, whatever its permissions). */
  superAdminOnly?: boolean;
}

export interface SideSectionData {
  key: string;
  name: string;
  href?: string;
  anyOf?: string[];
  links?: SideLink[];
  badge?: "alerts";
}

export const SIDEBAR_SECTIONS: SideSectionData[] = [
  { key: "home", name: "Home", href: "/dashboard", anyOf: [] },
  {
    key: "search",
    name: "Search",
    href: "/search",
    anyOf: ["bills:view", "quotations:view", "customers:view", "products:view", "bills:create", "quotations:create"],
  },
  {
    key: "items",
    name: "Items",
    links: [
      { name: "Products and stock", href: "/inventory/products", anyOf: ["products:view", "inventory:availability"] },
      { name: "Stock entry", href: "/inventory/stock-entry", anyOf: ["products:edit", "products:write", "stock:adjust"] },
      { name: "Stock count", href: "/inventory/stock-count", anyOf: ["products:edit", "products:write", "stock:adjust"] },
      { name: "Shortage list", href: "/shortages", anyOf: [...BILL_VIEW, "returns:process"] },
    ],
  },
  {
    key: "rentals",
    name: "Rentals",
    links: [
      { name: "Customers", href: "/customers", anyOf: ["customers:view"] },
      { name: "Regular customer rates", href: "/customers/rates", anyOf: ["customers:view", "customers:edit"] },
      { name: "Quotations", href: "/quotations", anyOf: QUOTE_VIEW, create: { href: "/quotations/create", anyOf: ["quotations:create"], label: "New quotation" } },
      { name: "Bills", href: "/bills", anyOf: BILL_VIEW, create: { href: "/bills/create", anyOf: ["bills:create"], label: "New bill entry" } },
      { name: "Deliveries due", href: "/alerts", anyOf: [...QUOTE_VIEW, ...BILL_VIEW], badge: "alerts" },
      { name: "Make bill", href: "/bills/make", anyOf: BILL_VIEW },
      { name: "Take payment", href: "/finance/payments", anyOf: ["payments:record"] },
      // Owner and admin only, like the other accounts screens
      { name: "Payments received", href: "/finance/received", anyOf: [] },
      { name: "Money to collect", href: "/bills/pending", anyOf: [...BILL_VIEW, "payments:record"] },
      { name: "Finished bills", href: "/bills/finished", anyOf: BILL_VIEW },
      { name: "Cancelled bills", href: "/bills/cancelled", anyOf: BILL_VIEW },
    ],
  },
  {
    key: "purchases",
    name: "Purchases",
    links: [
      { name: "Vendors", href: "/vendors", anyOf: ["products:view", "products:edit", "inventory:availability"] },
      { name: "Purchase entry", href: "/purchases", anyOf: ["products:view", "products:edit", "inventory:availability"] },
      // Accounts screens: the sidebar is only shown to the owner and admins, who can always use these.
      { name: "Payments made", href: "/purchases/payments", anyOf: [], create: { href: "/purchases/payments?new=1", anyOf: [], label: "Record payment to vendor" } },
      { name: "Expenses", href: "/expenses", anyOf: [], create: { href: "/expenses?new=1", anyOf: [], label: "New expense" } },
    ],
  },
  { key: "banking", name: "Cash and bank", href: "/banking", anyOf: [] },
  {
    key: "gst",
    name: "GST",
    links: [
      { name: "GST search", href: "/gst-search", anyOf: ["customers:view", "customers:create", "quotations:create", "bills:create"] },
      { name: "E-way bills", href: "/eway-bills", anyOf: BILL_VIEW },
    ],
  },
  {
    key: "documents",
    name: "Documents",
    links: [
      { name: "Reprint", href: "/reprint", anyOf: ["bills:pdf", "bills:view", "quotations:pdf", "quotations:view"] },
      { name: "Attachments", href: "/bills/attachments", anyOf: BILL_VIEW },
      { name: "Import old records", href: "/records/import", anyOf: ["products:edit"], alsoAnyOf: ["bills:create"] },
    ],
  },
  {
    key: "reports",
    name: "Reports",
    links: [
      { name: "Bills report", href: "/reports", anyOf: ["bills:view"] },
      // Owner and admin only (the sidebar is theirs; the pages and APIs refuse staff)
      { name: "GST report", href: "/reports/gst", anyOf: [] },
      { name: "Profit and loss", href: "/reports/profit-loss", anyOf: [] },
      { name: "Balance sheet", href: "/reports/balance-sheet", anyOf: [] },
      { name: "TDS report", href: "/reports/tds", anyOf: [] },
      { name: "Business overview", href: "/overview", anyOf: ["dashboard:view"] },
    ],
  },
  {
    key: "settings",
    name: "Settings",
    links: [
      { name: "Users", href: "/admin/users", anyOf: [], superAdminOnly: true },
      { name: "Login activity", href: "/admin/sessions", anyOf: [], superAdminOnly: true },
      { name: "Companies", href: "/companies", anyOf: [], superAdminOnly: true },
      { name: "Financial years", href: "/settings/financial-years", anyOf: ["companies:manage", "bills:view"] },
      // Everyone sets their own
      { name: "Shortcuts", href: "/settings/shortcuts", anyOf: [] },
    ],
  },
];

const allowedBy = (hasPermission: PermissionCheck) => (perms?: string[]) =>
  !perms || perms.length === 0 || perms.some((p) => hasPermission(p));

/** The sidebar sections and links this account may open (a section with no such link is left out). */
export function visibleSidebarSections(hasPermission: PermissionCheck, isSuperAdmin: boolean): SideSectionData[] {
  const allowed = allowedBy(hasPermission);
  return SIDEBAR_SECTIONS.map((s) => {
    if (!s.links) return allowed(s.anyOf) ? s : null;
    const links = s.links
      .filter((l) => (l.superAdminOnly ? isSuperAdmin : allowed(l.anyOf) && allowed(l.alsoAnyOf)))
      .map((l) => (l.create && !allowed(l.create.anyOf) ? { ...l, create: undefined } : l));
    return links.length > 0 ? { ...s, links } : null;
  }).filter(Boolean) as SideSectionData[];
}

// ---------------------------------------------------------------------------
// Billing staff: top menu, in the order of the client's handwritten notes
// ---------------------------------------------------------------------------

export interface TopMenuLink {
  name: string;
  href: string;
  /** Shown when the account has ANY of these permissions (none listed = everyone). */
  anyOf: string[];
}

export interface TopMenuGroup {
  title: string;
  links: TopMenuLink[];
}

export interface TopItemData {
  key: string;
  name: string;
  href?: string;
  anyOf?: string[];
  /** Paths (prefixes) that light up this item as active. */
  activeOn: string[];
  groups?: TopMenuGroup[];
  badgeKey?: "alerts";
}

export const TOP_MENU: TopItemData[] = [
  {
    key: "home",
    name: "Home",
    activeOn: ["/dashboard", "/inventory", "/purchases", "/vendors", "/customers", "/gst-search", "/eway-bills", "/my-account", "/settings"],
    groups: [
      {
        title: "Home",
        links: [{ name: "Home", href: "/dashboard", anyOf: [] }],
      },
      {
        title: "Stock and purchase",
        links: [
          { name: "Stock count", href: "/inventory/stock-count", anyOf: ["products:edit", "products:write", "stock:adjust"] },
          { name: "Stock entry", href: "/inventory/stock-entry", anyOf: ["products:edit", "products:write", "stock:adjust"] },
          { name: "Products and stock", href: "/inventory/products", anyOf: ["products:view", "inventory:availability"] },
          { name: "Purchase entry", href: "/purchases", anyOf: ["products:view", "products:edit", "inventory:availability"] },
          { name: "Vendors", href: "/vendors", anyOf: ["products:view", "products:edit", "inventory:availability"] },
        ],
      },
      {
        title: "Customers and GST",
        links: [
          { name: "Customers", href: "/customers", anyOf: ["customers:view"] },
          { name: "Regular customer rates", href: "/customers/rates", anyOf: ["customers:view", "customers:edit"] },
          { name: "GST search", href: "/gst-search", anyOf: ["customers:view", "customers:create", "quotations:create", "bills:create"] },
          { name: "E-way bills", href: "/eway-bills", anyOf: ["bills:view", "bills:create", "bills:amend"] },
        ],
      },
      {
        title: "Settings",
        // Everyone sets their own
        links: [{ name: "Shortcuts", href: "/settings/shortcuts", anyOf: [] }],
      },
    ],
  },
  {
    key: "bill-entry",
    name: "Bill Entry",
    activeOn: ["/bills/create", "/bills/attachments", "/bills/cancelled"],
    groups: [
      {
        title: "Bill Entry",
        links: [
          { name: "New bill entry", href: "/bills/create", anyOf: ["bills:create"] },
          { name: "Bills", href: "/bills", anyOf: BILL_VIEW },
          { name: "Cancelled bills", href: "/bills/cancelled", anyOf: BILL_VIEW },
          { name: "Attachments", href: "/bills/attachments", anyOf: BILL_VIEW },
        ],
      },
    ],
  },
  { key: "make-bill", name: "Make bill", href: "/bills/make", anyOf: BILL_VIEW, activeOn: ["/bills/make"] },
  {
    key: "quotations",
    name: "Quotations",
    activeOn: ["/quotations"],
    groups: [
      {
        title: "Quotations",
        links: [
          { name: "Quotations", href: "/quotations", anyOf: QUOTE_VIEW },
          { name: "New quotation", href: "/quotations/create", anyOf: ["quotations:create"] },
        ],
      },
    ],
  },
  { key: "alerts", name: "Deliveries due", href: "/alerts", anyOf: [...QUOTE_VIEW, ...BILL_VIEW], activeOn: ["/alerts"], badgeKey: "alerts" },
  { key: "reprint", name: "Reprint", href: "/reprint", anyOf: ["bills:pdf", "bills:view", "quotations:pdf", "quotations:view"], activeOn: ["/reprint"] },
  { key: "finished", name: "Finished bills", href: "/bills/finished", anyOf: BILL_VIEW, activeOn: ["/bills/finished"] },
  { key: "pending", name: "Money to collect", href: "/bills/pending", anyOf: [...BILL_VIEW, "payments:record"], activeOn: ["/bills/pending"] },
  { key: "shortage", name: "Shortage list", href: "/shortages", anyOf: [...BILL_VIEW, "returns:process"], activeOn: ["/shortages"] },
  { key: "account", name: "Take payment", href: "/finance/payments", anyOf: ["payments:record"], activeOn: ["/finance"] },
  {
    key: "search",
    name: "Search",
    href: "/search",
    anyOf: ["bills:view", "quotations:view", "customers:view", "products:view", "bills:create", "quotations:create"],
    activeOn: ["/search"],
  },
];

/** The top menu items and links this account may open (an item with no such link is left out). */
export function visibleTopMenu(hasPermission: PermissionCheck): TopItemData[] {
  const allowed = allowedBy(hasPermission);
  return TOP_MENU.map((item) => {
    if (!item.groups) return allowed(item.anyOf) ? item : null;
    const groups = item.groups
      .map((g) => ({ ...g, links: g.links.filter((l) => allowed(l.anyOf)) }))
      .filter((g) => g.links.length > 0);
    return groups.length > 0 ? { ...item, groups } : null;
  }).filter(Boolean) as TopItemData[];
}

/**
 * The same staff links as sections for the side menu: the daily work first (Home, Bill Entry, Make bill ...),
 * then the groups under Home (Stock and purchase, Customers and GST, Settings).
 */
export function visibleStaffSections(hasPermission: PermissionCheck): SideSectionData[] {
  const daily: SideSectionData[] = [];
  const later: SideSectionData[] = [];
  for (const item of visibleTopMenu(hasPermission)) {
    if (!item.groups) {
      daily.push({ key: item.key, name: item.name, href: item.href, badge: item.badgeKey });
      continue;
    }
    for (const g of item.groups) {
      if (g.links.length === 1 && g.title === item.name) daily.push({ key: item.key, name: item.name, href: g.links[0].href });
      else if (item.groups.length === 1) daily.push({ key: item.key, name: item.name, links: g.links });
      else later.push({ key: `${item.key}-${g.title}`, name: g.title, links: g.links });
    }
  }
  return [...daily, ...later];
}

// ---------------------------------------------------------------------------
// Pages a keyboard shortcut may open: the ones in this person's own menu
// ---------------------------------------------------------------------------

export interface ShortcutTarget {
  href: string;
  name: string;
  /** Menu heading it sits under, for grouping the choices. */
  group: string;
}

export interface MenuAccount {
  /** Owner / accountant: they see the sidebar; everyone else sees the top menu. */
  isAdmin: boolean;
  isSuperAdmin: boolean;
  hasPermission: PermissionCheck;
}

export function shortcutTargets({ isAdmin, isSuperAdmin, hasPermission }: MenuAccount): ShortcutTarget[] {
  const out: ShortcutTarget[] = [];
  const seen = new Set<string>();
  const add = (href: string, name: string, group: string) => {
    if (seen.has(href)) return;
    seen.add(href);
    out.push({ href, name, group });
  };
  if (isAdmin) {
    for (const s of visibleSidebarSections(hasPermission, isSuperAdmin)) {
      if (s.href) add(s.href, s.name, s.name);
      for (const l of s.links || []) {
        add(l.href, l.name, s.name);
        if (l.create) add(l.create.href, l.create.label, s.name);
      }
    }
  } else {
    for (const item of visibleTopMenu(hasPermission)) {
      if (item.href) add(item.href, item.name, item.name);
      for (const g of item.groups || []) {
        for (const l of g.links) add(l.href, l.name, (item.groups || []).length > 1 ? g.title : item.name);
      }
    }
  }
  return out;
}
