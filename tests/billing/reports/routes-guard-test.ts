// The four report APIs: no sign-in -> 401, billing staff -> 403, owner -> 200 (and the GST Excel file). Throwaway copy tns_reports only.
import { NextRequest } from "next/server.js";
import store from "@/lib/db/store";
import { SESSION_COOKIE_NAME, createSessionToken } from "@/lib/auth/session";
import * as XLSX from "xlsx";

if (!String(process.env.DATABASE_URL).endsWith("/tns_reports")) {
  console.log("REFUSING: not the test copy");
  process.exit(2);
}

const base = "@/app/api/reports";
let fails = 0;
const check = (name: string, ok: boolean, extra = "") => {
  if (!ok) fails++;
  console.log(`${ok ? "PASS" : "FAIL"} ${name}${extra ? ` ${extra}` : ""}`);
};

async function cookieFor(role: "SUPER_ADMIN" | "BILLING") {
  const sb = (store as any).supabase;
  let user = (await store.getUsers()).find((u: any) => u.role === role && u.status === "ACTIVE");
  if (!user) {
    const { data, error } = await sb
      .from("users")
      .insert({ email: `report-test-${Date.now()}@example.test`, password_hash: "x", name: "Report Test Billing", role, status: "ACTIVE", permissions: ["bills:view", "dashboard:view"] })
      .select()
      .single();
    if (error) throw new Error(JSON.stringify(error));
    user = (await store.getUser(data.id))!;
  }
  const session = await store.createSession(user.id, "report-test", "127.0.0.1");
  return `${SESSION_COOKIE_NAME}=${encodeURIComponent(await createSessionToken(user, session.id))}`;
}

(async () => {
  try {
    const owner = await cookieFor("SUPER_ADMIN");
    const billing = await cookieFor("BILLING");
    const call = async (name: string, query = "", cookie?: string) => {
      const mod = await import(`${base}/${name}/route.ts`);
      return mod.GET(new NextRequest(`http://localhost/api/reports/${name}${query}`, { headers: cookie ? { cookie } : {} })) as Promise<Response>;
    };
    for (const name of ["gst", "profit-loss", "balance-sheet", "tds"]) {
      const none = await call(name);
      check(`${name}: no sign-in -> 401`, none.status === 401, String(none.status));
      const staff = await call(name, "", billing);
      check(`${name}: billing staff -> 403`, staff.status === 403, String(staff.status));
      const ok = await call(name, "", owner);
      const body = await ok.json().catch(() => ({}));
      check(`${name}: owner -> 200`, ok.status === 200 && !body.error, `${ok.status} ${body.error || ""}`);
    }
    const bad = await call("gst", "?month=2026-13", owner);
    check("gst: wrong month -> 400", bad.status === 400);
    const future = await call("balance-sheet", "?date=2099-01-01", owner);
    check("balance-sheet: future date -> 400", future.status === 400);
    const pl = await call("profit-loss", "?month=2026-12", owner);
    const plBody = await pl.json();
    check("profit-loss: one month", pl.status === 200 && plBody.period?.label === "December 2026", plBody.period?.label);
    const xlsx = await call("gst", "?format=xlsx", owner);
    const buf = Buffer.from(await xlsx.arrayBuffer());
    check("gst Excel: file type", /spreadsheetml/.test(xlsx.headers.get("content-type") || ""));
    check("gst Excel: downloads as a file", /attachment; filename="GST-report-.+\.xlsx"/.test(xlsx.headers.get("content-disposition") || ""), xlsx.headers.get("content-disposition") || "");
    check("gst Excel: opens", XLSX.read(buf, { type: "buffer" }).SheetNames.length === 6);
    console.log(fails === 0 ? "ALL PASSED" : `${fails} FAILED`);
    process.exit(fails === 0 ? 0 : 1);
  } catch (e) {
    console.error("CRASH", e);
    process.exit(1);
  }
})();
