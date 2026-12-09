-- Named extra charges that staff add on an order or bill (label + amount).
-- other_charges keeps holding their total, so existing totals are unchanged.
ALTER TABLE public.quotations ADD COLUMN IF NOT EXISTS extra_charges JSONB NOT NULL DEFAULT '[]'::jsonb;
ALTER TABLE public.bills ADD COLUMN IF NOT EXISTS extra_charges JSONB NOT NULL DEFAULT '[]'::jsonb;

-- Function / event name typed on New order and Bill entry (was sent by the screens but had no column to live in).
ALTER TABLE public.quotations ADD COLUMN IF NOT EXISTS event_name TEXT;
ALTER TABLE public.bills ADD COLUMN IF NOT EXISTS event_name TEXT;
