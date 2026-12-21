// Expense categories in plain words, for a rental (tent, chairs, utensils) business.
// The key is stored on each expense; the label is what people see.

import type { PaidThrough } from "@/lib/types/modules";

export const EXPENSE_CATEGORIES = [
  { key: "SALARY", label: "Staff salary" },
  { key: "LABOUR", label: "Labour and loading wages" },
  { key: "FUEL", label: "Diesel and petrol" },
  { key: "VEHICLE", label: "Vehicle repair and service" },
  { key: "TRANSPORT", label: "Transport hire" },
  { key: "RENT", label: "Shop and godown rent" },
  { key: "ELECTRICITY", label: "Electricity" },
  { key: "REPAIRS", label: "Repair of rental items" },
  { key: "CLEANING", label: "Washing and cleaning" },
  { key: "FOOD", label: "Tea and food" },
  { key: "PHONE", label: "Phone and internet" },
  { key: "OFFICE", label: "Office and stationery" },
  { key: "BANK", label: "Bank charges" },
  { key: "TAX", label: "Taxes and fees" },
  // GST paid to the government (from the GST report's "GST to pay"). Not spending: the reports take it off the GST owed.
  { key: "GST_PAID", label: "GST paid to government" },
  { key: "OTHER", label: "Other" },
] as const;

/** The expense category for GST paid to the government. Reports never count it as spending. */
export const GST_PAID_CATEGORY = "GST_PAID";

export type ExpenseCategoryKey = (typeof EXPENSE_CATEGORIES)[number]["key"];

const CATEGORY_LABELS: Record<string, string> = Object.fromEntries(EXPENSE_CATEGORIES.map((c) => [c.key, c.label]));

export const expenseCategoryLabel = (key?: string | null) => (key && CATEGORY_LABELS[key]) || "Other";
export const isExpenseCategory = (key: unknown): key is ExpenseCategoryKey => typeof key === "string" && key in CATEGORY_LABELS;

export const PAID_THROUGH: Array<{ key: PaidThrough; label: string }> = [
  { key: "CASH", label: "Cash" },
  { key: "UPI", label: "UPI" },
  { key: "BANK_TRANSFER", label: "Bank transfer" },
  { key: "CHEQUE", label: "Cheque" },
  { key: "CARD", label: "Card" },
];

const PAID_THROUGH_LABELS: Record<string, string> = Object.fromEntries(PAID_THROUGH.map((p) => [p.key, p.label]));
export const paidThroughLabel = (key?: string | null) => (key && PAID_THROUGH_LABELS[key]) || "Cash";
export const isPaidThrough = (key: unknown): key is PaidThrough => typeof key === "string" && key in PAID_THROUGH_LABELS;
