-- Every company has its own customers, bills and quotations (Switch company at the top of the menu).
-- 1. "Shipped to" on a quotation, the same as on a bill. Empty = same as Billed to.
-- 2. The company a customer belongs to. A customer used by one company goes to that company. A customer used by two
--    gets one record in each: the same details and special rates, and each company's bills, quotations, payments and
--    delivery challans go with its own record. A customer without any goes to the main company (the first switched-on
--    company, oldest first: the same rule as mainCompany() in src/lib/books/companies.ts).
-- Nothing is deleted, and no bill, amount or number changes. Safe to run more than once: only customers without a
-- company are touched.

BEGIN;

ALTER TABLE public.quotations ADD COLUMN IF NOT EXISTS ship_to_name TEXT;
ALTER TABLE public.quotations ADD COLUMN IF NOT EXISTS ship_to_address TEXT;

DO $$
DECLARE
  id_type TEXT;
BEGIN
  SELECT format_type(a.atttypid, a.atttypmod) INTO id_type
    FROM pg_attribute a
   WHERE a.attrelid = 'public.companies'::regclass AND a.attname = 'id' AND NOT a.attisdropped;
  EXECUTE format('ALTER TABLE public.customers ADD COLUMN IF NOT EXISTS company_id %s', id_type);
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'customers_company_id_fkey' AND conrelid = 'public.customers'::regclass) THEN
    ALTER TABLE public.customers ADD CONSTRAINT customers_company_id_fkey FOREIGN KEY (company_id) REFERENCES public.companies(id) ON DELETE RESTRICT;
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_customers_company ON public.customers (company_id);

DO $$
DECLARE
  main_id TEXT;
  cust RECORD;
  co RECORD;
  tbl TEXT;
  new_id TEXT;
  first_one BOOLEAN;
BEGIN
  SELECT id INTO main_id FROM public.companies ORDER BY is_active DESC, created_at ASC, id ASC LIMIT 1;

  FOR cust IN SELECT id FROM public.customers WHERE company_id IS NULL ORDER BY created_at, id FOR UPDATE LOOP
    first_one := TRUE;
    FOR co IN
      SELECT u.company_id
        FROM (
          SELECT company_id, 1 AS n FROM public.bills WHERE customer_id = cust.id
          UNION ALL SELECT company_id, 1 FROM public.quotations WHERE customer_id = cust.id
          UNION ALL SELECT company_id, 0 FROM public.payments WHERE customer_id = cust.id
          UNION ALL SELECT company_id, 0 FROM public.gate_passes WHERE customer_id = cust.id
          UNION ALL SELECT company_id, 0 FROM public.returns WHERE customer_id = cust.id
          UNION ALL SELECT company_id, 0 FROM public.reservations WHERE customer_id = cust.id
        ) u
       WHERE u.company_id IS NOT NULL
       GROUP BY u.company_id
       ORDER BY sum(u.n) DESC, (u.company_id = main_id) DESC, u.company_id
    LOOP
      IF first_one THEN
        -- The company that uses this customer most keeps the record
        UPDATE public.customers SET company_id = co.company_id WHERE id = cust.id;
        first_one := FALSE;
      ELSE
        new_id := gen_random_uuid()::text;
        INSERT INTO public.customers
          (id, company_id, name, contact_person, mobile, whatsapp, email, phone, billing_address, gstin, state, postal_code, notes, branches, is_active, created_at, updated_at)
        SELECT new_id, co.company_id, name, contact_person, mobile, whatsapp, email, phone, billing_address, gstin, state, postal_code, notes, branches, is_active, created_at, updated_at
          FROM public.customers WHERE id = cust.id;
        INSERT INTO public.customer_rates (id, customer_id, customer_name, product_id, product_name, rate, notes, created_by, created_at, updated_at)
        SELECT gen_random_uuid()::text, new_id, customer_name, product_id, product_name, rate, notes, created_by, created_at, updated_at
          FROM public.customer_rates WHERE customer_id = cust.id;
        FOREACH tbl IN ARRAY ARRAY['bills', 'quotations', 'payments', 'gate_passes', 'returns', 'reservations'] LOOP
          EXECUTE format('UPDATE public.%I SET customer_id = $1 WHERE customer_id = $2 AND company_id = $3', tbl) USING new_id, cust.id, co.company_id;
        END LOOP;
      END IF;
    END LOOP;
    IF first_one THEN
      UPDATE public.customers SET company_id = main_id WHERE id = cust.id;
    END IF;
  END LOOP;
END $$;

COMMIT;
