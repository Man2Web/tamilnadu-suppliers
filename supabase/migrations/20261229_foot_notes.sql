-- Notes at the bottom of a bill and a quotation, typed by staff.
-- NULL = never changed: the usual line is printed, as before. Empty text = nothing is printed there.
-- Only adds two empty columns; no bill, amount or number changes. Safe to run more than once.
BEGIN;
ALTER TABLE public.bills ADD COLUMN IF NOT EXISTS foot_notes TEXT;
ALTER TABLE public.quotations ADD COLUMN IF NOT EXISTS foot_notes TEXT;
COMMIT;
