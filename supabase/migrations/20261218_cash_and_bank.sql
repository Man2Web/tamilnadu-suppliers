-- ============================================================================
-- TAMILNADU SUPPLIERS - CASH AND BANK BOOKS
-- Migration: 20261218_cash_and_bank.sql
--
--   * money_accounts  -> Cash in hand, bank accounts. Each account takes the
--                        payment methods listed in used_for (CASH, UPI, ...),
--                        so customer payments, expenses and vendor payments
--                        land in the right account without asking staff.
--   * money_entries   -> money moved between accounts, and owner / other
--                        money in and out.
--
-- A balance = opening_balance + money in - money out on or after opening_date.
-- Seeds "Cash in hand" and "Bank account" when there are no accounts yet.
-- Works on both backends; safe to re-run. Apply BEFORE deploying the app.
-- ============================================================================

CREATE EXTENSION IF NOT EXISTS "pgcrypto";

CREATE TABLE IF NOT EXISTS public.money_accounts (
    id               TEXT PRIMARY KEY DEFAULT gen_random_uuid()::text,
    name             VARCHAR(100) NOT NULL,
    kind             VARCHAR(10) NOT NULL CHECK (kind IN ('CASH', 'BANK')),
    bank_name        VARCHAR(100),
    account_last4    VARCHAR(4),                          -- last 4 digits only, never the full number
    used_for         JSONB NOT NULL DEFAULT '[]'::jsonb,  -- e.g. ["UPI","BANK_TRANSFER"]
    opening_balance  NUMERIC(14,2) NOT NULL DEFAULT 0,
    opening_date     DATE NOT NULL DEFAULT CURRENT_DATE,
    is_active        BOOLEAN NOT NULL DEFAULT TRUE,
    notes            TEXT,
    created_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at       TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.money_entries (
    id               TEXT PRIMARY KEY DEFAULT gen_random_uuid()::text,
    entry_number     VARCHAR(50) NOT NULL UNIQUE,         -- ME-0001
    entry_type       VARCHAR(20) NOT NULL CHECK (entry_type IN ('TRANSFER', 'OWNER_IN', 'OWNER_OUT', 'OTHER_IN', 'OTHER_OUT')),
    entry_date       DATE NOT NULL DEFAULT CURRENT_DATE,
    amount           NUMERIC(14,2) NOT NULL CHECK (amount > 0),
    from_account_id  TEXT,                                -- money goes out of this account
    to_account_id    TEXT,                                -- money comes into this account
    notes            TEXT,
    created_by       TEXT,
    created_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT money_entries_accounts_chk CHECK (
        (entry_type = 'TRANSFER' AND from_account_id IS NOT NULL AND to_account_id IS NOT NULL AND from_account_id <> to_account_id)
     OR (entry_type IN ('OWNER_IN', 'OTHER_IN') AND to_account_id IS NOT NULL AND from_account_id IS NULL)
     OR (entry_type IN ('OWNER_OUT', 'OTHER_OUT') AND from_account_id IS NOT NULL AND to_account_id IS NULL)
    )
);
CREATE INDEX IF NOT EXISTS idx_money_entries_date ON public.money_entries(entry_date);
CREATE INDEX IF NOT EXISTS idx_money_entries_from ON public.money_entries(from_account_id);
CREATE INDEX IF NOT EXISTS idx_money_entries_to ON public.money_entries(to_account_id);

-- Starting accounts, dated from the first recorded payment so every past payment counts.
DO $$
DECLARE
    first_day DATE;
BEGIN
    IF NOT EXISTS (SELECT 1 FROM public.money_accounts) THEN
        SELECT MIN(payment_date)::date INTO first_day FROM public.payments;
        IF to_regclass('public.expenses') IS NOT NULL THEN
            EXECUTE 'SELECT LEAST($1, (SELECT MIN(expense_date) FROM public.expenses))' INTO first_day USING first_day;
        END IF;
        IF to_regclass('public.vendor_payments') IS NOT NULL THEN
            EXECUTE 'SELECT LEAST($1, (SELECT MIN(payment_date) FROM public.vendor_payments))' INTO first_day USING first_day;
        END IF;
        first_day := LEAST(COALESCE(first_day, CURRENT_DATE), CURRENT_DATE);
        INSERT INTO public.money_accounts (name, kind, used_for, opening_balance, opening_date, notes)
        VALUES
          ('Cash in hand', 'CASH', '["CASH"]'::jsonb, 0, first_day, 'Set the cash you had on the opening date.'),
          ('Bank account', 'BANK', '["UPI","BANK_TRANSFER","ONLINE","CHEQUE","CARD"]'::jsonb, 0, first_day, 'Rename it to your bank and set the opening balance.');
    END IF;
END $$;

-- Access: same rules as the other module tables.
DO $$
DECLARE
    t TEXT;
BEGIN
    FOREACH t IN ARRAY ARRAY['money_accounts', 'money_entries'] LOOP
        IF EXISTS (SELECT FROM pg_catalog.pg_roles WHERE rolname = 'service_role') THEN
            EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
            EXECUTE format('GRANT ALL ON TABLE public.%I TO service_role', t);
        END IF;
        IF EXISTS (SELECT FROM pg_catalog.pg_roles WHERE rolname = 'anon') THEN
            EXECUTE format('REVOKE ALL ON TABLE public.%I FROM anon', t);
        END IF;
        IF EXISTS (SELECT FROM pg_catalog.pg_roles WHERE rolname = 'authenticated') THEN
            EXECUTE format('REVOKE ALL ON TABLE public.%I FROM authenticated', t);
        END IF;
        IF EXISTS (SELECT FROM pg_catalog.pg_roles WHERE rolname = 'tns_app_user') THEN
            EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.%I TO tns_app_user', t);
        END IF;
    END LOOP;
END $$;
