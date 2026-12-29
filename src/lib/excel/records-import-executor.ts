// ============================================================================
// WRITES VALIDATED IMPORT ROWS (customers, products, bills + payments)
// Separate from the route so it can be exercised against a real database in scripts/tests.
// ============================================================================

import type { ParsedBill, RecordsPreview } from "./records-importer";
import { ROUTE_PERMISSIONS } from "../auth/routePermissions";
import { addOpeningStock, setStockTo } from "../inventory/productStock";
import { IMPORTED_BILL_NOTE } from "./importedBill";

type Store = typeof import("../db/store").default;

export interface ImportResult {
  customersCreated: number;
  productsCreated: number;
  productsUpdated: number;
  billsCreated: number;
  paymentsCreated: number;
  skipped: number;
  failures: Array<{ kind: string; ref: string; error: string }>;
  /** Plain-words notes for the person, e.g. product rows left out because the account may not change products. */
  notes: string[];
}

/**
 * Product rows change rates and stock: a new product needs products:create, a change to an existing one needs
 * products:edit, and any stock change needs the Stock entry permission (the same checks as the product and
 * stock entry APIs). Scripts and tests run without a signed-in account and may do all.
 */
function productRights(actor: unknown): { create: boolean; edit: boolean; stock: boolean } {
  const hasPermission = (actor as { hasPermission?: unknown } | null | undefined)?.hasPermission;
  if (typeof hasPermission !== "function") return { create: true, edit: true, stock: true };
  const has = (p: string) => Boolean((hasPermission as (p: string) => boolean)(p));
  return {
    create: has("products:create"),
    edit: has("products:edit"),
    stock: ROUTE_PERMISSIONS.stockEntry.some(has),
  };
}

function actorName(actor: unknown): string {
  const a = actor as { name?: unknown; username?: unknown } | null | undefined;
  return String(a?.name || a?.username || "Excel import");
}

