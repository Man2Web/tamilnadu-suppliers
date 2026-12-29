// ============================================================================
// TAMILNADU SUPPLIERS - PERMISSION DEFINITIONS & MODULE GROUPINGS
// Configurable granular permissions per account
// ============================================================================

export type ModulePermissionId =
  // Dashboard
  | "dashboard:view"
  // Products and Inventory
  | "products:view"
  | "products:create"
  | "products:edit"
  | "categories:manage"
  | "inventory:availability"
  // Customers
  | "customers:view"
  | "customers:create"
  | "customers:edit"
  // Quotations
  | "quotations:view"
  | "quotations:create"
  | "quotations:edit"
  | "quotations:pdf"
  // Rental Billing
  | "bills:view"
  | "bills:create"
  | "bills:amend"
  | "payments:record"
  | "returns:process"
  | "damages:record"
  | "bills:close"
  | "bills:pdf"
  // Company and User Administration
  | "companies:manage"
  | "users:manage"
  | "permissions:assign"
  // Legacy aliases
  | "products:read"
  | "products:write"
  | "products:override_price"
  | "customers:manage"
  | "quotations:finalize"
  | "quotations:convert"
  | "quotations:share"
  | "bills:finalize"
  | "dispatch:manage"
  | "returns:record"
  | "stock:adjust"
  | "reports:view";

export interface PermissionDefinition {
  id: ModulePermissionId;
  label: string;
  name?: string;
  description: string;
}

export interface PermissionModule {
  id: string;
  name: string;
  module?: string;
  description: string;
  permissions: PermissionDefinition[];
}

export const PERMISSION_MODULES: PermissionModule[] = [
  {
    id: "dashboard",
    name: "Dashboard",
    description: "Main dashboard overview, rental KPI metrics, and operational registers",
    permissions: [
      {
        id: "dashboard:view",
        label: "View Dashboard",
        description: "Access main overview KPIs, revenue analytics, and quick status metrics",
      },
    ],
  },
  {
    id: "products",
    name: "Products and Inventory",
    description: "Central catalog, rental rates, stock adjustments, and categories",
    permissions: [
      {
        id: "products:view",
        label: "View Products",
        description: "Browse shared product catalog, specifications, and default rental rates",
      },
      {
        id: "products:create",
        label: "Add Products",
        description: "Create new catalog items with specifications, owned counts, and rates",
      },
      {
        id: "products:edit",
        label: "Edit Products",
        description: "Modify existing product details, rental prices, and replacement costs",
      },
      {
        id: "inventory:availability",
        label: "View Stock Availability",
        description: "Check live stock availability: owned, rented, damaged, and available",
      },
    ],
  },
  {
    id: "customers",
    name: "Customers",
    description: "Customer directory and client contact records",
    permissions: [
      {
        id: "customers:view",
        label: "View Customers",
        description: "View customer directory, contact numbers, and billing addresses",
      },
      {
        id: "customers:create",
        label: "Add Customers",
        description: "Register new customers and organizations",
      },
      {
        id: "customers:edit",
        label: "Edit Customers",
        description: "Update client details, GSTIN, phone numbers, and addresses",
      },
    ],
  },
  {
    id: "quotations",
    name: "Quotations",
    description: "Quotation generation, revisions, PDF downloads, and conversions",
    permissions: [
      {
        id: "quotations:view",
        label: "View Quotations",
        description: "View existing quotations and revision history",
      },
      {
        id: "quotations:create",
        label: "Create Quotations",
        description: "Draft and issue new rental quotations for clients",
      },
      {
        id: "quotations:edit",
        label: "Edit Quotations",
        description: "Revise quotation rates, items, durations, and terms",
      },
      {
        id: "quotations:pdf",
        label: "Generate Quotation PDFs",
        description: "Download or view quotation PDF documents with company branding",
      },
    ],
  },
  {
    id: "billing",
    name: "Rental Billing",
    description: "Invoicing, dispatch, returns, damage settlements, payments, and closure",
    permissions: [
      {
        id: "bills:view",
        label: "View Rental Bills",
        description: "Access rental bills register, outstanding balances, and bill statuses",
      },
      {
        id: "bills:create",
        label: "Create Rental Bills",
        description: "Issue new rental bills directly or convert from accepted quotations",
      },
      {
        id: "bills:amend",
        label: "Amend Open Rental Bills",
        description: "Extend expected return dates, adjust durations, and append extra days",
      },
      {
        id: "payments:record",
        label: "Record Payments",
        description: "Record cash, UPI, or bank transfer payments and update balance due",
      },
      {
        id: "returns:process",
        label: "Process Returns",
        description: "Record returning rental goods and inspect product conditions",
      },
      {
        id: "damages:record",
        label: "Record Damaged or Missing Items",
        description: "Document damaged or missing quantities and resolve charge decisions",
      },
      {
        id: "bills:close",
        label: "Close Rental Bills",
        description: "Finalize bill settlement and close bills after full return and payment",
      },
      {
        id: "bills:pdf",
        label: "Generate Bill PDFs",
        description: "Download or print official rental invoice/bill PDFs",
      },
    ],
  },
  {
    // Companies and user accounts are changed by the Super Admin only, so they have no tick here.
    id: "administration",
    name: "Settings",
    description: "Financial years used in bill numbers",
    permissions: [
      {
        id: "companies:manage",
        label: "Add or delete financial years",
        description: "Add or delete a financial year (bill numbers restart every 1 April)",
      },
    ],
  },
];

