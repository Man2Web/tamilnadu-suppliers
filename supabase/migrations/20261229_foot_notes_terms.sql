-- Terms and Conditions at the bottom of a bill and a quotation, when staff typed their own for that one.
-- NULL = never changed: a bill prints the company's terms, a quotation its usual ones. Empty text = nothing is printed.
-- Only adds two empty columns; no bill, amount or number changes. Safe to run more than once.
BEGIN;
ALTER TABLE public.bills ADD COLUMN IF NOT EXISTS foot_terms TEXT;
ALTER TABLE public.quotations ADD COLUMN IF NOT EXISTS foot_terms TEXT;
COMMIT;
