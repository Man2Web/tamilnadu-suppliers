// ============================================================================
// TAMILNADU SUPPLIERS - TYPES FOR THE NEW MENU MODULES
// Financial years, customer rates, vendors, purchases, stock entries,
// e-way bills and attachments (migration 20261208_menu_modules.sql)
// ============================================================================

export interface FinancialYear {
  id: string;
  label: string; // e.g. 2026-27
  startDate: string; // YYYY-MM-DD
  endDate: string; // YYYY-MM-DD
  isActive: boolean;
  billCount?: number;
  createdAt: string;
  updatedAt: string;
}

export interface CustomerRate {
  id: string;
  customerId: string;
  customerName: string;
  productId: string;
  productName: string;
  rate: number;
  notes?: string | null;
  createdBy?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface Vendor {
  id: string;
  name: string;
  contactPerson?: string | null;
  mobile?: string | null;
  email?: string | null;
  gstin?: string | null;
  address?: string | null;
  supplies?: string | null;
  notes?: string | null;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface PurchaseItem {
  productId?: string | null; // set when the item is a catalog product (can be added to stock)
  itemName: string;
  quantity: number;
  rate: number;
  gstRate: number; // percent
  amount: number; // quantity * rate (before GST)
}

export interface Purchase {
  id: string;
  purchaseNumber: string;
  vendorId?: string | null;
  vendorName: string;
  vendorGstin?: string | null;
  vendorInvoiceNumber?: string | null;
  /** The company this purchase is for (empty = the main company). */
  companyId?: string | null;
  purchaseDate: string;
  items: PurchaseItem[];
  subtotal: number;
  gstAmount: number;
  otherCharges: number;
  totalAmount: number;
  addedToStock: boolean;
  notes?: string | null;
  createdBy?: string | null;
  photoCount?: number;
  /** Filled by the purchases list: paid so far, still to pay, and status. */
  amountPaid?: number;
  balanceDue?: number;
  paymentStatus?: "PAID" | "PART_PAID" | "NOT_PAID";
  createdAt: string;
  updatedAt: string;
}

export type StockEntryType =
  | "STOCK_IN"
  | "STOCK_OUT"
  | "PURCHASE"
  | "REPAIRED" // damaged -> ready to rent
  | "FOUND" // missing -> ready to rent
  | "SCRAP_DAMAGED" // damaged pieces thrown away: owned goes down
  | "WRITE_OFF_MISSING" // missing pieces given up: owned goes down
  | "MARK_DAMAGED"; // good pieces in the godown found damaged: ready to rent -> damaged

/** Types staff can pick on the Stock Entry screen (PURCHASE is made by Purchases). */
export const MANUAL_STOCK_ENTRY_TYPES = ["STOCK_IN", "STOCK_OUT", "MARK_DAMAGED", "REPAIRED", "FOUND", "SCRAP_DAMAGED", "WRITE_OFF_MISSING"] as const;
export type ManualStockEntryType = (typeof MANUAL_STOCK_ENTRY_TYPES)[number];

/** How one piece of each entry type changes the product counts (owned, ready to rent, damaged, missing). */
export const STOCK_ENTRY_EFFECT: Record<StockEntryType, { owned: number; available: number; damaged: number; missing: number }> = {
  STOCK_IN: { owned: 1, available: 1, damaged: 0, missing: 0 },
  PURCHASE: { owned: 1, available: 1, damaged: 0, missing: 0 },
  STOCK_OUT: { owned: -1, available: -1, damaged: 0, missing: 0 },
  REPAIRED: { owned: 0, available: 1, damaged: -1, missing: 0 },
  FOUND: { owned: 0, available: 1, damaged: 0, missing: -1 },
  SCRAP_DAMAGED: { owned: -1, available: 0, damaged: -1, missing: 0 },
  MARK_DAMAGED: { owned: 0, available: -1, damaged: 1, missing: 0 },
  WRITE_OFF_MISSING: { owned: -1, available: 0, damaged: 0, missing: -1 },
};

/** Plain names shown to staff in the stock history. */
export const STOCK_ENTRY_LABEL: Record<StockEntryType, string> = {
  STOCK_IN: "Stock in",
  STOCK_OUT: "Stock out",
  PURCHASE: "Purchase",
  REPAIRED: "Repaired",
  FOUND: "Missing piece came back",
  SCRAP_DAMAGED: "Scrapped (damaged)",
  MARK_DAMAGED: "Damaged in godown",
  WRITE_OFF_MISSING: "Written off (missing)",
};

export interface StockEntry {
  id: string;
  productId: string;
  productName: string;
  entryType: StockEntryType;
  quantity: number;
  stockBefore: number;
  stockAfter: number;
  referenceType?: string | null;
  referenceId?: string | null;
  referenceLabel?: string | null;
  notes?: string | null;
  createdBy?: string | null;
  createdAt: string;
}

export interface EwayBill {
  id: string;
  ewayBillNumber: string;
  ewayDate: string;
  validUntil?: string | null;
  billId?: string | null;
  billNumber?: string | null;
  customerName?: string | null;
  documentValue: number;
  fromPlace?: string | null;
  toPlace?: string | null;
  distanceKm?: number | null;
  vehicleNumber?: string | null;
  transporterName?: string | null;
  transporterId?: string | null;
  transportMode: "ROAD" | "RAIL" | "AIR" | "SHIP";
  notes?: string | null;
  createdBy?: string | null;
  createdAt: string;
  updatedAt: string;
}

export type AttachmentEntityType = "BILL" | "PURCHASE" | "EWAY_BILL";

/** Attachment metadata; the file itself is only sent by the download endpoint. */
export interface Attachment {
  id: string;
  entityType: AttachmentEntityType;
  entityId: string;
  entityLabel?: string | null;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  caption?: string | null;
  uploadedBy?: string | null;
  createdAt: string;
}

/** Largest file the app accepts for one attachment (matches the database check). */
export const MAX_ATTACHMENT_BYTES = 5 * 1024 * 1024;

export const ALLOWED_ATTACHMENT_TYPES = [
  "image/jpeg",
  "image/png",
  "image/webp",
  "image/heic",
  "image/heif",
  "application/pdf",
];

// ---------------------------------------------------------------------------
// Expenses and payments made to vendors (20261218)
// ---------------------------------------------------------------------------
export type PaidThrough = "CASH" | "UPI" | "BANK_TRANSFER" | "CHEQUE" | "CARD";

export interface Expense {
  moneyAccountId?: string | null;
  id: string;
  expenseNumber: string;
  expenseDate: string;
  category: string;
  amount: number;
  gstAmount: number;
  paidThrough: PaidThrough;
  vendorId?: string | null;
  paidTo?: string | null;
  vendorGstin?: string | null;
  reference?: string | null;
  notes?: string | null;
  /** The company this expense is for (empty = the main company). */
  companyId?: string | null;
  createdBy?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface VendorPayment {
  moneyAccountId?: string | null;
  id: string;
  paymentNumber: string;
  vendorId?: string | null;
  vendorName: string;
  purchaseId?: string | null;
  paymentDate: string;
  amount: number;
  paidThrough: PaidThrough;
  reference?: string | null;
  notes?: string | null;
  createdBy?: string | null;
  createdAt: string;
  updatedAt: string;
}

export type PurchasePaymentStatus = "PAID" | "PART_PAID" | "NOT_PAID";

// ---------------------------------------------------------------------------
// Cash and bank books (20261218_cash_and_bank)
// ---------------------------------------------------------------------------
/** Payment methods an account can take: customer payments use CASH/UPI/BANK_TRANSFER/CHEQUE/ONLINE; expenses also CARD. */
export type MoneyMethod = "CASH" | "UPI" | "BANK_TRANSFER" | "ONLINE" | "CHEQUE" | "CARD";

export interface MoneyAccount {
  id: string;
  name: string;
  kind: "CASH" | "BANK";
  bankName?: string | null;
  accountLast4?: string | null;
  usedFor: MoneyMethod[];
  openingBalance: number;
  openingDate: string;
  isActive: boolean;
  notes?: string | null;
  createdAt: string;
  updatedAt: string;
}

export type MoneyEntryType = "TRANSFER" | "OWNER_IN" | "OWNER_OUT" | "OTHER_IN" | "OTHER_OUT";

export interface MoneyEntry {
  id: string;
  entryNumber: string;
  entryType: MoneyEntryType;
  entryDate: string;
  amount: number;
  fromAccountId?: string | null;
  toAccountId?: string | null;
  notes?: string | null;
  createdBy?: string | null;
  createdAt: string;
  updatedAt: string;
}
