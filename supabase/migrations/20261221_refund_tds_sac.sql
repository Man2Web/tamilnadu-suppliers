-- Zoho-style money features:
--  REFUND: money given back to a customer who paid more than the bill (a credit note / refund). Money goes out.
--  TDS:    tax a company customer cut from its payment (usually 2% on rent). It settles the bill, but no money comes in.
--  companies.sac_code: the SAC code printed in the GST report's HSN/SAC summary.
ALTER TABLE public.payments DROP CONSTRAINT IF EXISTS payments_payment_type_check;
ALTER TABLE public.payments ADD CONSTRAINT payments_payment_type_check CHECK (
  payment_type::text = ANY (ARRAY['RENTAL_PAYMENT','ADVANCE','SECURITY_DEPOSIT','DEPOSIT_REFUND','DAMAGE_SETTLEMENT','REFUND','TDS']::text[])
);
ALTER TABLE public.payments DROP CONSTRAINT IF EXISTS payments_payment_method_check;
ALTER TABLE public.payments ADD CONSTRAINT payments_payment_method_check CHECK (
  payment_method::text = ANY (ARRAY['CASH','UPI','BANK_TRANSFER','CHEQUE','ONLINE','TDS']::text[])
);
ALTER TABLE public.companies ADD COLUMN IF NOT EXISTS sac_code varchar(20);
