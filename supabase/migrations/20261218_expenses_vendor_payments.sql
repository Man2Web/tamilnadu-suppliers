-- ============================================================================
-- TAMILNADU SUPPLIERS - EXPENSES AND PAYMENTS MADE TO VENDORS
-- Migration: 20261218_expenses_vendor_payments.sql
--
--   * expenses         -> shop expenses (salary, diesel, rent, electricity ...)
--   * vendor_payments  -> money paid to vendors, optionally against one purchase
--
-- What we owe a vendor = their purchases' totals - payments made to them.
-- Works on both backends (Supabase and standalone PostgreSQL), same as
-- 20261208_menu_modules.sql. Safe to re-run (IF NOT EXISTS everywhere).
-- MUST be applied BEFORE deploying the matching app version.
-- ============================================================================

CREATE EXTENSION IF NOT EXISTS "pgcrypto";

CREATE TABLE IF NOT EXISTS public.expenses (
    id              TEXT PRIMARY KEY DEFAULT gen_random_uuid()::text,
    expense_number  VARCHAR(50) NOT NULL UNIQUE,          -- EXP-0001
    expense_date    DATE NOT NULL DEFAULT CURRENT_DATE,
    category        VARCHAR(50) NOT NULL,                 -- SALARY, FUEL, RENT ... (see src/lib/books/expenseCategories.ts)
    amount          NUMERIC(14,2) NOT NULL CHECK (amount > 0),   -- total paid, GST included
    gst_amount      NUMERIC(14,2) NOT NULL DEFAULT 0 CHECK (gst_amount >= 0),
    paid_through    VARCHAR(20) NOT NULL DEFAULT 'CASH',  -- CASH, UPI, BANK_TRANSFER, CHEQUE, CARD
    vendor_id       TEXT,
    paid_to         VARCHAR(255),
    vendor_gstin    VARCHAR(15),
    reference       VARCHAR(100),                         -- bill or receipt number
    notes           TEXT,
    created_by      TEXT,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT expenses_gst_not_more_than_amount CHECK (gst_amount <= amount)
);
CREATE INDEX IF NOT EXISTS idx_expenses_date ON public.expenses(expense_date);
CREATE INDEX IF NOT EXISTS idx_expenses_category ON public.expenses(category);

CREATE TABLE IF NOT EXISTS public.vendor_payments (
    id              TEXT PRIMARY KEY DEFAULT gen_random_uuid()::text,
    payment_number  VARCHAR(50) NOT NULL UNIQUE,          -- VP-0001
    vendor_id       TEXT,
    vendor_name     VARCHAR(255) NOT NULL,
    purchase_id     TEXT,                                 -- set when paid against one purchase
    payment_date    DATE NOT NULL DEFAULT CURRENT_DATE,
    amount          NUMERIC(14,2) NOT NULL CHECK (amount > 0),
    paid_through    VARCHAR(20) NOT NULL DEFAULT 'CASH',
    reference       VARCHAR(100),                         -- cheque / UPI / transfer number
    notes           TEXT,
    created_by      TEXT,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_vendor_payments_vendor ON public.vendor_payments(vendor_id);
CREATE INDEX IF NOT EXISTS idx_vendor_payments_purchase ON public.vendor_payments(purchase_id);
CREATE INDEX IF NOT EXISTS idx_vendor_payments_date ON public.vendor_payments(payment_date);

-- Access: same rules as the other module tables.
DO $$
DECLARE
    t TEXT;
BEGIN
    FOREACH t IN ARRAY ARRAY['expenses', 'vendor_payments'] LOOP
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
