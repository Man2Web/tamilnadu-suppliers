-- ============================================================================
-- Quotation and invoice kept apart (Zoho Books style)
--  * A quotation is OK'd by the customer before it can become a bill:
--    accepted_at / accepted_by record who marked it OK, sent_at when it was shared.
--  * A bill starts as a Draft and becomes Sent when it is shared, printed or
--    marked as sent: sent_at / sent_by. Bills made before this change were all
--    given to customers already, so they are marked sent once, when the column
--    is first added.
--  * A quotation whose bill was cancelled can be made into a bill again: only
--    one bill that is not cancelled may point to a quotation.
-- Safe to run more than once.
-- ============================================================================

ALTER TABLE quotations ADD COLUMN IF NOT EXISTS accepted_at TIMESTAMPTZ;
ALTER TABLE quotations ADD COLUMN IF NOT EXISTS accepted_by VARCHAR(255);
ALTER TABLE quotations ADD COLUMN IF NOT EXISTS sent_at TIMESTAMPTZ;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'bills' AND column_name = 'sent_at'
  ) THEN
    ALTER TABLE bills ADD COLUMN sent_at TIMESTAMPTZ;
    ALTER TABLE bills ADD COLUMN IF NOT EXISTS sent_by VARCHAR(255);
    UPDATE bills SET sent_at = COALESCE(created_at, NOW()) WHERE sent_at IS NULL;
  END IF;
END $$;
ALTER TABLE bills ADD COLUMN IF NOT EXISTS sent_by VARCHAR(255);

ALTER TABLE bills DROP CONSTRAINT IF EXISTS bills_source_quotation_id_key;
DROP INDEX IF EXISTS bills_source_quotation_id_key;
CREATE UNIQUE INDEX IF NOT EXISTS bills_one_open_bill_per_quotation
  ON bills (source_quotation_id)
  WHERE source_quotation_id IS NOT NULL AND status <> 'CANCELLED';
