"use client";

import { useCallback } from "react";
import { useParams } from "next/navigation";
import RentalForm from "@/components/documents/RentalForm";
import { InCompany } from "@/components/company/OtherCompany";
import LoadToEdit from "@/components/documents/LoadToEdit";
import type { Bill, GatePass } from "@/lib/types";

/** Edit bill: the same form as New bill, filled in. The goods already sent are loaded with it. */
export default function EditBillPage() {
  const { id } = useParams<{ id: string }>();
  const load = useCallback(
    async (get: (url: string) => Promise<unknown>) => {
      const bill = (await get(`/api/bills/${id}`)) as Bill;
      if (bill.status === "CANCELLED") throw new Error("This bill is cancelled, so it cannot be changed.");
      const sent = (bill.totalDispatched || 0) > 0 || !["ACTIVE", "ISSUED", "DRAFT"].includes(String(bill.status));
      const d = sent ? ((await get(`/api/operations/gate-passes?billId=${encodeURIComponent(bill.id)}`)) as GatePass[] | { gatePasses?: GatePass[] }) : [];
      const passes = (Array.isArray(d) ? d : d.gatePasses || []).filter((g) => g.billId === bill.id);
      return { bill, passes };
    },
    [id]
  );
  return (
    <LoadToEdit load={load} backHref={`/bills/${id}`}>
      {({ bill, passes }) => (
        <InCompany record={bill} word="bill">
          <RentalForm kind="bill" bill={bill} gatePasses={passes} />
        </InCompany>
      )}
    </LoadToEdit>
  );
}
