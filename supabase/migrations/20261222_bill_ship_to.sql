-- "Shipped to" on a bill when the goods go to another name or address than the "Billed to" customer.
-- Empty = same as Billed to (the bill prints the customer's name and address, as before).
ALTER TABLE public.bills ADD COLUMN IF NOT EXISTS ship_to_name TEXT;
ALTER TABLE public.bills ADD COLUMN IF NOT EXISTS ship_to_address TEXT;
