import store from "@/lib/db/store";
import modulesStore from "@/lib/db/modulesStore";
import { addOpeningStock, refuseStockChange } from "@/lib/inventory/productStock";
if (!String(process.env.DATABASE_URL).endsWith("/tns_fix_settings")) process.exit(2);
let fails = 0;
const check = (n: string, ok: boolean, x = "") => { if (!ok) fails++; console.log(`${ok ? "PASS" : "FAIL"} ${n} ${x}`); };
const sum = (p: any) => p.availableQuantity + p.rentedQuantity + p.damagedQuantity + p.missingQuantity + (p.reservedQuantity || 0) + (p.maintenanceQuantity || 0);
const err = async (f: () => Promise<unknown>) => { try { await f(); return ""; } catch (e) { return (e as Error).message; } };
(async () => {
  try {
    // New item with opening stock, as Products > Add now does
    const p: any = await store.createProduct({ name: "ZZ One Way", defaultRentalRate: 10, totalOwnedQuantity: 0, availableQuantity: 0, damagedQuantity: 0, rentedQuantity: 0, missingQuantity: 0, reservedQuantity: 0, maintenanceQuantity: 0, unit: "pcs" } as any);
    await addOpeningStock(p.id, 20, 2, "Test");
    let x: any = await store.getProduct(p.id);
    check("new item: owned 20, godown 18, damaged 2", x.totalOwnedQuantity === 20 && x.availableQuantity === 18 && x.damagedQuantity === 2, `${x.totalOwnedQuantity}/${x.availableQuantity}/${x.damagedQuantity}`);
    let hist = (await modulesStore.getStockEntries(p.id)) as any[];
    check("new item: both show in stock history", hist.length === 2 && hist.some((e) => e.entryType === "STOCK_IN" && e.quantity === 20) && hist.some((e) => e.entryType === "MARK_DAMAGED" && e.quantity === 2), JSON.stringify(hist.map((e) => [e.entryType, e.quantity])));
    // Found damaged in Stock entry
    await modulesStore.createStockEntry({ productId: p.id, entryType: "MARK_DAMAGED", quantity: 3, notes: "Broken leg", createdBy: "Test" });
    x = await store.getProduct(p.id);
    check("found damaged 3: godown 15, damaged 5, owned 20", x.availableQuantity === 15 && x.damagedQuantity === 5 && x.totalOwnedQuantity === 20, `${x.totalOwnedQuantity}/${x.availableQuantity}/${x.damagedQuantity}`);
    check("counts add up", x.totalOwnedQuantity === sum(x));
    const m = await err(() => modulesStore.createStockEntry({ productId: p.id, entryType: "MARK_DAMAGED", quantity: 99, createdBy: "Test" }));
    check("cannot mark more than in godown", m.length > 0, m);
    await modulesStore.createStockEntry({ productId: p.id, entryType: "REPAIRED", quantity: 5, createdBy: "Test" });
    x = await store.getProduct(p.id);
    check("repaired 5: back to godown 20, damaged 0", x.availableQuantity === 20 && x.damagedQuantity === 0, `${x.availableQuantity}/${x.damagedQuantity}`);
    hist = (await modulesStore.getStockEntries(p.id)) as any[];
    check("history reads Marked damaged back right", hist.filter((e) => e.entryType === "MARK_DAMAGED").length === 2, JSON.stringify(hist.map((e) => e.entryType)));
    // Product edit trying to change stock
    let r = await refuseStockChange(p.id, { name: "ZZ One Way", totalOwnedQuantity: 50 });
    check("edit changing owned is refused", r?.status === 400, String(r?.status));
    r = await refuseStockChange(p.id, { name: "ZZ One Way", damagedQuantity: 4 });
    check("edit changing damaged is refused", r?.status === 400, String(r?.status));
    const same: Record<string, unknown> = { name: "ZZ Renamed", totalOwnedQuantity: 20, damagedQuantity: 0 };
    r = await refuseStockChange(p.id, same);
    check("edit with unchanged counts goes through, counts dropped", r === null && !("totalOwnedQuantity" in same) && !("damagedQuantity" in same));
    r = await refuseStockChange(p.id, { name: "ZZ Renamed", defaultRentalRate: 12 });
    check("edit of name and rate only goes through", r === null);
    await store.updateProductDetails(p.id, { name: "ZZ Renamed", defaultRentalRate: 12 }, "Test");
    x = await store.getProduct(p.id);
    check("rename keeps stock", x.name === "ZZ Renamed" && x.totalOwnedQuantity === 20 && x.availableQuantity === 20);
    // Opening stock 0 adds no history
    const q: any = await store.createProduct({ name: "ZZ Zero", defaultRentalRate: 1, totalOwnedQuantity: 0, availableQuantity: 0, damagedQuantity: 0, rentedQuantity: 0, missingQuantity: 0, reservedQuantity: 0, maintenanceQuantity: 0, unit: "pcs" } as any);
    await addOpeningStock(q.id, 0, 0, "Test");
    check("item added at 0: no history rows", ((await modulesStore.getStockEntries(q.id)) as any[]).length === 0);
  } catch (e) { fails++; console.log("ERROR", (e as Error).message, String((e as Error).stack).split("\n").slice(1, 3).join(" | ")); }
  console.log(fails ? `${fails} FAILED` : "ALL PASSED"); process.exit(fails ? 1 : 0);
})();
