// ============================================================================
// TAMILNADU SUPPLIERS - THE MENU (one list for everybody)
// Ten words, in the order of a rental job: quotation, bill, goods out and back, stock, customer, money, reports.
// The side menu, the phone's tab bar and "More" (AppMenu.tsx) show the ten; the pages inside one of them are
// the tabs at the top of the screen. Everyone sees the same menu, without the pages their account cannot open.
// Settings -> Shortcuts offers these pages, and the shortcuts API checks a saved shortcut opens one of them.
// Plain data, no React, so the server can read it too. Icons are added by the menu component.
// ============================================================================

export type PermissionCheck = (permission: string) => boolean;

export const BILL_VIEW = ["bills:view", "bills:create", "bills:amend"];
export const QUOTE_VIEW = ["quotations:view", "quotations:create", "quotations:edit"];
const STOCK_VIEW = ["products:view", "inventory:availability"];
const STOCK_EDIT = ["products:edit", "products:write", "stock:adjust"];

export interface MenuLink {
  name: string;
  href: string;
  /** Shown when the account has ANY of these permissions (none listed = everyone). */
  anyOf: string[];
  /** A second list: one of these is needed as well (the page asks for both). */
  alsoAnyOf?: string[];
  /** Accounts pages: owner and admins only, whatever a staff account may do. */
  adminOnly?: boolean;
  /** Super Admin only (these pages and their APIs refuse every other role). */
  superAdminOnly?: boolean;
  /** Not a tab of its own (it opens from a button), but a keyboard shortcut may open it. */
  hidden?: boolean;
}

export interface MenuSection {
  key: string;
  name: string;
  links: MenuLink[];
  /** Red number beside the word: goods due today or late. */
  badge?: "alerts";
  /** The pages are listed on the first page itself, so there are no tabs. */
  noTabs?: boolean;
}

export const MENU: MenuSection[] = [
  { key: "home", name: "Home", links: [{ name: "Home", href: "/dashboard", anyOf: [] }] },
  {
    key: "quotations",
    name: "Quotations",
    links: [
      { name: "Quotations", href: "/quotations", anyOf: QUOTE_VIEW },
      { name: "New quotation", href: "/quotations/create", anyOf: ["quotations:create"], hidden: true },
    ],
  },
  {
    key: "bills",
    name: "Bills",
    links: [
      { name: "Bills", href: "/bills", anyOf: BILL_VIEW },
      { name: "New bill", href: "/bills/create", anyOf: ["bills:create"], hidden: true },
      { name: "E-way bills", href: "/eway-bills", anyOf: BILL_VIEW },
      { name: "Photos and files", href: "/bills/attachments", anyOf: BILL_VIEW },
    ],
  },
  {
    key: "goods",
    name: "Goods out and back",
    badge: "alerts",
    links: [
      { name: "Goods out and back", href: "/alerts", anyOf: [...QUOTE_VIEW, ...BILL_VIEW] },
      { name: "Delivery challans", href: "/operations/gate-passes", anyOf: ["bills:view", "returns:process"] },
      { name: "Short and damaged", href: "/shortages", anyOf: [...BILL_VIEW, "returns:process"] },
    ],
  },
  {
    key: "stock",
    name: "Stock",
    links: [
      { name: "Items", href: "/inventory/products", anyOf: STOCK_VIEW },
      { name: "Stock entry", href: "/inventory/stock-entry", anyOf: STOCK_EDIT },
      { name: "Stock count", href: "/inventory/stock-count", anyOf: STOCK_EDIT },
      { name: "Purchases", href: "/purchases", anyOf: [...STOCK_VIEW, "products:edit"] },
      { name: "Vendors", href: "/vendors", anyOf: [...STOCK_VIEW, "products:edit"] },
    ],
  },
  {
    key: "customers",
    name: "Customers",
    links: [
      { name: "Customers", href: "/customers", anyOf: ["customers:view"] },
      { name: "Special rates", href: "/customers/rates", anyOf: ["customers:view", "customers:edit"] },
      { name: "Check GST no.", href: "/gst-search", anyOf: ["customers:view", "customers:create", "quotations:create", "bills:create"] },
    ],
  },
  {
    key: "payments",
    name: "Payments",
    links: [
      { name: "Take payment", href: "/finance/payments", anyOf: ["payments:record"] },
      { name: "Money to collect", href: "/bills/pending", anyOf: [...BILL_VIEW, "payments:record"] },
      { name: "Payments received", href: "/finance/received", anyOf: [], adminOnly: true },
    ],
  },
  {
    key: "expenses",
    name: "Expenses and bank",
    links: [
      { name: "Expenses", href: "/expenses", anyOf: [], adminOnly: true },
      { name: "New expense", href: "/expenses?new=1", anyOf: [], adminOnly: true, hidden: true },
      { name: "Paid to vendors", href: "/purchases/payments", anyOf: [], adminOnly: true },
      { name: "Pay a vendor", href: "/purchases/payments?new=1", anyOf: [], adminOnly: true, hidden: true },
      { name: "Cash and bank", href: "/banking", anyOf: [], adminOnly: true },
    ],
  },
  {
    key: "reports",
    name: "Reports",
    noTabs: true,
    links: [
      { name: "All reports", href: "/reports", anyOf: ["bills:view", "dashboard:view", ...STOCK_VIEW] },
      { name: "Bills report", href: "/reports/bills", anyOf: ["bills:view"] },
      { name: "Stock report", href: "/reports/stock", anyOf: STOCK_VIEW },
      { name: "GST report", href: "/reports/gst", anyOf: [], adminOnly: true },
      { name: "TDS report", href: "/reports/tds", anyOf: [], adminOnly: true },
      { name: "Profit and loss", href: "/reports/profit-loss", anyOf: [], adminOnly: true },
      { name: "Balance sheet", href: "/reports/balance-sheet", anyOf: [], adminOnly: true },
      { name: "Business overview", href: "/overview", anyOf: ["dashboard:view"] },
    ],
  },
  {
    key: "settings",
    name: "Settings",
    links: [
      { name: "Companies", href: "/companies", anyOf: [], superAdminOnly: true },
      { name: "Users", href: "/admin/users", anyOf: [], superAdminOnly: true },
      { name: "Login activity", href: "/admin/sessions", anyOf: [], superAdminOnly: true },
      { name: "Financial years", href: "/settings/financial-years", anyOf: ["companies:manage", "bills:view"], adminOnly: true },
      { name: "Import old records", href: "/records/import", anyOf: ["products:edit"], alsoAnyOf: ["bills:create"], adminOnly: true },
      // Everyone sets their own
      { name: "Shortcuts", href: "/settings/shortcuts", anyOf: [] },
    ],
  },
];

