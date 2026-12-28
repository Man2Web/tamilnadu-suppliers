// Puts items on a bill that a test wrote straight into the database: goods can only be sent when they are on the bill.
import type { Pool } from "pg";

export async function putItemsOnBill(pool: Pool, billId: string, items: Array<{ productId: string; itemName?: string; quantity: number }>) {
  const branchId = `${billId}:branch`;
  await pool.query(`INSERT INTO public.bill_branches (id, bill_id, branch_name) VALUES ($1, $2, 'Main')`, [branchId, billId]);
  for (const [i, item] of items.entries()) {
    await pool.query(
      `INSERT INTO public.bill_items (bill_branch_id, bill_id, product_id, item_name, quantity, item_order, position) VALUES ($1, $2, $3, $4, $5, $6, $6)`,
      [branchId, billId, item.productId, item.itemName || "Test item", item.quantity, i + 1]
    );
  }
}
