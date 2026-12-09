import type { ReactNode } from "react";
import { CheckCircle2, Printer } from "lucide-react";

/**
 * "Next step" card under the step bar: says in one line what to do now and offers one big button for it.
 * Without actionLabel it only explains (for example a finished bill).
 */
export default function NextStepCard({
  title,
  text,
  done = false,
  actionLabel,
  actionIcon,
  actionDisabled = false,
  onAction,
  secondaryHref,
  secondaryLabel,
}: {
  title: string;
  text: string;
  done?: boolean;
  actionLabel?: string;
  actionIcon?: ReactNode;
  actionDisabled?: boolean;
  onAction?: () => void;
  /** Optional second, quieter action that opens a link in a new tab (for example the gate pass). */
  secondaryHref?: string;
  secondaryLabel?: string;
}) {
  return (
    <section
      aria-labelledby="next-step-title"
      className="bg-white border border-slate-200 rounded-xl p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4"
    >
      <div className="min-w-0">
        <div className="text-xs font-medium text-slate-500">{done ? "Status" : "Next step"}</div>
        <h2 id="next-step-title" className="mt-0.5 text-lg font-semibold text-slate-900 flex items-center gap-2">
          {done && <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0" aria-hidden="true" />}
          {title}
        </h2>
        <p className="mt-1 text-sm text-slate-600">{text}</p>
      </div>
      <div className="shrink-0 flex flex-wrap items-center gap-3">
        {secondaryHref && secondaryLabel && (
          <a
            href={secondaryHref}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center justify-center gap-2 h-11 px-5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-800 text-base transition-colors"
          >
            <Printer className="w-5 h-5 text-slate-500" aria-hidden="true" />
            {secondaryLabel}
          </a>
        )}
        {actionLabel && onAction && (
          <button
            type="button"
            onClick={onAction}
            disabled={actionDisabled}
            className="shrink-0 inline-flex items-center justify-center gap-2 h-11 px-5 rounded-lg bg-blue-700 hover:bg-blue-800 text-white text-base font-medium transition-colors disabled:opacity-60 disabled:cursor-not-allowed"
          >
            {actionIcon}
            {actionLabel}
          </button>
        )}
      </div>
    </section>
  );
}
