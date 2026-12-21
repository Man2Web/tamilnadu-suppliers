-- Company on expenses and purchases (vendor bills), so Profit and loss and the other reports can be shown per company.
-- The column has the same type as companies.id and the same ON DELETE RESTRICT link as bills and payments.
-- Old rows (and any row saved without a company) go to the main company: the first switched-on company,
-- oldest first (the same rule as mainCompany() in src/lib/books/companies.ts). Safe to run more than once.

DO $$
DECLARE
  id_type TEXT;
  tbl TEXT;
BEGIN
  SELECT format_type(a.atttypid, a.atttypmod) INTO id_type
    FROM pg_attribute a
   WHERE a.attrelid = 'public.companies'::regclass AND a.attname = 'id' AND NOT a.attisdropped;

  FOREACH tbl IN ARRAY ARRAY['expenses', 'purchases'] LOOP
    EXECUTE format('ALTER TABLE public.%I ADD COLUMN IF NOT EXISTS company_id %s', tbl, id_type);
    IF NOT EXISTS (
      SELECT 1 FROM pg_constraint
       WHERE conname = tbl || '_company_id_fkey' AND conrelid = format('public.%I', tbl)::regclass
    ) THEN
      EXECUTE format(
        'ALTER TABLE public.%I ADD CONSTRAINT %I FOREIGN KEY (company_id) REFERENCES public.companies(id) ON DELETE RESTRICT',
        tbl, tbl || '_company_id_fkey'
      );
    END IF;
  END LOOP;
END $$;

CREATE INDEX IF NOT EXISTS idx_expenses_company ON public.expenses (company_id);
CREATE INDEX IF NOT EXISTS idx_purchases_company ON public.purchases (company_id);

UPDATE public.expenses
   SET company_id = (SELECT id FROM public.companies ORDER BY is_active DESC, created_at ASC, id ASC LIMIT 1)
 WHERE company_id IS NULL;

UPDATE public.purchases
   SET company_id = (SELECT id FROM public.companies ORDER BY is_active DESC, created_at ASC, id ASC LIMIT 1)
 WHERE company_id IS NULL;