/** Plain names for permissions that have no tick any more (older accounts may still have them saved). */
const OLD_PERMISSION_LABELS: Record<string, string> = {
  "categories:manage": "Edit Products",
  "users:manage": "Accounts (Super Admin only)",
  "permissions:assign": "Accounts (Super Admin only)",
  "products:read": "View Products",
  "products:write": "Add Products",
  "products:override_price": "Change item rates on bills",
  "customers:manage": "Edit Customers",
  "quotations:finalize": "Make bills from quotations",
  "quotations:convert": "Make bills from quotations",
  "quotations:share": "Share quotations",
  "bills:finalize": "Close Rental Bills",
  "dispatch:manage": "Send goods (delivery challan)",
  "returns:record": "Process Returns",
  "stock:adjust": "Change stock",
  "reports:view": "View reports",
};

/** The plain name of a permission (never the raw code) for screens like My Account and the users list. */
export function permissionLabel(id: string): string {
  for (const m of PERMISSION_MODULES) {
    const found = m.permissions.find((p) => p.id === id);
    if (found) return found.label;
  }
  return OLD_PERMISSION_LABELS[id] || id.replace(/[:_]/g, " ");
}

/** Plain names of a list of permissions, without repeats. */
export function permissionLabels(ids: readonly string[] | null | undefined): string[] {
  return Array.from(new Set((ids || []).map(permissionLabel)));
}

// All distinct permissions flattened
export const ALL_PERMISSIONS: ModulePermissionId[] = PERMISSION_MODULES.flatMap((m) =>
  m.permissions.map((p) => p.id)
);

// Standard Presets
export const ADMIN_PRESET_PERMISSIONS: ModulePermissionId[] = [
  "dashboard:view",
  "products:view",
  "products:create",
  "products:edit",
  "inventory:availability",
  "customers:view",
  "customers:create",
  "customers:edit",
  "quotations:view",
  "quotations:create",
  "quotations:edit",
  "quotations:pdf",
  "bills:view",
  "bills:create",
  "bills:amend",
  "payments:record",
  "returns:process",
  "damages:record",
  "bills:close",
  "bills:pdf",
];

export const BILLING_PRESET_PERMISSIONS: ModulePermissionId[] = [
  "dashboard:view",
  "customers:view",
  "customers:create",
  // so counter staff can fix a typo in a customer's phone or address
  "customers:edit",
  "quotations:view",
  "quotations:create",
  "quotations:pdf",
  "bills:view",
  "bills:create",
  "bills:amend",
  "payments:record",
  "returns:process",
  "damages:record",
  "bills:close",
  "bills:pdf",
];

export const SUPER_ADMIN_PERMISSIONS: ModulePermissionId[] = [...ALL_PERMISSIONS];

/**
 * Normalizes and checks if a user has a specific permission.
 * Super Admin accounts always have full access.
 */
export function checkUserPermission(
  user: { role: string; permissions?: (string | ModulePermissionId)[]; status?: string } | null | undefined,
  requiredPermission: ModulePermissionId | string
): boolean {
  if (!user) return false;
  if (user.status === "INACTIVE") return false;
  if (user.role === "SUPER_ADMIN") return true;

  const userPerms = user.permissions || [];
  if (userPerms.includes(requiredPermission as any)) return true;

  // Handle aliases
  if (requiredPermission === "products:view" && userPerms.includes("products:read")) return true;
  if (requiredPermission === "products:create" && userPerms.includes("products:write")) return true;
  if (requiredPermission === "bills:close" && userPerms.includes("bills:finalize")) return true;
  if (requiredPermission === "returns:process" && userPerms.includes("returns:record")) return true;
  if (requiredPermission === "quotations:create" && userPerms.includes("quotations:create")) return true;

  return false;
}
