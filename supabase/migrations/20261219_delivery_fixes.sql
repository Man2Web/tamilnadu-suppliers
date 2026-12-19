-- ============================================================================
-- Fixes before handing the app to the client
--  * Payments keep the customer's name (the Payments received list showed a
--    blank customer, and money not for a bill lost who paid it).
--  * Payments, expenses and vendor payments can be pinned to a cash/bank
--    account, so adding a new account or moving a payment type does not move
--    past money out of the account it was in.
--  * "Extra paid" (customer credit) on bills paid more than their total was
--    never saved: work it out once for existing bills.
--  * Deleting a company must never delete its bills, quotations, payments,
--    gate passes or returns: those links now refuse the delete instead.
-- Safe to run more than once.
-- ============================================================================

ALTER TABLE payments ADD COLUMN IF NOT EXISTS customer_name VARCHAR(255);
UPDATE payments p
   SET customer_name = b.customer_name
  FROM bills b
 WHERE p.customer_name IS NULL AND p.bill_id = b.id;
UPDATE payments p
   SET customer_name = c.name
  FROM customers c
 WHERE p.customer_name IS NULL AND p.customer_id = c.id;

ALTER TABLE payments ADD COLUMN IF NOT EXISTS money_account_id TEXT;
ALTER TABLE expenses ADD COLUMN IF NOT EXISTS money_account_id TEXT;
ALTER TABLE vendor_payments ADD COLUMN IF NOT EXISTS money_account_id TEXT;
CREATE INDEX IF NOT EXISTS idx_payments_money_account ON payments (money_account_id);
CREATE INDEX IF NOT EXISTS idx_expenses_money_account ON expenses (money_account_id);
CREATE INDEX IF NOT EXISTS idx_vendor_payments_money_account ON vendor_payments (money_account_id);

UPDATE bills
   SET customer_credit = ROUND(COALESCE(amount_paid, 0) + COALESCE(advance_paid, 0) + COALESCE(deposit_adjustment, 0) - COALESCE(grand_total, 0), 2)
 WHERE status <> 'CANCELLED'
   AND COALESCE(customer_credit, 0) = 0
   AND COALESCE(amount_paid, 0) + COALESCE(advance_paid, 0) + COALESCE(deposit_adjustment, 0) > COALESCE(grand_total, 0) + 0.005;

-- Company links: ON DELETE CASCADE -> ON DELETE RESTRICT on the business records.
DO $$
DECLARE
  fk RECORD;
BEGIN
  FOR fk IN
    SELECT c.conname, t.relname AS tbl, a.attname AS col
      FROM pg_constraint c
      JOIN pg_class t ON t.oid = c.conrelid
      JOIN pg_class r ON r.oid = c.confrelid
      JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = c.conkey[1]
     WHERE c.contype = 'f'
       AND r.relname = 'companies'
       AND c.confdeltype = 'c'
       AND t.relname IN ('bills', 'quotations', 'payments', 'gate_passes', 'returns')
  LOOP
    EXECUTE format('ALTER TABLE %I DROP CONSTRAINT %I', fk.tbl, fk.conname);
    EXECUTE format('ALTER TABLE %I ADD CONSTRAINT %I FOREIGN KEY (%I) REFERENCES companies(id) ON DELETE RESTRICT',
                   fk.tbl, fk.conname, fk.col);
  END LOOP;
END $$;

-- Items whose pieces in stock + out on rent + damaged + missing are more than
-- "total owned" (owned counts never filled in when the items were added):
-- raise total owned to the pieces counted, and note it in the stock history.
-- Never lowers a count. Runs once; a second run finds nothing to fix.
WITH counted AS (
  SELECT id,
         total_owned_quantity AS old_owned,
         available_quantity,
         available_quantity + rented_quantity + damaged_quantity + missing_quantity
           + COALESCE(reserved_quantity, 0) + COALESCE(maintenance_quantity, 0) AS pieces
    FROM products
), fix AS (
  SELECT * FROM counted WHERE pieces > old_owned
), logged AS (
  INSERT INTO inventory_movements (product_id, movement_type, quantity_change, reference_type, balance_after, notes)
  SELECT id, 'MANUAL_ADJUSTMENT', pieces - old_owned, 'DATA_FIX', available_quantity,
         'Total owned raised ' || old_owned || ' -> ' || pieces || ': pieces in stock and out on rent were more than the owned count'
    FROM fix
  RETURNING product_id
)
UPDATE products p
   SET total_owned_quantity = f.pieces, updated_at = NOW()
  FROM fix f
 WHERE p.id = f.id;