/** The search box at the top: shown when there is something this account may look for. */
export const SEARCH_LINK: MenuLink = {
  name: "Search",
  href: "/search",
  anyOf: ["bills:view", "quotations:view", "customers:view", "products:view", "bills:create", "quotations:create"],
};

export interface MenuAccount {
  /** Owner or admin: they also get the accounts pages. */
  isAdmin: boolean;
  isSuperAdmin: boolean;
  hasPermission: PermissionCheck;
}

const mayOpen = (l: MenuLink, { isAdmin, isSuperAdmin, hasPermission }: MenuAccount) => {
  const any = (perms?: string[]) => !perms || perms.length === 0 || perms.some((p) => hasPermission(p));
  if (l.superAdminOnly) return isSuperAdmin;
  return (!l.adminOnly || isAdmin) && any(l.anyOf) && any(l.alsoAnyOf);
};

export const canSearch = (account: MenuAccount) => mayOpen(SEARCH_LINK, account);

/** The menu words and pages this account may open (a word with no such page is left out). */
export function visibleMenu(account: MenuAccount): MenuSection[] {
  return MENU.map((s) => ({ ...s, links: s.links.filter((l) => mayOpen(l, account)) })).filter((s) => s.links.some((l) => !l.hidden));
}

/** The pages of a menu word that are tabs. */
export const tabsOf = (s: MenuSection) => s.links.filter((l) => !l.hidden);

// ---------------------------------------------------------------------------
// Pages a keyboard shortcut may open: the ones in this person's own menu
// ---------------------------------------------------------------------------

export interface ShortcutTarget {
  href: string;
  name: string;
  /** Menu word it sits under, for grouping the choices. */
  group: string;
}

export function shortcutTargets(account: MenuAccount): ShortcutTarget[] {
  const out = visibleMenu(account).flatMap((s) => s.links.map((l) => ({ href: l.href, name: l.name, group: s.name })));
  return canSearch(account) ? [...out, { href: SEARCH_LINK.href, name: SEARCH_LINK.name, group: SEARCH_LINK.name }] : out;
}
