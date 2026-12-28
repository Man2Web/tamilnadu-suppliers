import store from "@/lib/db/store";
import modulesStore from "@/lib/db/modulesStore";
if (!String(process.env.DATABASE_URL).endsWith("/tns_fix_settings")) process.exit(2);
let fails = 0;
const check = (n: string, ok: boolean, x = "") => { if (!ok) fails++; console.log(`${ok ? "PASS" : "FAIL"} ${n} ${x}`); };
const sum = (p: any) => p.availableQuantity + p.rentedQuantity + p.damagedQuantity + p.missingQuantity + (p.reservedQuantity || 0) + (p.maintenanceQuantity || 0);
const mk = (name: string, qty: number) => store.createProduct({ name, defaultRentalRate: 10, totalOwnedQuantity: qty, availableQuantity: qty, damagedQuantity: 0, rentedQuantity: 0, missingQuantity: 0, reservedQuantity: 0, maintenanceQuantity: 0, unit: "pcs" } as any) as any;
const get = (id: string) => store.getProduct(id) as any;
const err = async (f: () => Promise<unknown>) => { try { await f(); return ""; } catch (e) { return (e as Error).message; } };
(async () => {
  try {
    const A = await mk("ZZ Count A", 0), B = await mk("ZZ Count B", 50), C = await mk("ZZ Count C", 8);
    let r = await modulesStore.saveStockCount({ counts: [{ productId: A.id, counted: 120 }, { productId: B.id, counted: 45 }, { productId: C.id, counted: 8 }], createdBy: "Test" });
    check("result counts", r.changed === 2 && r.unchanged === 1 && r.added === 120 && r.removed === 5, JSON.stringify(r));
    let a = await get(A.id), b = await get(B.id), c = await get(C.id);
    check("A 0 -> 120 (owned and ready)", a.totalOwnedQuantity === 120 && a.availableQuantity === 120, `${a.totalOwnedQuantity}/${a.availableQuantity}`);
    check("B 50 -> 45", b.totalOwnedQuantity === 45 && b.availableQuantity === 45, `${b.totalOwnedQuantity}/${b.availableQuantity}`);
    check("C unchanged", c.totalOwnedQuantity === 8 && c.availableQuantity === 8);
    check("counts add up", [a, b, c].every((p) => p.totalOwnedQuantity === sum(p)));
    const entries = (await modulesStore.getStockEntries(null)).filter((e: any) => [A.id, B.id, C.id].includes(e.productId));
    check("history: 1 stock in + 1 stock out with note", entries.length === 2 && entries.some((e: any) => e.entryType === "STOCK_IN" && e.quantity === 120) && entries.some((e: any) => e.entryType === "STOCK_OUT" && e.quantity === 5 && String(e.notes).includes("Stock count")), JSON.stringify(entries.map((e: any) => [e.entryType, e.quantity, e.notes])));
    // all or nothing
    let m = await err(() => modulesStore.saveStockCount({ counts: [{ productId: A.id, counted: 10 }, { productId: B.id, counted: 1.5 as any }] }));
    a = await get(A.id);
    check("half piece refused, nothing saved", m.length > 0 && a.availableQuantity === 120, m);
    m = await err(() => modulesStore.saveStockCount({ counts: [{ productId: A.id, counted: 10 }, { productId: "00000000-0000-0000-0000-000000000000", counted: 3 }] }));
    a = await get(A.id);
    check("unknown item refused, nothing saved", m.length > 0 && a.availableQuantity === 120, m);
    m = await err(() => modulesStore.saveStockCount({ counts: [{ productId: A.id, counted: -2 }] }));
    check("negative refused", m.length > 0, m);
    m = await err(() => modulesStore.saveStockCount({ counts: [{ productId: A.id, counted: 5 }, { productId: A.id, counted: 6 }] }));
    check("same item twice refused", m.length > 0, m);
    m = await err(() => modulesStore.saveStockCount({ counts: [] }));
    check("empty refused", m.length > 0, m);
    // count to 0
    r = await modulesStore.saveStockCount({ counts: [{ productId: C.id, counted: 0 }] });
    c = await get(C.id);
    check("C counted 0 -> removed 8", c.availableQuantity === 0 && c.totalOwnedQuantity === 0 && r.removed === 8, `${c.totalOwnedQuantity}/${c.availableQuantity}`);
    // timing for a full godown count
    const all = (await store.getProducts()).slice(0, 500);
    const t0 = Date.now();
    r = await modulesStore.saveStockCount({ counts: all.map((p: any, i: number) => ({ productId: p.id, counted: p.availableQuantity + (i % 3) })) });
    console.log(`500 items saved in ${Date.now() - t0} ms`, JSON.stringify(r));
    const after = await store.getProducts();
    check("all products still add up", after.every((p: any) => p.totalOwnedQuantity === sum(p)));
  } catch (e) { fails++; console.log("ERROR", (e as Error).message, String((e as Error).stack).split("\n").slice(1, 3).join(" | ")); }
  console.log(fails ? `${fails} FAILED` : "ALL PASSED"); process.exit(fails ? 1 : 0);
})();
