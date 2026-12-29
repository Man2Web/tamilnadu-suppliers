"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { PackageCheck, Phone, Truck } from "lucide-react";
import { formatDate, formatTime12 } from "@/components/makebill/shared";
import type { DeliveryAlert, ReturnDue } from "@/app/api/alerts/route";

// The day's work in the godown: goods to send, and goods that must come back. Home shows the first few,
// "Goods out and back" shows all of them.

interface Work {
  alerts: DeliveryAlert[];
  returns: ReturnDue[];
}

/** Loads the work for today, late, and the next `days` days. */
export function useGoodsWork(days: number, enabled = true) {
  const [state, setState] = useState<{ days: number; work: Work | null; error: string | null }>({ days: -1, work: null, error: null });
  const [again, setAgain] = useState(0);
  useEffect(() => {
    if (!enabled) return;
    let on = true;
    fetch(`/api/alerts?days=${days}`, { credentials: "include" })
      .then(async (res) => {
        const data = await res.json().catch(() => null);
        if (!res.ok || !data) throw new Error(data?.error || "Could not load the goods list. Check the internet and try again.");
        if (on) setState({ days, work: { alerts: data.alerts || [], returns: data.returns || [] }, error: null });
      })
      .catch((e: Error) => on && setState({ days, work: null, error: e.message }));
    return () => {
      on = false;
    };
  }, [days, enabled, again]);
  const ready = state.days === days;
  return { work: ready ? state.work : null, error: ready ? state.error : null, retry: () => setAgain((n) => n + 1) };
}

const dayWords = (n: number, date: string) => (n < 0 ? `${-n} ${n === -1 ? "day" : "days"} late` : n === 0 ? "Today" : n === 1 ? "Tomorrow" : formatDate(date));
const dayTone = (n: number) => (n < 0 ? "text-rose-700" : n === 0 ? "text-amber-800" : "text-slate-900");
const pieces = (n: number) => `${n.toLocaleString("en-IN")} ${n === 1 ? "piece" : "pieces"}`;
const actCls = "inline-flex items-center h-10 px-4 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-base font-medium text-slate-900 whitespace-nowrap";

function Row({ day, time, tone, name, href, place, phone, line, action }: { day: string; time?: string; tone: string; name: string; href: string; place: string; phone?: string | null; line: React.ReactNode; action: React.ReactNode }) {
  return (
    <li data-row className="px-4 py-3 flex flex-wrap items-start gap-x-4 gap-y-2">
      <div className={`w-26 shrink-0 text-base font-semibold ${tone}`}>
        {day}
        {time && <div className="text-sm font-normal text-slate-600">{time}</div>}
      </div>
      <div className="min-w-0 flex-1 basis-40 text-base">
        <Link href={href} className="font-semibold text-slate-900 hover:underline">{name}</Link>
        {place && <div className="text-slate-700">{place}</div>}
        <div className="flex flex-wrap items-center gap-x-3 text-sm text-slate-600">
          <span>{line}</span>
          {phone && (
            <a href={`tel:${phone}`} className="inline-flex items-center gap-1 text-slate-700 tabular-nums">
              <Phone className="w-3.5 h-3.5" aria-hidden="true" />
              {phone}
            </a>
          )}
        </div>
      </div>
      <div className="shrink-0 max-sm:w-full max-sm:pl-0">{action}</div>
    </li>
  );
}

function Box({ title, count, icon, empty, more, children }: { title: string; count: number; icon: React.ReactNode; empty: string; more?: React.ReactNode; children: React.ReactNode }) {
  return (
    <section aria-label={title} className="bg-white border border-slate-200 rounded-xl min-w-0">
      <div className="flex items-center gap-2 px-4 py-3 border-b border-slate-200">
        {icon}
        <h2 className="text-base font-semibold text-slate-900">{title}</h2>
        <span className="text-base text-slate-600 tabular-nums">{count || ""}</span>
        <span className="ml-auto">{more}</span>
      </div>
      {count === 0 ? <p className="px-4 py-6 text-base text-slate-600">{empty}</p> : <ul className="divide-y divide-slate-100">{children}</ul>}
    </section>
  );
}

/** Two boxes: goods to send, goods to come back. `limit` shows only the first few, with a link to all. */
export default function GoodsWork({ work, limit, when }: { work: Work; limit?: number; when: string }) {
  const send = limit ? work.alerts.slice(0, limit) : work.alerts;
  const back = limit ? work.returns.slice(0, limit) : work.returns;
  const all = (n: number) =>
    limit ? (
      <Link href="/alerts" className="text-base font-medium text-blue-700 hover:underline">
        {n > limit ? `See all ${n}` : "See all days"}
      </Link>
    ) : undefined;
  return (
    <div className="grid grid-cols-1 xl:grid-cols-2 gap-4 items-start">
      <Box title="Goods to send" count={work.alerts.length} icon={<Truck className="w-5 h-5 text-slate-700" strokeWidth={1.75} aria-hidden="true" />} empty={`No goods to send ${when}.`} more={all(work.alerts.length)}>
        {send.map((a) => (
          <Row
            key={`${a.kind}-${a.id}`}
            day={dayWords(a.daysAway, a.deliveryDate)}
            time={a.deliveryTime ? formatTime12(a.deliveryTime) : undefined}
            tone={dayTone(a.daysAway)}
            name={a.customerName}
            href={a.href}
            place={[a.placeOfSupply, a.eventName].filter(Boolean).join(" · ")}
            phone={a.customerPhone}
            line={`${a.number}${a.pieces > 0 ? ` · ${pieces(a.pieces)}` : ""}${a.kind === "ORDER" ? " · bill not made yet" : ""}`}
            action={
              a.kind === "ORDER" ? (
                <Link href={`${a.href}?make=1`} className={actCls}>Make bill</Link>
              ) : (
                <Link href={a.href} className={actCls}>Send goods</Link>
              )
            }
          />
        ))}
      </Box>
      <Box title="Goods to come back" count={work.returns.length} icon={<PackageCheck className="w-5 h-5 text-slate-700" strokeWidth={1.75} aria-hidden="true" />} empty={`No goods are due back ${when}.`} more={all(work.returns.length)}>
        {back.map((r) => (
          <Row
            key={r.id}
            day={dayWords(r.daysAway, r.backBy)}
            tone={dayTone(r.daysAway)}
            name={r.customerName}
            href={`/bills/${r.id}`}
            place={[r.placeOfSupply, r.eventName].filter(Boolean).join(" · ")}
            phone={r.customerPhone}
            line={`${r.number} · ${pieces(r.piecesOut)} out`}
            action={<Link href={r.href} className={actCls}>Goods came back</Link>}
          />
        ))}
      </Box>
    </div>
  );
}
