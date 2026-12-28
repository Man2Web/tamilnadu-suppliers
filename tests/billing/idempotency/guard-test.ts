// Every route that changes data must be wrapped with withRequestKey (one press, one save). No database needed.
import { ALLOWED, savingRoutes, WAITING } from "./routes-list";

const routes = savingRoutes();
const open = routes.filter((r) => !r.wrapped && !ALLOWED.includes(r.route));
const forgotten = open.filter((r) => !WAITING.includes(r.route));
let failed = 0;
const check = (name: string, ok: boolean, extra = "") => {
  if (!ok) failed++;
  console.log(`${ok ? "PASS" : "FAIL"} ${name}${!ok && extra ? ` | ${extra}` : ""}`);
};
check(`the list of saving routes is found (${routes.length})`, routes.length >= 70, String(routes.length));
check(
  `every saving route is protected against a double press (${routes.filter((r) => r.wrapped).length})`,
  forgotten.length === 0,
  `${forgotten.map((r) => r.route).join(", ")}: use export const POST = withRequestKey(async function POST(...) {...}); from "@/lib/idempotency/server"`
);
const wrongly = routes.filter((r) => r.wrapped && ALLOWED.includes(r.route));
check("sign in, sign out and password routes are left alone", wrongly.length === 0, wrongly.map((r) => r.route).join(", "));
for (const w of open.filter((r) => WAITING.includes(r.route))) console.log(`NOTE ${w.route} still has to be wrapped`);
console.log(failed === 0 ? "guard: ALL PASSED" : `guard: ${failed} FAILED`);
process.exit(failed === 0 ? 0 : 1);
