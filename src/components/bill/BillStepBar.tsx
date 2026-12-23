import { Check } from "lucide-react";

export const BILL_STEPS = ["Booked", "Goods sent", "Goods returned", "Payment", "Finished"] as const;

/**
 * Which of the five steps (0 to 4) a bill status belongs to.
 * Returns -1 for a cancelled bill, which has no step.
 */
export function getBillStepIndex(status: string): number {
  switch (status) {
    case "DRAFT":
    case "ISSUED":
    case "ACTIVE":
      return 0;
    case "OUT_ON_RENT":
    case "PARTIALLY_RETURNED":
      return 1;
    case "RETURN_INSPECTION":
      return 2;
    case "PENDING_SETTLEMENT":
      return 3;
    case "CLOSED":
    case "SETTLED":
    case "PAID":
      return 4;
    case "CANCELLED":
      return -1;
    default:
      return 0;
  }
}

/** Step bar shown under the bill number: 1 Booked, 2 Goods sent, 3 Goods returned, 4 Payment, 5 Finished. */
export default function BillStepBar({ status, currentHint }: { status: string; currentHint?: string }) {
  const current = getBillStepIndex(status);
  const finished = current === BILL_STEPS.length - 1;

  return (
    <nav aria-label="Bill progress" className="bg-white border border-slate-200 rounded-xl px-1.5 sm:px-5 py-4">
      <ol className="grid grid-cols-5">
        {BILL_STEPS.map((label, i) => {
          const done = i < current || (finished && i === current);
          const isCurrent = i === current && !finished;
          const lineDone = i <= current;

          return (
            <li
              key={label}
              aria-current={isCurrent ? "step" : undefined}
              className="relative flex flex-col items-center text-center px-0.5 sm:px-1"
            >
              {i > 0 && (
                <span
                  aria-hidden="true"
                  className={`absolute top-[15px] left-[calc(-50%+22px)] right-[calc(50%+22px)] h-0.5 rounded-full ${
                    lineDone ? "bg-emerald-500" : "bg-slate-200"
                  }`}
                />
              )}
              <span
                aria-hidden="true"
                className={`relative z-10 flex h-8 w-8 items-center justify-center rounded-full text-sm font-semibold ${
                  done
                    ? "bg-emerald-600 text-white"
                    : isCurrent
                    ? "bg-blue-700 text-white ring-4 ring-blue-100"
                    : "bg-white border-2 border-slate-300 text-slate-500"
                }`}
              >
                {done ? <Check className="h-4 w-4" strokeWidth={3} /> : i + 1}
              </span>
              <span
                className={`mt-2 text-2xs sm:text-sm leading-tight ${
                  isCurrent ? "text-blue-700 font-semibold" : done ? "text-slate-800 font-medium" : "text-slate-500"
                }`}
              >
                {label}
                <span className="sr-only">{done ? " (done)" : isCurrent ? " (now)" : " (not yet)"}</span>
              </span>
              {isCurrent && currentHint && <span className="mt-0.5 text-xs text-slate-600 leading-tight">{currentHint}</span>}
            </li>
          );
        })}
      </ol>
    </nav>
  );
}
