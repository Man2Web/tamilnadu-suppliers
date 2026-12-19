-- ============================================================================
-- TAMILNADU SUPPLIERS - STOCK FIXES
-- Migration: 20261219_stock_fixes.sql
--
--   * stock_entries.entry_type also takes the Stock Entry choices for damaged
--     and missing pieces: REPAIRED (damaged -> ready), FOUND (missing -> ready),
--     SCRAP_DAMAGED and WRITE_OFF_MISSING (both lower total owned).
--     Before this runs the app still works: it saves those as STOCK_IN /
--     STOCK_OUT with the real type in reference_type and shows them the same.
--     This migration turns any such rows into their real type.
--   * inventory_movements: no change. The app writes MANUAL_ADJUSTMENT and
--     REPAIR_RESTORE, which the existing check already allows.
--
-- Works on both backends; safe to re-run.
-- ============================================================================

DO $$
DECLARE
    c RECORD;
BEGIN
    IF to_regclass('public.stock_entries') IS NULL THEN
        RETURN;
    END IF;

    -- Drop the old entry_type check whatever it is called, then add the wider one.
    FOR c IN
        SELECT conname
          FROM pg_constraint
         WHERE conrelid = 'public.stock_entries'::regclass
           AND contype = 'c'
           AND pg_get_constraintdef(oid) ILIKE '%entry_type%'
    LOOP
        EXECUTE format('ALTER TABLE public.stock_entries DROP CONSTRAINT %I', c.conname);
    END LOOP;

    ALTER TABLE public.stock_entries
        ADD CONSTRAINT stock_entries_entry_type_check
        CHECK (entry_type IN ('STOCK_IN', 'STOCK_OUT', 'PURCHASE', 'REPAIRED', 'FOUND', 'SCRAP_DAMAGED', 'WRITE_OFF_MISSING'));

    -- Rows saved in the older form before this migration get their real type.
    UPDATE public.stock_entries
       SET entry_type = reference_type,
           reference_type = NULL
     WHERE entry_type IN ('STOCK_IN', 'STOCK_OUT')
       AND reference_type IN ('REPAIRED', 'FOUND', 'SCRAP_DAMAGED', 'WRITE_OFF_MISSING');
END $$;

-- Access: same rules as the other tables the app writes to.
DO $$
DECLARE
    t TEXT;
BEGIN
    FOREACH t IN ARRAY ARRAY['stock_entries', 'inventory_movements'] LOOP
        IF to_regclass('public.' || t) IS NULL THEN
            CONTINUE;
        END IF;
        IF EXISTS (SELECT FROM pg_catalog.pg_roles WHERE rolname = 'service_role') THEN
            EXECUTE format('GRANT ALL ON TABLE public.%I TO service_role', t);
        END IF;
        IF EXISTS (SELECT FROM pg_catalog.pg_roles WHERE rolname = 'tns_app_user') THEN
            EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.%I TO tns_app_user', t);
        END IF;
    END LOOP;
END $$;
