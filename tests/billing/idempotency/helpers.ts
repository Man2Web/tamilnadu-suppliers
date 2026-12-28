// Shared by the "one press, one save" tests. Runs ONLY on the throwaway copy tns_idem.
import { execFileSync } from "node:child_process";
import path from "node:path";

if (!String(process.env.DATABASE_URL).endsWith("/tns_idem")) {
  console.log("REFUSING: not the test copy (tns_idem)");
  process.exit(2);
}
// Sign test cookies with a throwaway secret (never the real one).
process.env.SESSION_SECRET = "idempotency-test-only-secret-0123456789abcdefghijklmnop";

export const ROOT = path.resolve(__dirname, "../../..");
const MIGRATION = path.join(ROOT, "supabase/migrations/20261228_request_keys.sql");

/** SQL as the owner of the local database (the app's own user may not change tables). */
export const asOwner = (...args: string[]) =>
  execFileSync("psql", ["-h", "/tmp", "-d", "tns_idem", "-v", "ON_ERROR_STOP=1", "-qAt", ...args], { encoding: "utf8" }).trim();
/** The new table, on this copy only (safe to run again). */
export const applyMigration = () => asOwner("-f", MIGRATION);

let failed = 0;
let passed = 0;
export const check = (name: string, ok: unknown, extra: unknown = "") => {
  if (ok) passed++;
  else failed++;
  const more = typeof extra === "string" ? extra : JSON.stringify(extra);
  console.log(`${ok ? "PASS" : "FAIL"} ${name}${more && !ok ? ` | ${more}` : ""}`);
};
export const finish = (title: string) => {
  console.log(failed === 0 ? `${title}: ALL PASSED (${passed} checks)` : `${title}: ${failed} FAILED, ${passed} passed`);
  process.exit(failed === 0 ? 0 : 1);
};
export const run = (title: string, main: () => Promise<void>) =>
  main()
    .catch((e) => check("the test itself ran to the end", false, String((e as Error)?.stack || e)))
    .then(() => finish(title));

export const err = async (f: () => Promise<unknown>): Promise<string> => {
  try {
    await f();
    return "";
  } catch (e) {
    return (e as Error).message;
  }
};
/** Runs both at the same moment; "" for the one that worked, its message for the one that was refused. */
export const both = (a: () => Promise<unknown>, b: () => Promise<unknown>) => Promise.all([err(a), err(b)]);

export const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date());
let phone = Number(String(Date.now()).slice(-8));
export const nextPhone = () => "9" + String(++phone).padStart(9, "8").slice(-9);

export const owner = { id: "test", name: "Test Owner", role: "SUPER_ADMIN" };

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Any = any;

export async function load() {
  const store: Any = (await import("@/lib/db/store")).default;
  const modulesStore: Any = (await import("@/lib/db/modulesStore")).default;
  const booksStore: Any = (await import("@/lib/db/booksStore")).default;
  const { getPostgresPool } = await import("@/lib/db/postgresClient");
  const q = async (sql: string, params: unknown[] = []): Promise<Any[]> => (await getPostgresPool().query(sql, params as Any[])).rows;
  const one = async (sql: string, params: unknown[] = []): Promise<number> => Number(Object.values((await q(sql, params))[0])[0]);
  const company = (await store.getCompanies()).find((c: Any) => c.isActive !== false);

  let n = 0;
  const product = async (stock = 100, name = "Idem Item") => {
    const p = await store.createProduct({ name: `${name} ${Date.now()}-${++n}`, defaultRentalRate: 10, totalOwnedQuantity: 0 });
    if (stock > 0) await modulesStore.createStockEntry({ productId: p.id, entryType: "STOCK_IN", quantity: stock, notes: "test", createdBy: "test" });
    return store.getProduct(p.id);
  };
  const billInput = (p: Any, quantity = 10, unitPrice = 100) => ({
    companyId: company.id,
    customerName: "Idem Test",
    customerPhone: nextPhone(),
    rentalStartDate: today,
    rentalEndDate: today,
    documentLines: [{ entryType: "product", productId: p.id, itemName: p.name, quantity, unitPrice }],
  });
  const bill = async (p: Any, quantity = 10, unitPrice = 100) => store.createBill({ ...billInput(p, quantity, unitPrice), actor: owner });
  const quote = async (p: Any, quantity = 10, unitPrice = 100) => store.createQuotation({ ...billInput(p, quantity, unitPrice), actor: owner });
  const send = (b: Any, p: Any, quantity: number) =>
    store.createGatePass({
      companyId: b.companyId, customerId: b.customerId, customerName: b.customerName, destinationBranch: "Main Branch",
      destinationAddress: b.customerAddress, billId: b.id, expectedReturnDate: b.expectedReturnDate, actor: owner,
      items: [{ productId: p.id, itemName: p.name, quantityDispatched: quantity }],
    });
  const returnAll = async (b: Any) => {
    const gps = await store.getGatePassesByBillId(b.id);
    return store.recordBillReturn(
      b.id,
      { returnDate: today, items: gps.flatMap((gp: Any) => gp.items.map((gi: Any) => ({ gatePassItemId: gi.id, productId: gi.productId, itemName: gi.itemName, goodQuantity: gi.quantityDispatched }))) },
      owner
    );
  };
  const pay = async (b: Any, amount: number, extra: Any = {}) =>
    store.recordPayment({ billId: b.id, paymentType: "RENTAL_PAYMENT", amount, paymentMethod: "CASH", paymentDate: today, actor: owner, ...extra });
  /** A bill with its goods back and fully paid, ready for Finish bill. */
  const readyToFinish = async () => {
    const p = await product();
    const b = await bill(p);
    await send(b, p, 10);
    await returnAll(b);
    const now = await store.getBill(b.id);
    if (now.balanceDue > 0) await pay(b, now.balanceDue);
    return { p, b: await store.getBill(b.id) };
  };
  return { store, modulesStore, booksStore, q, one, company, product, billInput, bill, quote, send, returnAll, pay, readyToFinish };
}
export type Kit = Awaited<ReturnType<typeof load>>;
