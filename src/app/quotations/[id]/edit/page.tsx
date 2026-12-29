"use client";

import { useCallback } from "react";
import { useParams } from "next/navigation";
import RentalForm from "@/components/documents/RentalForm";
import { InCompany } from "@/components/company/OtherCompany";
import LoadToEdit from "@/components/documents/LoadToEdit";
import type { Quotation } from "@/lib/types";

/** Edit quotation: the same form as New quotation, filled in. */
export default function EditQuotationPage() {
  const { id } = useParams<{ id: string }>();
  const load = useCallback(
    async (get: (url: string) => Promise<unknown>) => {
      const q = (await get(`/api/quotations/${id}`)) as Quotation;
      if (q.status === "CANCELLED") throw new Error("This quotation is cancelled, so it cannot be changed.");
      if (q.status === "CONVERTED" || q.convertedBillId) {
        throw new Error(`A bill${q.convertedBillNumber ? ` (${q.convertedBillNumber})` : ""} is already made from this quotation. Make changes on the bill.`);
      }
      return q;
    },
    [id]
  );
  return (
    <LoadToEdit load={load} backHref={`/quotations/${id}`}>
      {(q) => (
        <InCompany record={q} word="quotation">
          <RentalForm kind="quotation" quotation={q} />
        </InCompany>
      )}
    </LoadToEdit>
  );
}
