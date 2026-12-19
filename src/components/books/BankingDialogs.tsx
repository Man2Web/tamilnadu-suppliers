"use client";

import React, { useState } from "react";
import { Loader2 } from "lucide-react";
import NumberInput from "@/components/ui/NumberInput";
import { enterMovesToNextField } from "@/lib/utils/formKeys";
import { MONEY_METHODS } from "@/lib/books/banking";
import type { MoneyAccount, MoneyEntryType, MoneyMethod } from "@/lib/types/modules";
import { Dialog, dangerBtn, fieldCls, labelCls, primaryBtn, secondaryBtn, todayInIndia } from "./ui";

// Dialogs for the cash and bank screens: add or change an account, move money
// between accounts, and owner / other money in or out.

async function send(url: string, method: string, body?: unknown) {
  const res = await fetch(url, {
    method,
    credentials: "include",
    headers: body ? { "Content-Type": "application/json" } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || "Could not save. Please try again.");
  return data;
}

function ErrorBox({ message }: { message: string | null }) {
  if (!message) return null;
  return (
    <div role="alert" className="sm:col-span-2 rounded-lg bg-rose-50 border border-rose-200 px-4 py-3 text-base text-rose-800">
      {message}
    </div>
  );
}

export function AccountDialog({
  account,
  accounts,
  onClose,
  onSaved,
}: {
  account: MoneyAccount | null;
  accounts: MoneyAccount[];
  onClose: () => void;
  onSaved: (message: string) => void;
}) {
  const [name, setName] = useState(account?.name || "");
  const [kind, setKind] = useState<"CASH" | "BANK">(account?.kind || "BANK");
  const [bankName, setBankName] = useState(account?.bankName || "");
  const [last4, setLast4] = useState(account?.accountLast4 || "");
  const [usedFor, setUsedFor] = useState<MoneyMethod[]>(account?.usedFor || []);
  const [opening, setOpening] = useState<number | "">(account ? account.openingBalance : "");
  const [openingDate, setOpeningDate] = useState(account?.openingDate || todayInIndia());
  const [saving, setSaving] = useState(false);
  const [removing, setRemoving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const ownerOf = (m: MoneyMethod) => accounts.find((a) => a.id !== account?.id && a.isActive && a.usedFor.includes(m));
  const toggle = (m: MoneyMethod) => setUsedFor((prev) => (prev.includes(m) ? prev.filter((x) => x !== m) : [...prev, m]));

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!name.trim()) return setError("Type a name for the account, like Cash in hand or Indian Bank.");
    setSaving(true);
    try {
      const saved = await send(account ? `/api/banking/accounts/${account.id}` : "/api/banking/accounts", account ? "PUT" : "POST", {
        name,
        kind,
        bankName,
        accountLast4: last4,
        usedFor,
        openingBalance: opening === "" ? 0 : Number(opening),
        openingDate,
      });
      onSaved(account ? `${saved.name} saved` : `${saved.name} added`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save the account.");
      setSaving(false);
    }
  };

  const switchedOff = Boolean(account && !account.isActive);

  const remove = async () => {
    if (!account) return;
    if (!window.confirm(`Remove ${account.name}? Payments it takes will need another account. An account with money left in it cannot be removed.`)) return;
    setRemoving(true);
    try {
      const res = await send(`/api/banking/accounts/${account.id}`, "DELETE");
      onSaved(res.message || "Account removed");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not remove the account.");
      setRemoving(false);
    }
  };

  return (
    <Dialog
      title={account ? `Edit ${account.name}` : "Add account"}
      labelId="account-form-title"
      onClose={onClose}
      onSubmit={save}
      onKeyDown={enterMovesToNextField}
      footer={
        <>
          {account && (
            <button type="button" onClick={remove} disabled={removing || saving} className={`${dangerBtn} mr-auto`}>
              {removing ? "Removing…" : "Remove account"}
            </button>
          )}
          <button type="button" onClick={onClose} className={secondaryBtn}>
            Cancel
          </button>
          <button type="submit" disabled={saving || removing} className={primaryBtn}>
            {saving && <Loader2 className="w-4 h-4 animate-spin" />}
            {saving ? "Saving…" : "Save account"}
          </button>
        </>
      }
    >
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <div className="sm:col-span-2">
          <span className={labelCls}>Type</span>
          <div className="flex gap-2" role="radiogroup" aria-label="Type">
            {(["CASH", "BANK"] as const).map((k) => (
              <label
                key={k}
                className={`h-10 px-4 rounded-lg border text-sm flex items-center cursor-pointer focus-within:ring-2 focus-within:ring-blue-300 ${
                  kind === k ? "bg-blue-50 border-blue-600 text-blue-800 font-medium" : "bg-white border-slate-300 text-slate-700 hover:bg-slate-50"
                }`}
              >
                <input type="radio" name="account-kind" className="sr-only" checked={kind === k} onChange={() => setKind(k)} />
                {k === "CASH" ? "Cash" : "Bank"}
              </label>
            ))}
          </div>
        </div>
        <div className="sm:col-span-2">
          <label className={labelCls} htmlFor="acc-name">
            Account name
          </label>
          <input id="acc-name" autoFocus value={name} maxLength={100} onChange={(e) => setName(e.target.value)} placeholder={kind === "CASH" ? "e.g. Cash in hand" : "e.g. Indian Bank current account"} className={fieldCls} />
        </div>
        {kind === "BANK" && (
          <>
            <div>
              <label className={labelCls} htmlFor="acc-bank">
                Bank name <span className="font-normal text-slate-500">(if any)</span>
              </label>
              <input id="acc-bank" value={bankName} maxLength={100} onChange={(e) => setBankName(e.target.value)} className={fieldCls} />
            </div>
            <div>
              <label className={labelCls} htmlFor="acc-last4">
                Last 4 digits of account no.
              </label>
              <input
                id="acc-last4"
                inputMode="numeric"
                value={last4}
                maxLength={4}
                onChange={(e) => setLast4(e.target.value.replace(/\D/g, "").slice(0, 4))}
                placeholder="e.g. 4321"
                className={`${fieldCls} tabular-nums`}
              />
            </div>
          </>
        )}
        <div>
          <label className={labelCls} htmlFor="acc-opening">
            Opening balance (₹) <span className="font-normal text-slate-500">(money in it when that day started, before that day&apos;s payments)</span>
          </label>
          <NumberInput
            id="acc-opening"
            min="-100000000"
            step="0.01"
            value={opening}
            placeholder="0.00"
            onChange={(e) => setOpening(e.target.value === "" ? "" : Number(e.target.value) || 0)}
            className={`${fieldCls} tabular-nums`}
          />
        </div>
        <div>
          <label className={labelCls} htmlFor="acc-date">
            Start date
          </label>
          <input id="acc-date" type="date" value={openingDate} max={todayInIndia()} onChange={(e) => setOpeningDate(e.target.value)} className={fieldCls} />
        </div>
        <p className="sm:col-span-2 -mt-2 text-sm text-slate-500">
          Count the cash or check the passbook for the start of that day. Money before the start date is not counted.
        </p>
        <div className="sm:col-span-2">
          <span className={labelCls}>Payments that come into this account</span>
          {switchedOff ? (
            <p className="text-sm text-slate-600">This account is switched off, so it does not take any payments.</p>
          ) : (
            <>
              <div className="flex flex-wrap gap-2">
                {MONEY_METHODS.map((m) => {
                  const on = usedFor.includes(m.key);
                  const other = ownerOf(m.key);
                  return (
                    <label
                      key={m.key}
                      className={`h-10 px-3 rounded-lg border text-sm flex items-center gap-2 cursor-pointer focus-within:ring-2 focus-within:ring-blue-300 ${
                        on ? "bg-blue-50 border-blue-600 text-blue-800 font-medium" : "bg-white border-slate-300 text-slate-700 hover:bg-slate-50"
                      }`}
                      title={other && !on ? `Now goes to ${other.name}` : undefined}
                    >
                      <input type="checkbox" className="w-4 h-4 accent-blue-700" checked={on} onChange={() => toggle(m.key)} />
                      {m.label}
                    </label>
                  );
                })}
              </div>
              <p className="mt-2 text-sm text-slate-500">
                Each payment type goes to one account. From now on, payments of this type come into this account. Past payments stay where they are.
              </p>
              <p className="mt-1 text-sm text-slate-500">
                Customer card payments are saved as Online. Card is for shop spending paid by card. If no account takes Online or Card, they go to the Bank transfer account.
              </p>
            </>
          )}
        </div>
        <ErrorBox message={error} />
      </div>
    </Dialog>
  );
}

const ENTRY_CHOICES: Array<{ key: Exclude<MoneyEntryType, "TRANSFER">; label: string; hint: string }> = [
  { key: "OWNER_IN", label: "Owner put money in", hint: "Your own money added to the business" },
  { key: "OWNER_OUT", label: "Owner took money out", hint: "Money taken for home or personal use" },
  { key: "OTHER_IN", label: "Loan or other income in", hint: "Loan received, interest, scrap sale" },
  { key: "OTHER_OUT", label: "Loan repaid or other money out", hint: "Loan paid back, anything else going out" },
];

export function MoneyEntryDialog({
  mode,
  accounts,
  defaultAccountId,
  onClose,
  onSaved,
}: {
  mode: "move" | "in-out";
  accounts: MoneyAccount[];
  defaultAccountId?: string;
  onClose: () => void;
  onSaved: (message: string) => void;
}) {
  const active = accounts.filter((a) => a.isActive);
  // A switched-off account with money left in it can still send that money to another account.
  const fromChoices = accounts.filter((a) => a.isActive || a.id === defaultAccountId);
  const cash = active.find((a) => a.kind === "CASH");
  const bank = active.find((a) => a.kind === "BANK");
  const [type, setType] = useState<MoneyEntryType>(mode === "move" ? "TRANSFER" : "OWNER_IN");
  const [fromId, setFromId] = useState(defaultAccountId || cash?.id || active[0]?.id || "");
  const [toId, setToId] = useState(mode === "move" ? (bank?.id !== (defaultAccountId || cash?.id) ? bank?.id : cash?.id) || "" : defaultAccountId || cash?.id || "");
  const [amount, setAmount] = useState<number | "">("");
  const [date, setDate] = useState(todayInIndia());
  const [notes, setNotes] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const isIn = type === "OWNER_IN" || type === "OTHER_IN";
  const isOut = type === "OWNER_OUT" || type === "OTHER_OUT";

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (amount === "" || Number(amount) <= 0) return setError("Type the amount.");
    setSaving(true);
    try {
      const saved = await send("/api/banking/entries", "POST", {
        entryType: type,
        amount: Number(amount),
        entryDate: date,
        fromAccountId: isIn ? null : fromId,
        toAccountId: isOut ? null : toId,
        notes,
      });
      onSaved(`${saved.entryNumber} saved`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save the entry.");
      setSaving(false);
    }
  };

  const accountSelect = (id: string, value: string, onChange: (v: string) => void, label: string, choices: MoneyAccount[] = active) => (
    <div>
      <label className={labelCls} htmlFor={id}>
        {label}
      </label>
      <select id={id} value={value} onChange={(e) => onChange(e.target.value)} className={fieldCls}>
        <option value="">Choose…</option>
        {choices.map((a) => (
          <option key={a.id} value={a.id}>
            {a.name}
            {a.isActive ? "" : " (switched off)"}
          </option>
        ))}
      </select>
    </div>
  );

  return (
    <Dialog
      title={mode === "move" ? "Move money between accounts" : "Money in or out"}
      labelId="entry-form-title"
      onClose={onClose}
      onSubmit={save}
      onKeyDown={enterMovesToNextField}
      footer={
        <>
          <button type="button" onClick={onClose} className={secondaryBtn}>
            Cancel
          </button>
          <button type="submit" disabled={saving} className={primaryBtn}>
            {saving && <Loader2 className="w-4 h-4 animate-spin" />}
            {saving ? "Saving…" : "Save"}
          </button>
        </>
      }
    >
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        {mode === "in-out" && (
          <p className="sm:col-span-2 rounded-lg bg-slate-50 border border-slate-200 px-3 py-2 text-sm text-slate-600">
            Shop spending → Expenses. Paying a vendor → Payments made. Customer money → open the bill and take payment.
          </p>
        )}
        {mode === "in-out" && (
          <div className="sm:col-span-2 grid grid-cols-1 sm:grid-cols-2 gap-2" role="radiogroup" aria-label="What happened">
            {ENTRY_CHOICES.map((c) => (
              <label
                key={c.key}
                className={`rounded-lg border px-3 py-2.5 cursor-pointer focus-within:ring-2 focus-within:ring-blue-300 ${
                  type === c.key ? "bg-blue-50 border-blue-600" : "bg-white border-slate-300 hover:bg-slate-50"
                }`}
              >
                <input type="radio" name="entry-type" className="sr-only" checked={type === c.key} onChange={() => setType(c.key)} />
                <span className={`block text-sm ${type === c.key ? "text-blue-800 font-medium" : "text-slate-800"}`}>{c.label}</span>
                <span className="block text-xs text-slate-500">{c.hint}</span>
              </label>
            ))}
          </div>
        )}
        {mode === "move" && (
          <>
            {accountSelect("entry-from", fromId, setFromId, "From", fromChoices)}
            {accountSelect("entry-to", toId, setToId, "To")}
          </>
        )}
        {mode === "in-out" && isIn && accountSelect("entry-to", toId, setToId, "Into which account")}
        {mode === "in-out" && isOut && accountSelect("entry-from", fromId, setFromId, "Out of which account", fromChoices)}
        <div>
          <label className={labelCls} htmlFor="entry-amount">
            Amount (₹)
          </label>
          <NumberInput
            id="entry-amount"
            autoFocus
            min="0"
            step="0.01"
            value={amount}
            placeholder="0.00"
            onChange={(e) => setAmount(e.target.value === "" ? "" : Math.max(0, Number(e.target.value) || 0))}
            className={`${fieldCls} tabular-nums`}
          />
        </div>
        <div>
          <label className={labelCls} htmlFor="entry-date">
            Date
          </label>
          <input id="entry-date" type="date" value={date} max={todayInIndia()} onChange={(e) => setDate(e.target.value)} className={fieldCls} />
        </div>
        <div className="sm:col-span-2">
          <label className={labelCls} htmlFor="entry-notes">
            Note <span className="font-normal text-slate-500">(if any)</span>
          </label>
          <input
            id="entry-notes"
            value={notes}
            maxLength={500}
            onChange={(e) => setNotes(e.target.value)}
            placeholder={mode === "move" ? "e.g. Cash deposited in bank" : ""}
            className={fieldCls}
          />
        </div>
        <ErrorBox message={error} />
      </div>
    </Dialog>
  );
}
