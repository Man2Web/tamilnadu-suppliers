import { NextResponse } from "next/server";
import booksStore from "@/lib/db/booksStore";
import { requireOwnerOrAdmin } from "@/lib/books/guard";
import { friendlyApiError } from "@/lib/db/friendlyError";
import { summarizeAccounts, unassigned } from "@/lib/books/banking";
import { todayInIndia } from "@/lib/books/dashboard";

// Cash and bank overview: every account with its balance, money no account
// takes, and the latest entries across all accounts.
export async function GET(req: Request) {
  const { denied } = await requireOwnerOrAdmin(req);
  if (denied) return denied;
  try {
    const today = todayInIndia();
    const { accounts, lines } = await booksStore.getBankingData();
    const names = Object.fromEntries(accounts.map((a) => [a.id, a.name]));
    const counted = lines.filter((l) => {
      const acc = accounts.find((a) => a.id === l.accountId);
      return acc && l.date >= String(acc.openingDate).slice(0, 10);
    });
    const recent = counted
      .slice(-15)
      .reverse()
      .map((l) => ({ ...l, accountName: l.accountId ? names[l.accountId] || "" : "" }));
    return NextResponse.json(
      { today, accounts: summarizeAccounts(accounts, lines, today), unassigned: unassigned(lines), recent },
      { headers: { "Cache-Control": "private, no-store" } }
    );
  } catch (err) {
    return NextResponse.json({ error: friendlyApiError(err, "Could not load cash and bank.") }, { status: 500 });
  }
}