export async function executeImport(store: Store, preview: RecordsPreview, actor: unknown, companyId?: string): Promise<ImportResult> {
  const result: ImportResult = {
    customersCreated: 0,
    productsCreated: 0,
    productsUpdated: 0,
    billsCreated: 0,
    paymentsCreated: 0,
    skipped: 0,
    failures: [],
    notes: [],
  };
  const fail = (kind: string, ref: string, e: unknown) =>
    result.failures.push({ kind, ref, error: e instanceof Error ? e.message.slice(0, 300) : "Unknown error" });

  // 1. Customers
  for (const c of preview.customers) {
    if (c.action !== "create" || c.errors.length > 0) {
      result.skipped++;
      continue;
    }
    try {
      await store.createCustomer({
        companyId,
        name: c.name,
        contactPerson: c.contactPerson,
        mobile: c.mobile,
        email: c.email,
        billingAddress: c.billingAddress,
        gstin: c.gstin,
        state: c.state,
        postalCode: c.postalCode,
        notes: c.notes,
      });
      result.customersCreated++;
    } catch (e) {
      fail("customer", `row ${c.row} (${c.name})`, e);
    }
  }

  // 2. Products (create, or update only the filled columns). Stock is never typed over: the "Total stock"
  //    column is saved as Stock in / Stock out entries with the note "Excel import", so it shows in the
  //    stock history like any other stock change.
  const rights = productRights(actor);
  const by = actorName(actor);
  let notAllowedNew = 0;
  let notAllowedChange = 0;
  let notAllowedStock = 0;
  for (const p of preview.products) {
    if (p.action === "skip" || p.errors.length > 0) {
      result.skipped++;
      continue;
    }
    const changesStock = p.action === "create" ? (p.totalStock ?? 0) > 0 : p.totalStock !== null;
    if ((p.action === "create" ? !rights.create : !rights.edit) || (changesStock && !rights.stock)) {
      if (p.action === "create" ? !rights.create : !rights.edit) {
        if (p.action === "create") notAllowedNew++;
        else notAllowedChange++;
      } else {
        notAllowedStock++;
      }
      result.skipped++;
      continue;
    }
    try {
      if (p.action === "create") {
        // The item starts at 0; its stock is saved as a Stock in entry (the item is removed again if that fails).
        const product = await store.createProduct({
          name: p.name,
          categoryId: p.categoryId,
          categoryName: p.categoryName,
          sizeSpec: p.sizeSpec,
          unit: p.unit || "Nos",
          defaultRentalRate: p.rentalRate ?? 0,
          rentalRateUnit: "PER_DAY",
          minRentalDuration: 1,
          securityDepositAmount: p.securityDeposit ?? 0,
          replacementValue: p.replacementValue ?? 0,
          totalOwnedQuantity: 0,
          availableQuantity: 0,
        });
        await addOpeningStock(product.id, p.totalStock ?? 0, 0, by, "Excel import");
        result.productsCreated++;
      } else if (p.existingProductId) {
        const existing = await store.getProduct(p.existingProductId);
        if (!existing) throw new Error("Product no longer exists.");
        const updates: Record<string, unknown> = {};
        if (p.rentalRate !== null) updates.defaultRentalRate = p.rentalRate;
        if (p.securityDeposit !== null) updates.securityDepositAmount = p.securityDeposit;
        if (p.replacementValue !== null) updates.replacementValue = p.replacementValue;
        if (p.categoryName) {
          updates.categoryId = p.categoryId;
          updates.categoryName = p.categoryName;
        }
        if (Object.keys(updates).length > 0) {
          await store.updateProductDetails(p.existingProductId, updates, by);
        }
        // "Total stock" = pieces owned. The difference to what the app has now is saved as one Stock in /
        // Stock out entry (Stock out is refused when those pieces are not in the godown, e.g. out on rent).
        if (p.totalStock !== null) {
          const ownedNow = existing.totalOwnedQuantity || 0;
          const diff = p.totalStock - ownedNow;
          if (diff !== 0) {
            await setStockTo(existing.id, (existing.availableQuantity || 0) + diff, by, "Excel import");
          }
        }
        result.productsUpdated++;
      }
    } catch (e) {
      fail("product", `row ${p.row} (${p.name})`, e);
    }
  }
  if (notAllowedNew > 0) {
    result.notes.push(
      `${notAllowedNew} new product row(s) were not added, because your account cannot add products. Ask the owner to add them.`
    );
  }
  if (notAllowedChange > 0) {
    result.notes.push(
      `${notAllowedChange} product row(s) were not changed, because your account cannot change product rates or stock. Ask the owner to change them.`
    );
  }
  if (notAllowedStock > 0) {
    result.notes.push(
      `${notAllowedStock} product row(s) were not saved, because your account cannot change stock (Stock entry). Ask the owner to give you access.`
    );
  }

  // 3. Bills and their payments: each bill is written atomically on PostgreSQL
  for (const b of preview.bills) {
    if (b.action !== "create" || b.errors.length > 0 || !b.companyId) {
      result.skipped++;
      continue;
    }
    try {
      const validPayments = b.payments.filter((p) => p.errors.length === 0);
      const created = await store.withTransaction(async (tx) => {
        const bill = await tx.createBill(toBillInput(b, actor));
        for (const p of validPayments) {
          await tx.recordPayment({
            billId: bill.id,
            companyId: bill.companyId,
            customerId: bill.customerId,
            customerName: bill.customerName,
            paymentType: p.type,
            amount: p.amount,
            paymentDate: p.paymentDate,
            paymentMethod: p.method,
            paymentNumber: p.paymentNumber,
            referenceNumber: p.reference,
            notes: "Imported historical payment",
            historicalImport: true,
            actor,
          });
        }
        // Fully paid historical bills are closed so they do not show up as live rentals. A bill with a balance stays
        // open on purpose: it is a genuine receivable and belongs under "bills awaiting payment". Old bills never
        // change stock and never get delivery challans or returns (Deliveries due leaves them out: isImportedBill).
        const paid = Math.round(validPayments.reduce((x, p) => x + p.amount, 0) * 100) / 100;
        if (bill.grandTotal - paid <= 0) {
          await tx.updateBill(bill.id, { status: "CLOSED" } as never);
        }
        return bill;
      });
      result.billsCreated++;
      result.paymentsCreated += validPayments.length;
      void created;
    } catch (e) {
      fail("bill", b.billNumber, e);
    }
  }

  return result;
}

function toBillInput(b: ParsedBill, actor: unknown) {
  return {
    billNumber: b.billNumber,
    companyId: b.companyId,
    billDate: b.billDate,
    supplyDate: b.rentalStartDate,
    rentalStartDate: b.rentalStartDate,
    rentalEndDate: b.rentalEndDate,
    rentalDays: b.rentalDays,
    customerName: b.customerName,
    customerPhone: b.customerPhone,
    customerAddress: b.customerAddress,
    customerGstin: b.customerGstin,
    transportCharges: b.transportCharges,
    loadingCharges: b.loadingCharges,
    laborCharges: b.laborCharges,
    otherCharges: b.otherCharges,
    discountAmount: b.discountAmount,
    // Starts with IMPORTED_BILL_NOTE: that is how an imported old bill is recognised (see importedBill.ts).
    notes: [IMPORTED_BILL_NOTE, b.notes].filter(Boolean).join(" "),
    items: b.items.map((i, idx) => ({
      entryType: "product",
      position: idx + 1,
      productId: i.productId || undefined,
      itemName: i.itemName,
      sizeSpec: i.sizeSpec,
      quantity: i.quantity,
      days: i.days,
      unitPrice: i.unitPrice,
      amount: i.amount,
    })),
    actor,
  };
}
