-- A bill changed (items, rates, days, charges, company, Billed to / Shipped to) after it was sent to the customer.
-- The bill page then asks staff to send the new bill again; sending, printing or downloading it clears the mark.
ALTER TABLE public.bills ADD COLUMN IF NOT EXISTS changed_after_sent_at TIMESTAMPTZ;
