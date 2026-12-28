// Edit bill: a brand-new item added from the list goes on the bill. Throwaway copy tns_items only.
import store from "@/lib/db/store";
import { createSessionToken, SESSION_COOKIE_NAME } from "@/lib/auth/session";
import * as quickRoute from "@/app/api/products/quick/route";
import * as itemsRoute from "@/app/api/bills/[id]/items/route";
if (!String(process.env.DATABASE_URL).endsWith("/tns_items")) { console.log("REFUSING: not the test copy"); process.exit(2); }
let fails = 0;
const check = (name: string, ok: boolean, extra = "") => { if (!ok) fails++; console.log(`${ok ? "PASS" : "FAIL"} ${name} ${ok ? "" : extra}`); };
const actor = { id: "test", name: "Test Owner", role: "SUPER_ADMIN" };
const today = new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10);
(async () => {
  try {
    const co = (await store.getCompanies()).find((c: any) => c.isActive !== false)!;
    const [pA] = (await store.getProducts()).filter((p: any) => p.isActive !== false && Number(p.availableQuantity) >= 5);
    const bill = await store.createBill({ companyId: co.id, customerName: "Edit New Item", customerPhone: "", rentalStartDate: today, rentalEndDate: today,
      documentLines: [{ entryType: "product", productId: pA.id, itemName: pA.name, quantity: 2, unitPrice: 10 }], actor });
    const owner = (await store.getUsers()).find((u: any) => u.role === "SUPER_ADMIN" && u.status === "ACTIVE")!;
    const sess = await store.createSession(owner.id, "test", "127.0.0.1");
    const cookie = `${SESSION_COOKIE_NAME}=${encodeURIComponent(await createSessionToken(owner as any, sess.id))}`;
    const call = async (mod: any, method: string, url: string, body: any, params?: any) => {
      const req = new Request(`http://localhost${url}`, { method, headers: { cookie, "content-type": "application/json" }, body: JSON.stringify(body) });
      const res: Response = await (params ? mod[method](req, { params: Promise.resolve(params) }) : mod[method](req));
      return { status: res.status, data: await res.json().catch(() => null) };
    };
    const name = `Gold Chair Cover ${Date.now() % 100000}`;
    const q = await call(quickRoute, "POST", "/api/products/quick", { name, sizeSpec: "", rate: 25, quantity: 40 });
    check("new item saved", (q.status === 200 || q.status === 201) && q.data?.product?.id, JSON.stringify(q));
    const pid = q.data.product.id;
    const b0 = (await store.getBill(bill.id))!;
    const kept = b0.documentLines!.filter((l: any) => l.entryType !== "note").map((l: any) => ({ id: l.id, quantity: l.quantity, unitPrice: l.unitPrice, days: l.days }));
    const r = await call(itemsRoute, "POST", `/api/bills/${bill.id}/items`, { lines: [...kept, { productId: pid, quantity: 6, unitPrice: 25, days: 1 }] }, { id: bill.id });
    check("Edit bill saves with the new item", r.status === 200, JSON.stringify(r).slice(0, 300));
    const b1 = (await store.getBill(bill.id))!;
    const nl = b1.documentLines!.find((l: any) => l.productId === pid);
    check("new item on the bill with its amount", Boolean(nl) && nl!.itemName === name && Number(nl!.amount) === 150, JSON.stringify(nl));
    const again = await call(quickRoute, "POST", "/api/products/quick", { name: name.toLowerCase(), sizeSpec: "", rate: 99, quantity: 5 });
    check("same name again: the saved item is given back, not a second one", (again.status === 200 || again.status === 201) && again.data?.existing === true && again.data?.product?.id === pid, JSON.stringify(again));
  } catch (e) { fails++; console.log("FAIL crashed", (e as Error).stack); }
  console.log(fails ? `${fails} FAILED` : "ALL PASSED");
  process.exit(fails ? 1 : 0);
})();
