-- ============================================================================
-- TAMILNADU SUPPLIERS - CLIENT CORRECTIONS: NEW MENU MODULES
-- Migration: 20261208_menu_modules.sql
--
-- Adds the tables and columns behind the new top menu:
--   * financial_years + document_sequences  -> bill numbering per financial year
--   * customer_rates                         -> regular-customer special rates
--   * vendors, purchases, stock_entries      -> vendor list, purchase entry, stock entry
--   * eway_bills                             -> e-way bill register
--   * attachments                            -> files/photos on bills and purchases
--   * quotations/bills: delivery_date, delivery_time, delivery_location (order alerts),
--     supply_state (GST: same state as company = CGST+SGST, other state = IGST)
--   * bills: cancel_reason, cancelled_at, cancelled_by (cancelled bills)
--
-- Works on both backends:
--   * Supabase (DB_PROVIDER unset/supabase): RLS on, no anon/authenticated access,
--     service_role has full access.
--   * Standalone PostgreSQL (DB_PROVIDER=postgres): grants to tns_app_user.
-- Safe to re-run (IF NOT EXISTS everywhere).
--
-- MUST be applied BEFORE deploying the matching app version.
-- Ids referencing existing tables are TEXT without foreign keys on purpose:
-- existing id columns are UUID on Supabase and VARCHAR on standalone PostgreSQL.
-- ============================================================================

CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- ----------------------------------------------------------------------------
-- 1. Order / delivery scheduling and bill cancellation columns
-- ----------------------------------------------------------------------------
ALTER TABLE public.quotations ADD COLUMN IF NOT EXISTS delivery_date DATE;
ALTER TABLE public.quotations ADD COLUMN IF NOT EXISTS delivery_time VARCHAR(5);
ALTER TABLE public.quotations ADD COLUMN IF NOT EXISTS delivery_location TEXT;
-- State of the place of supply; decides CGST+SGST (same state as company) vs IGST.
ALTER TABLE public.quotations ADD COLUMN IF NOT EXISTS supply_state VARCHAR(100);

ALTER TABLE public.bills ADD COLUMN IF NOT EXISTS delivery_date DATE;
ALTER TABLE public.bills ADD COLUMN IF NOT EXISTS delivery_time VARCHAR(5);
ALTER TABLE public.bills ADD COLUMN IF NOT EXISTS delivery_location TEXT;
ALTER TABLE public.bills ADD COLUMN IF NOT EXISTS supply_state VARCHAR(100);
ALTER TABLE public.bills ADD COLUMN IF NOT EXISTS financial_year_id TEXT;
ALTER TABLE public.bills ADD COLUMN IF NOT EXISTS cancel_reason TEXT;
ALTER TABLE public.bills ADD COLUMN IF NOT EXISTS cancelled_at TIMESTAMPTZ;
ALTER TABLE public.bills ADD COLUMN IF NOT EXISTS cancelled_by TEXT;

CREATE INDEX IF NOT EXISTS idx_quotations_delivery_date ON public.quotations(delivery_date);
CREATE INDEX IF NOT EXISTS idx_bills_delivery_date ON public.bills(delivery_date);

-- ----------------------------------------------------------------------------
-- 2. Financial years (bill numbering restarts each financial year)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.financial_years (
    id          TEXT PRIMARY KEY DEFAULT gen_random_uuid()::text,
    label       VARCHAR(20) NOT NULL UNIQUE,          -- e.g. 2026-27
    start_date  DATE NOT NULL,
    end_date    DATE NOT NULL,
    is_active   BOOLEAN NOT NULL DEFAULT FALSE,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT financial_years_dates_chk CHECK (end_date > start_date)
);
-- At most one active financial year.
CREATE UNIQUE INDEX IF NOT EXISTS uq_financial_years_single_active
    ON public.financial_years (is_active) WHERE is_active;

-- Next number per company, per financial year, per document type.
CREATE TABLE IF NOT EXISTS public.document_sequences (
    company_id        TEXT NOT NULL,
    financial_year_id TEXT NOT NULL REFERENCES public.financial_years(id) ON DELETE CASCADE,
    doc_type          VARCHAR(20) NOT NULL,           -- INVOICE
    next_no           INTEGER NOT NULL DEFAULT 1 CHECK (next_no >= 1),
    updated_at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (company_id, financial_year_id, doc_type)
);

-- ----------------------------------------------------------------------------
-- 3. Regular customer rates
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.customer_rates (
    id            TEXT PRIMARY KEY DEFAULT gen_random_uuid()::text,
    customer_id   TEXT NOT NULL,
    customer_name VARCHAR(255) NOT NULL,
    product_id    TEXT NOT NULL,
    product_name  VARCHAR(255) NOT NULL,
    rate          NUMERIC(12,2) NOT NULL CHECK (rate >= 0),
    notes         TEXT,
    created_by    TEXT,
    created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT uq_customer_rates_customer_product UNIQUE (customer_id, product_id)
);
CREATE INDEX IF NOT EXISTS idx_customer_rates_customer ON public.customer_rates(customer_id);

