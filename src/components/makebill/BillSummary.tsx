import Link from "next/link";
import type { Bill } from "@/lib/types";
import { StatusBadge, card, formatDate } from "./shared";

/** Short header for the bill that was looked up: who, where, when, and where it stands. */
export default function BillSummary({ bill }: { bill: Bill }) {
  const place = bill.placeOfSupply || bill.deliveryLocation || "";
  const finished = ["CLOSED", "SETTLED", "PAID", "CANCELLED"].includes(String(bill.status));
  const toDate = bill.rentalEndDate || bill.expectedReturnDate;

  return (
    <section className={card} aria-label="Bill details">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="text-sm text-slate-500">Bill no.</div>
          <div className="flex flex-wrap items-center gap-2 mt-0.5">
            <h2 className="text-xl font-semibold font-mono text-slate-900 tabular-nums">{bill.billNumber}</h2>
            <StatusBadge status={bill.status} />
            {bill.isOverdue && !finished && (
              <span className="inline-flex items-center px-2.5 py-0.5 rounded-full border text-xs font-medium bg-rose-50 text-rose-700 border-rose-200">
                Late{bill.overdueDays ? ` ${bill.overdueDays} day${bill.overdueDays === 1 ? "" : "s"}` : ""}
              </span>
            )}
          </div>
        </div>
        <Link
          href={`/bills/${bill.id}`}
          className="inline-flex items-center h-10 px-4 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-800 text-sm font-medium transition-colors"
        >
          Open full bill
        </Link>
      </div>

      <dl className="mt-4 grid grid-cols-2 md:grid-cols-5 gap-x-6 gap-y-3 text-base">
        <div className="col-span-2 md:col-span-1 min-w-0">
          <dt className="text-sm text-slate-500">Customer</dt>
          <dd className="font-medium text-slate-900 break-words">{bill.customerName || "—"}</dd>
        </div>
        <div>
          <dt className="text-sm text-slate-500">Phone</dt>
          <dd className="text-slate-900 tabular-nums">{bill.customerPhone || "—"}</dd>
        </div>
        <div className="min-w-0">
          <dt className="text-sm text-slate-500">Place</dt>
          <dd className="text-slate-900 break-words">{place || "—"}</dd>
        </div>
        <div>
          <dt className="text-sm text-slate-500">From</dt>
          <dd className="text-slate-900 tabular-nums">{formatDate(bill.rentalStartDate)}</dd>
        </div>
        <div>
          <dt className="text-sm text-slate-500">To</dt>
          <dd className="text-slate-900 tabular-nums">{formatDate(toDate)}</dd>
        </div>
      </dl>
    </section>
  );
}
