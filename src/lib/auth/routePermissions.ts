// ============================================================================
// TAMILNADU SUPPLIERS - API ROUTE PERMISSION MATRIX
// Any-of permission sets used by server-side route guards. Each set lists every
// existing permission whose workflow legitimately needs the endpoint, so current
// ADMIN / BILLING / custom-permission accounts keep the access their screens use.
// ============================================================================

export const ROUTE_PERMISSIONS = {
  catalogRead: ["products:view", "products:read", "inventory:availability", "quotations:create", "quotations:edit", "bills:create", "bills:amend"],
  customerRead: ["customers:view", "customers:create", "customers:edit", "customers:manage", "quotations:create", "quotations:edit", "quotations:view", "bills:create", "bills:view"],
  customerCreate: ["customers:create", "customers:manage", "quotations:create", "bills:create"],
  customerEdit: ["customers:edit", "customers:manage"],
  quotationRead: ["quotations:view", "quotations:create", "quotations:edit", "bills:create"],
  quotationEdit: ["quotations:edit", "quotations:create"],
  quotationConvert: ["quotations:convert", "quotations:finalize", "bills:create"],
  quotationPdf: ["quotations:pdf", "quotations:view"],
  billRead: ["bills:view", "bills:create", "bills:amend", "payments:record", "returns:process", "returns:record", "damages:record", "bills:close"],
  billCreate: ["bills:create"],
  billWorkspaceSave: ["bills:amend", "bills:create", "payments:record", "returns:process", "returns:record", "damages:record", "bills:close", "bills:finalize"],
  billPdf: ["bills:pdf", "bills:view"],
  dispatch: ["dispatch:manage", "bills:create", "bills:amend"],
  returnsProcess: ["returns:process", "returns:record", "damages:record"],
  operationsRead: ["bills:view", "dispatch:manage", "returns:process", "returns:record", "damages:record"],
  share: ["quotations:share", "quotations:view", "bills:view"],
  // Import old records is for the owner / admins: it adds bills, customers and items and changes stock.
  // The route also needs bills:create (recordsImportAlso).
  recordsImport: ["products:edit"],
  recordsImportAlso: ["bills:create"],
  // Add / rename product categories
  categoryManage: ["products:edit"],
  // New menu modules (20261208). They reuse existing permissions so current accounts keep working.
  financialYearRead: ["bills:view", "bills:create", "companies:manage"],
  financialYearManage: ["companies:manage"],
  customerRateRead: ["customers:view", "customers:edit", "customers:manage", "quotations:create", "quotations:edit", "bills:create", "bills:amend"],
  customerRateManage: ["customers:edit", "customers:manage"],
  purchaseRead: ["products:view", "products:read", "products:edit", "inventory:availability"],
  purchaseManage: ["products:edit", "products:create", "products:write", "stock:adjust"],
  stockEntry: ["products:edit", "products:write", "stock:adjust"],
  ewayRead: ["bills:view", "bills:create", "bills:amend", "dispatch:manage"],
  ewayManage: ["bills:amend", "bills:create", "dispatch:manage"],
  attachmentBillManage: ["bills:amend", "bills:create", "dispatch:manage"],
  gstSearch: ["customers:view", "customers:create", "customers:edit", "customers:manage", "quotations:create", "bills:create", "products:edit"],
  globalSearch: ["bills:view", "quotations:view", "customers:view", "products:view", "bills:create", "quotations:create"],
} as const;