-- ----------------------------------------------------------------------------
-- 4. Vendors, purchases, stock entries
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.vendors (
    id             TEXT PRIMARY KEY DEFAULT gen_random_uuid()::text,
    name           VARCHAR(255) NOT NULL,
    contact_person VARCHAR(255),
    mobile         VARCHAR(50),
    email          VARCHAR(255),
    gstin          VARCHAR(15),
    address        TEXT,
    supplies       TEXT,                               -- what the vendor supplies
    notes          TEXT,
    is_active      BOOLEAN NOT NULL DEFAULT TRUE,
    created_at     TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at     TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_vendors_name ON public.vendors(name);

CREATE TABLE IF NOT EXISTS public.purchases (
    id                    TEXT PRIMARY KEY DEFAULT gen_random_uuid()::text,
    purchase_number       VARCHAR(50) NOT NULL UNIQUE,  -- PUR-0001
    vendor_id             TEXT,
    vendor_name           VARCHAR(255) NOT NULL,
    vendor_gstin          VARCHAR(15),
    vendor_invoice_number VARCHAR(100),
    purchase_date         DATE NOT NULL DEFAULT CURRENT_DATE,
    items                 JSONB NOT NULL DEFAULT '[]'::jsonb,
    subtotal              NUMERIC(14,2) NOT NULL DEFAULT 0,
    gst_amount            NUMERIC(14,2) NOT NULL DEFAULT 0,
    other_charges         NUMERIC(14,2) NOT NULL DEFAULT 0,
    total_amount          NUMERIC(14,2) NOT NULL DEFAULT 0,
    added_to_stock        BOOLEAN NOT NULL DEFAULT FALSE,
    notes                 TEXT,
    created_by            TEXT,
    created_at            TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at            TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_purchases_date ON public.purchases(purchase_date);
CREATE INDEX IF NOT EXISTS idx_purchases_vendor ON public.purchases(vendor_id);

CREATE TABLE IF NOT EXISTS public.stock_entries (
    id              TEXT PRIMARY KEY DEFAULT gen_random_uuid()::text,
    product_id      TEXT NOT NULL,
    product_name    VARCHAR(255) NOT NULL,
    entry_type      VARCHAR(20) NOT NULL CHECK (entry_type IN ('STOCK_IN', 'STOCK_OUT', 'PURCHASE')),
    quantity        INTEGER NOT NULL CHECK (quantity > 0),
    stock_before    INTEGER NOT NULL,
    stock_after     INTEGER NOT NULL,
    reference_type  VARCHAR(20),                       -- PURCHASE
    reference_id    TEXT,
    reference_label VARCHAR(100),
    notes           TEXT,
    created_by      TEXT,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_stock_entries_product ON public.stock_entries(product_id);
CREATE INDEX IF NOT EXISTS idx_stock_entries_created ON public.stock_entries(created_at);

-- ----------------------------------------------------------------------------
-- 5. E-way bills
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.eway_bills (
    id                 TEXT PRIMARY KEY DEFAULT gen_random_uuid()::text,
    eway_bill_number   VARCHAR(20) NOT NULL UNIQUE,
    eway_date          DATE NOT NULL,
    valid_until        DATE,
    bill_id            TEXT,
    bill_number        VARCHAR(100),
    customer_name      VARCHAR(255),
    document_value     NUMERIC(14,2) NOT NULL DEFAULT 0,
    from_place         VARCHAR(255),
    to_place           VARCHAR(255),
    distance_km        INTEGER,
    vehicle_number     VARCHAR(20),
    transporter_name   VARCHAR(255),
    transporter_id     VARCHAR(20),
    transport_mode     VARCHAR(20) NOT NULL DEFAULT 'ROAD',
    notes              TEXT,
    created_by         TEXT,
    created_at         TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at         TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_eway_bills_bill ON public.eway_bills(bill_id);
CREATE INDEX IF NOT EXISTS idx_eway_bills_date ON public.eway_bills(eway_date);

-- ----------------------------------------------------------------------------
-- 6. Attachments (files are stored base64-encoded; app limits each file to 5 MB)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.attachments (
    id           TEXT PRIMARY KEY DEFAULT gen_random_uuid()::text,
    entity_type  VARCHAR(20) NOT NULL CHECK (entity_type IN ('BILL', 'PURCHASE', 'EWAY_BILL')),
    entity_id    TEXT NOT NULL,
    entity_label VARCHAR(100),                        -- bill / purchase number for lists
    file_name    VARCHAR(255) NOT NULL,
    mime_type    VARCHAR(100) NOT NULL,
    size_bytes   INTEGER NOT NULL CHECK (size_bytes > 0 AND size_bytes <= 5242880),
    data_base64  TEXT NOT NULL,
    caption      VARCHAR(255),
    uploaded_by  TEXT,
    created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_attachments_entity ON public.attachments(entity_type, entity_id);

-- ----------------------------------------------------------------------------
-- 7. Access control for both backends
-- ----------------------------------------------------------------------------
DO $$
DECLARE
    t TEXT;
    new_tables TEXT[] := ARRAY['financial_years', 'document_sequences', 'customer_rates', 'vendors',
                               'purchases', 'stock_entries', 'eway_bills', 'attachments'];
BEGIN
    FOREACH t IN ARRAY new_tables LOOP
        -- Supabase: server-only tables (service role bypasses RLS; no policies = no client access)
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
        -- Standalone PostgreSQL application role
        IF EXISTS (SELECT FROM pg_catalog.pg_roles WHERE rolname = 'tns_app_user') THEN
            EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.%I TO tns_app_user', t);
        END IF;
    END LOOP;
END $$;
