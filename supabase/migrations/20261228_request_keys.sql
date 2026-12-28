-- ============================================================================
-- TAMILNADU SUPPLIERS - ONE PRESS, ONE SAVE
-- Migration: 20261228_request_keys.sql
--
--   request_keys: one row for each save sent by the app (bill, payment, stock
--   entry, ...). If the same save comes again - the button was pressed twice,
--   or the reply was lost and it was sent again - the app finds the row and
--   gives back the first reply, so nothing is saved two times.
--   Rows are kept for 3 days and then removed by the app itself.
--   Before this runs the app still works as it did.
--
-- Works on both backends; safe to re-run.
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.request_keys (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    request_key     TEXT NOT NULL,
    user_id         TEXT NOT NULL,
    method          TEXT NOT NULL,
    path            TEXT NOT NULL,
    body_hash       TEXT NOT NULL,
    access_hash     TEXT NOT NULL,
    -- running: working, nothing saved yet | writing: may be saved | committed: saved | done: reply kept
    state           TEXT NOT NULL DEFAULT 'running' CHECK (state IN ('running', 'writing', 'committed', 'done')),
    response_status INTEGER,
    response_type   TEXT,
    response_body   TEXT,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
    touched_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT request_keys_once UNIQUE (request_key, user_id, method, path)
);

CREATE INDEX IF NOT EXISTS idx_request_keys_created_at ON public.request_keys (created_at);

DO $$
BEGIN
    -- Supabase: server-only table (service role bypasses RLS; no policies = no client access)
    IF EXISTS (SELECT FROM pg_catalog.pg_roles WHERE rolname = 'service_role') THEN
        ALTER TABLE public.request_keys ENABLE ROW LEVEL SECURITY;
        GRANT ALL ON TABLE public.request_keys TO service_role;
    END IF;
    IF EXISTS (SELECT FROM pg_catalog.pg_roles WHERE rolname = 'anon') THEN
        REVOKE ALL ON TABLE public.request_keys FROM anon;
    END IF;
    IF EXISTS (SELECT FROM pg_catalog.pg_roles WHERE rolname = 'authenticated') THEN
        REVOKE ALL ON TABLE public.request_keys FROM authenticated;
    END IF;
    -- Standalone PostgreSQL application role
    IF EXISTS (SELECT FROM pg_catalog.pg_roles WHERE rolname = 'tns_app_user') THEN
        GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.request_keys TO tns_app_user;
    END IF;
END $$;
