import store from "@/lib/db/store";
import modulesStore from "@/lib/db/modulesStore";
if (!String(process.env.DATABASE_URL).endsWith("/tns_fix_bills")) { console.log("REFUSING"); process.exit(2); }
let fails = 0;
const check = (n: string, ok: boolean, x = "") => { if (!ok) fails++; console.log(`${ok ? "PASS" : "FAIL"} ${n} ${x}`); };
const sum = (p: any) => p.availableQuantity + p.rentedQuantity + p.damagedQuantity + p.missingQuantity + (p.reservedQuantity || 0) + (p.maintenanceQuantity || 0);
(async () => {
  try {
    const all = await store.getProducts();
    const p0: any = all.find((p: any) => p.damagedQuantity >= 2 && p.totalOwnedQuantity === sum(p));
    console.log("product", p0.name, "owned", p0.totalOwnedQuantity, "avail", p0.availableQuantity, "damaged", p0.damagedQuantity, "rented", p0.rentedQuantity);
    // Repaired: damaged -> ready
    await modulesStore.createStockEntry({ productId: p0.id, entryType: "REPAIRED", quantity: 1, notes: "test", createdBy: "Test" } as any);
    let p = (await store.getProduct(p0.id)) as any;
    check("repaired: damaged down 1, available up 1, owned same", p.damagedQuantity === p0.damagedQuantity - 1 && p.availableQuantity === p0.availableQuantity + 1 && p.totalOwnedQuantity === p0.totalOwnedQuantity);
    // Scrap damaged: owned down, damaged down
    await modulesStore.createStockEntry({ productId: p0.id, entryType: "SCRAP_DAMAGED", quantity: 1, notes: "test", createdBy: "Test" } as any);
    p = await store.getProduct(p0.id);
    check("scrap: damaged down, owned down", p.damagedQuantity === p0.damagedQuantity - 2 && p.totalOwnedQuantity === p0.totalOwnedQuantity - 1, `${p.damagedQuantity}/${p.totalOwnedQuantity}`);
    check("counts still add up", p.totalOwnedQuantity === sum(p), `${p.totalOwnedQuantity} vs ${sum(p)}`);
    let tooMany = "";
    try { await modulesStore.createStockEntry({ productId: p0.id, entryType: "REPAIRED", quantity: 9999, notes: "t", createdBy: "T" } as any); } catch (e) { tooMany = (e as Error).message; }
    check("cannot repair more than damaged", /damaged/i.test(tooMany), tooMany);
    // Stock in
    await modulesStore.createStockEntry({ productId: p0.id, entryType: "STOCK_IN", quantity: 5, notes: "test", createdBy: "Test" } as any);
    const p2: any = await store.getProduct(p0.id);
    check("stock in: owned and available up 5", p2.totalOwnedQuantity === p.totalOwnedQuantity + 5 && p2.availableQuantity === p.availableQuantity + 5);
    // Product edit: rename only keeps stock; owned change recalculates available
    await store.updateProductDetails(p0.id, { name: p0.name + " X", availableQuantity: 99999, rentedQuantity: 0 } as any, "Test");
    const p3: any = await store.getProduct(p0.id);
    check("edit: rename does not touch stock counts", p3.availableQuantity === p2.availableQuantity && p3.rentedQuantity === p2.rentedQuantity && p3.name.endsWith(" X"));
    // (Commit 71a7af7 "one way to change stock": the item edit no longer changes stock; it must refuse)
    let ownedEdit = "";
    try { await store.updateProductDetails(p0.id, { totalOwnedQuantity: p3.totalOwnedQuantity + 3 } as any, "Test"); } catch (e) { ownedEdit = (e as Error).message; }
    const p4: any = await store.getProduct(p0.id);
    check("edit: owned change refused, stock unchanged", /Stock count or Stock entry/i.test(ownedEdit) && p4.totalOwnedQuantity === p3.totalOwnedQuantity && p4.totalOwnedQuantity === sum(p4), ownedEdit);
    let tooLow = "";
    try { await store.updateProductDetails(p0.id, { totalOwnedQuantity: 0 } as any, "Test"); } catch (e) { tooLow = (e as Error).message; }
    check("edit: owned below pieces out is refused", p4.rentedQuantity + p4.damagedQuantity + p4.missingQuantity === 0 || tooLow.length > 0, tooLow);
    const entries = await modulesStore.getStockEntries?.();
    if (entries) check("history shows the repaired entry", (entries as any[]).some((e: any) => e.productId === p0.id && e.entryType === "REPAIRED"));
  } catch (e) { fails++; console.log("ERROR", (e as Error).message, String((e as Error).stack).split("\n").slice(1, 4).join(" | ")); }
  console.log(fails ? `${fails} FAILED` : "ALL PASSED");
  process.exit(fails ? 1 : 0);
})();
