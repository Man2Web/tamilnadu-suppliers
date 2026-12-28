// Full rental, start to finish, on the throwaway copy (tns_e2e).
import store from "@/lib/db/store";
import booksStore from "@/lib/db/booksStore";
import { buildBooksDashboard, todayInIndia } from "@/lib/books/dashboard";
import { invoiceStage } from "@/lib/books/invoiceStatus";
import { applyBillOverdue } from "@/lib/db/mappers";

if (!String(process.env.DATABASE_URL).endsWith("/tns_fix_bills")) { console.log("REFUSING: not the test copy"); process.exit(2); }

let fails = 0;
const check = (name: string, ok: boolean, extra = "") => { if (!ok) fails++; console.log(`${ok ? "PASS" : "FAIL"} ${name} ${extra}`); };
const actor = { id: "test", name: "Test Owner", role: "SUPER_ADMIN" };
const QID = "ba3932e2-ce46-4013-bef0-b7d9a43150ea";
const r2 = (n: number) => Math.round(n * 100) / 100;
const product = async (id: string) => (await store.getProduct(id))! as any;

async function dashboard() {
  const [bills, payments, expenses, payables, banking] = await Promise.all([
    store.getBills(), store.getPayments(), booksStore.getExpenses(), booksStore.getPayables(), booksStore.getBankingData(),
  ]);
  return buildBooksDashboard(bills, payments, { financialYear: "current" } as any, {
    expenses, vendorPayments: payables.payments, purchases: payables.purchases, moneyAccounts: banking.accounts, ledger: banking.lines,
  });
}
const cash = (d: any) => d.cashAndBank.accounts.find((a: any) => a.kind === "CASH")?.balance ?? 0;

(async () => {
  try {
    const today = todayInIndia();
    const d0 = await dashboard();
    const quote = (await store.getQuotation(QID))!;
    const line = quote.branches![0].items.find((i: any) => (i.entryType || "product") !== "note")!;
    const p0 = await product(line.productId!);
    console.log("product", p0.name, "avail", p0.availableQuantity, "rented", p0.rentedQuantity, "damaged", p0.damagedQuantity, "qty on quote", line.quantity);

    // 1. Quote (OK'd) to bill, with an advance taken at billing
    const bill0 = await store.convertQuotationToBill(QID, undefined, { advancePaid: 500, actor });
    const b1 = (await store.getBill(bill0.id))!;
    check("bill total matches the OK'd quote", r2(b1.grandTotal) === r2(quote.grandTotal), `${b1.grandTotal} vs ${quote.grandTotal}`);
    check("advance counted", r2(Number(b1.advancePaid || 0) + Number(b1.amountPaid || 0)) === 500, `adv ${b1.advancePaid} paid ${b1.amountPaid}`);
    check("balance = total - advance", r2(b1.balanceDue) === r2(b1.grandTotal - 500), `${b1.balanceDue}`);
    // The sample quotation has fixed dates, so check against the bill's own due date, not the calendar
    const stageDue = String(b1.expectedReturnDate || b1.rentalEndDate).slice(0, 10);
    const stageDayAfter = new Date(Date.parse(`${stageDue}T00:00:00Z`) + 86400000).toISOString().slice(0, 10);
    check("stage Partly paid up to the due date", invoiceStage(b1, stageDue) === "PARTLY_PAID", invoiceStage(b1, stageDue));
    check("stage Overdue the day after", invoiceStage(b1, stageDayAfter) === "OVERDUE", invoiceStage(b1, stageDayAfter));
    const pAfterBill = await product(line.productId!);
    check("making a bill does not move stock", pAfterBill.availableQuantity === p0.availableQuantity);
    const d1 = await dashboard();
    check("advance shows in cash in hand", r2(cash(d1) - cash(d0)) === 500, `${cash(d0)} -> ${cash(d1)}`);
    check("money to collect grows by the balance", r2(d1.receivables.total - d0.receivables.total) === r2(b1.balanceDue), `${d0.receivables.total} -> ${d1.receivables.total}`);

    // 2. Send goods in two trips (item 10): first trip qty-1, second trip the last one; never more than the bill has
    const qty = Number(line.quantity);
    if (qty < 2) throw new Error("test needs a quote line with at least 2 pieces");
    const gpBase = {
      companyId: b1.companyId, customerId: b1.customerId, customerName: b1.customerName,
      destinationBranch: b1.branches?.[0]?.branchName || "Main Branch", destinationAddress: b1.customerAddress,
      billId: b1.id, expectedReturnDate: b1.expectedReturnDate, actor,
    };
    const one = (q: number) => [{ productId: line.productId, itemName: line.itemName, quantityDispatched: q }];
    let tooMuch = "";
    try { await store.createGatePass({ ...gpBase, items: one(qty + 1) }); } catch (e) { tooMuch = (e as Error).message; }
    check("send: more than the bill has is refused", /at most/i.test(tooMuch), tooMuch);
    let frac = "";
    try { await store.createGatePass({ ...gpBase, items: one(0.5) }); } catch (e) { frac = (e as Error).message; }
    check("send: part of a piece is refused", /whole number/i.test(frac), frac);
    await store.createGatePass({ ...gpBase, items: one(qty - 1) });
    const p1t = await product(line.productId!);
    check("trip 1: available down by trip 1", p1t.availableQuantity === p0.availableQuantity - (qty - 1), `${p0.availableQuantity} -> ${p1t.availableQuantity}`);
    let trip2TooMuch = "";
    try { await store.createGatePass({ ...gpBase, items: one(2) }); } catch (e) { trip2TooMuch = (e as Error).message; }
    check("trip 2: only what is left can go", /at most 1 more/i.test(trip2TooMuch), trip2TooMuch);
    await store.createGatePass({ ...gpBase, items: one(1) });
    let trip3 = "";
    try { await store.createGatePass({ ...gpBase, items: one(1) }); } catch (e) { trip3 = (e as Error).message; }
    check("trip 3: nothing left to send is refused", /already been sent/i.test(trip3), trip3);
    const p2 = await product(line.productId!);
    check("sending goods: available down", p2.availableQuantity === p0.availableQuantity - qty, `${p0.availableQuantity} -> ${p2.availableQuantity}`);
    check("sending goods: rented up", p2.rentedQuantity === p0.rentedQuantity + qty, `${p0.rentedQuantity} -> ${p2.rentedQuantity}`);
    const b2 = (await store.getBill(b1.id))!;
    check("bill shows out on rent", b2.status === "OUT_ON_RENT", b2.status);
    check("bill counts both trips", Number(b2.totalDispatched) === qty, String(b2.totalDispatched));
    const trips = await store.getGatePassesByBillId(b1.id);
    check("two gate passes", trips.length === 2, String(trips.length));
    const tripItem = (n: number) => (trips.find((g: any) => g.items?.[0]?.quantityDispatched === n) || trips[0]).items![0] as any;
    const big = tripItem(qty - 1);
    const small = trips.map((g: any) => g.items![0]).find((i: any) => i.id !== big.id) as any;

    // 3. Goods back (item 1). Checks: whole numbers, date between sending and today, not more than still out
    let fracRet = "";
    try { await store.recordBillReturn(b1.id, { returnDate: today, items: [{ gatePassItemId: big.id, goodQuantity: 0.5 }] }, actor); } catch (e) { fracRet = (e as Error).message; }
    check("return: part of a piece is refused", /whole numbers/i.test(fracRet), fracRet);
    let futureRet = "";
    const tomorrow = new Date(Date.parse(`${today}T00:00:00Z`) + 86400000).toISOString().slice(0, 10);
    try { await store.recordBillReturn(b1.id, { returnDate: tomorrow, items: [{ gatePassItemId: big.id, goodQuantity: 1 }] }, actor); } catch (e) { futureRet = (e as Error).message; }
    check("return: date after today is refused", /after today/i.test(futureRet), futureRet);
    let earlyRet = "";
    try { await store.recordBillReturn(b1.id, { returnDate: "2024-01-01", items: [{ gatePassItemId: big.id, goodQuantity: 1 }] }, actor); } catch (e) { earlyRet = (e as Error).message; }
    check("return: date before goods were sent is refused", /before they were sent/i.test(earlyRet), earlyRet);
    let overRet = "";
    try { await store.recordBillReturn(b1.id, { returnDate: today, items: [{ gatePassItemId: small.id, goodQuantity: 2 }] }, actor); } catch (e) { overRet = (e as Error).message; }
    check("return: more than still out is refused", /only 1 still out/i.test(overRet), overRet);
    let ambiguous = "";
    try { await store.recordBillReturn(b1.id, { returnDate: today, items: [{ productId: line.productId, goodQuantity: 1 }] }, actor); } catch (e) { ambiguous = (e as Error).message; }
    check("return by item on two open trips asks per trip", /more than one trip/i.test(ambiguous), ambiguous);

    // Part back: trip 1 all good; one piece is still out
    await store.recordBillReturn(b1.id, { returnDate: today, items: [{ gatePassItemId: big.id, productId: line.productId, itemName: line.itemName, goodQuantity: qty - 1 }] }, actor);
    const bPart = (await store.getBill(b1.id))!;
    check("part back: one piece still out", Number(bPart.totalDispatched) - Number(bPart.totalReturnedGood) - Number(bPart.totalDamaged) - Number(bPart.totalMissing) === 1, `${bPart.totalDispatched}/${bPart.totalReturnedGood}`);
    check("part back: status part returned", bPart.status === "PARTIALLY_RETURNED", bPart.status);
    let closePart = "";
    try { await store.closeBill(b1.id, { actor }, actor); } catch (e) { closePart = (e as Error).message; }
    check("cannot finish while goods are still out", /still out/i.test(closePart), closePart);

    // Rest back: trip 2 damaged, charged 300 (by item: only one trip is still open now)
    const ret = await store.recordBillReturn(b1.id, {
      returnDate: today, actor,
      items: [{ productId: line.productId, itemName: line.itemName, goodQuantity: 0, damagedQuantity: 1, missingQuantity: 0,
        damageChargeDecision: "CHARGE_CUSTOMER", repairCost: 300, damageNotes: "Leg bent" }],
    }, actor);
    const b3 = ret.bill;
    const p3 = await product(line.productId!);
    check("return: rented back to before", p3.rentedQuantity === p0.rentedQuantity, `${p3.rentedQuantity}`);
    check("return: good ones available again", p3.availableQuantity === p0.availableQuantity - 1, `${p3.availableQuantity}`);
    check("return: damaged one counted", p3.damagedQuantity === p0.damagedQuantity + 1, `${p3.damagedQuantity}`);
    check("damage charge added to bill total", r2(b3.grandTotal) === r2(b1.grandTotal + 300), `${b1.grandTotal} -> ${b3.grandTotal}`);
    check("damage charge added to balance", r2(b3.balanceDue) === r2(b1.balanceDue + 300), `${b1.balanceDue} -> ${b3.balanceDue}`);
    const b3db = (await store.getBill(b1.id))!;
    check("saved bill has the same total", r2(b3db.grandTotal) === r2(b3.grandTotal) && r2(b3db.balanceDue) === r2(b3.balanceDue), `${b3db.grandTotal}/${b3db.balanceDue}`);

    // 3a. Autosave (item 9): only the decision/amount changes; the damage record keeps its id, date and note
    const inc0 = (b3db.incidents || []).find((i: any) => i.type === "DAMAGED")! as any;
    const linesForSave = (b3db.documentLines || []).map((l: any) => ({ ...l, notes: "Line note typed on the bill page" }));
    await store.saveBillWorkspaceChanges(b1.id, { documentLines: linesForSave, incidentDecisions: [{ id: inc0.id, decision: "NO_CHARGE", amount: 0 }] }, actor);
    const bNo = (await store.getBill(b1.id))!;
    const incNo = (bNo.incidents || []).find((i: any) => i.id === inc0.id) as any;
    check("autosave: damage record kept (same id)", Boolean(incNo) && (bNo.incidents || []).length === (b3db.incidents || []).length, String((bNo.incidents || []).length));
    check("autosave: date and note not changed", incNo?.inspectionDate === inc0.inspectionDate && incNo?.description === inc0.description, `${incNo?.inspectionDate}/${incNo?.description}`);
    check("autosave: No charge takes the charge off", r2(bNo.grandTotal) === r2(b1.grandTotal) && incNo?.chargeApprovalStatus === "NO_CHARGE", `${bNo.grandTotal}`);
    await store.saveBillWorkspaceChanges(b1.id, { documentLines: linesForSave, incidentDecisions: [{ id: inc0.id, decision: "ADD_CHARGE", amount: 300 }] }, actor);
    const bYes = (await store.getBill(b1.id))!;
    check("autosave: Charge customer puts it back", r2(bYes.grandTotal) === r2(b3db.grandTotal), `${bYes.grandTotal}`);
    let addLine = "";
    try { await store.saveBillWorkspaceChanges(b1.id, { documentLines: linesForSave.map((l: any) => ({ ...l, id: "x-" + l.id, productId: "not-a-product" })) }, actor); } catch (e) { addLine = (e as Error).message; }
    check("autosave: cannot add or swap items", /cannot be changed here/i.test(addLine), addLine);
    const bQty = (await store.getBill(b1.id))!;
    await store.saveBillWorkspaceChanges(b1.id, { documentLines: (bQty.documentLines || []).map((l: any) => ({ ...l, quantity: 999, unitPrice: 1 })) }, actor);
    const bQty2 = (await store.getBill(b1.id))!;
    check("autosave: quantity and rate cannot be changed", (bQty2.documentLines || []).every((l: any, i: number) => l.quantity === (bQty.documentLines as any)[i].quantity && l.unitPrice === (bQty.documentLines as any)[i].unitPrice), "");

    // 3b. Change bill (item 3): 2 extra days add rent = sum(qty x rate) x 2 (+ GST when the bill has GST)
    const rate = Number(b3db.igstRate || 0) || (Number(b3db.cgstRate || 0) + Number(b3db.sgstRate || 0));
    const rentPerDay = r2((b3db.documentLines || []).filter((l: any) => (l.entryType || "product") !== "note").reduce((s: number, l: any) => s + Number(l.quantity) * Number(l.unitPrice), 0));
    const extraRent = r2(rentPerDay * 2);
    const gstOnExtra = Number(b3db.totalTax || 0) > 0 ? r2(extraRent * rate / 100) : 0;
    console.log("rent per day", rentPerDay, "extra rent", extraRent, "gst", gstOnExtra);
    const prev: any = await store.amendBill(b1.id, { preview: true, additionalRentalDays: 2 }, actor);
    check("amend preview: extra days rent worked out", r2(prev.amendPreview?.extraRent) === extraRent && extraRent > 0, JSON.stringify(prev.amendPreview));
    check("amend preview: new total shown", r2(prev.grandTotal - b3db.grandTotal) === r2(extraRent + gstOnExtra), `${prev.grandTotal}`);
    check("amend preview saves nothing", r2((await store.getBill(b1.id))!.grandTotal) === r2(b3db.grandTotal));
    let typedRent = "";
    try { await store.amendBill(b1.id, { reason: "x", additionalRentalDays: 2, additionalCharges: 200 }, actor); } catch (e) { typedRent = (e as Error).message; }
    check("amend: extra rent cannot be typed by hand", /worked out from the extra days/i.test(typedRent), typedRent);
    let fracDays = "";
    try { await store.amendBill(b1.id, { reason: "x", additionalRentalDays: 1.5 }, actor); } catch (e) { fracDays = (e as Error).message; }
    check("amend: part of a day is refused", /whole number/i.test(fracDays), fracDays);
    let beforeFrom = "";
    try { await store.amendBill(b1.id, { reason: "x", newExpectedReturnDate: "2020-01-01" }, actor); } catch (e) { beforeFrom = (e as Error).message; }
    check("amend: return date before the function date is refused", /before the function date/i.test(beforeFrom), beforeFrom);
    const oldTo = String(b3db.expectedReturnDate || b3db.rentalEndDate).slice(0, 10);
    await store.amendBill(b1.id, { reason: "Customer kept goods 2 more days", additionalRentalDays: 2 }, actor);
    const b3a = (await store.getBill(b1.id))!;
    const newTo = new Date(Date.parse(`${oldTo}T00:00:00Z`) + 2 * 86400000).toISOString().slice(0, 10);
    check("amend: total grows by extra days rent + GST", r2(b3a.grandTotal - b3db.grandTotal) === r2(extraRent + gstOnExtra), `${b3db.grandTotal} -> ${b3a.grandTotal}`);
    check("amend: balance grows the same", r2(b3a.balanceDue - b3db.balanceDue) === r2(extraRent + gstOnExtra), `${b3db.balanceDue} -> ${b3a.balanceDue}`);
    check("amend: extra days kept", Number(b3a.additionalRentalDays || 0) === 2, String(b3a.additionalRentalDays));
    check("amend: to-date moved 2 days", String(b3a.expectedReturnDate).slice(0, 10) === newTo, `${oldTo} -> ${b3a.expectedReturnDate}`);
    const gpsAfter = await store.getGatePassesByBillId(b1.id);
    check("amend: gate passes get the new return date", gpsAfter.every((g: any) => String(g.expectedReturnDate).slice(0, 10) === newTo), gpsAfter.map((g: any) => g.expectedReturnDate).join(","));
    let amendEmpty = "";
    try { await store.amendBill(b1.id, { reason: "nothing" }, actor); } catch (e) { amendEmpty = (e as Error).message; }
    check("amend with nothing to change is refused", /Nothing to change/i.test(amendEmpty), amendEmpty);

    // 3c. A wrongly typed payment can be taken back; balance returns
    const wrong = await store.recordPayment({ billId: b1.id, paymentType: "RENTAL_PAYMENT", paymentMethod: "CASH", amount: 100, paymentDate: today, actor });
    check("receipt number is day-wise", /^RCPT-\d{6}-\d{3}$/.test(String(wrong.paymentNumber)), String(wrong.paymentNumber));
    const second = await store.recordPayment({ billId: b1.id, paymentType: "RENTAL_PAYMENT", paymentMethod: "CASH", amount: 1, paymentDate: today, actor });
    check("receipt numbers do not repeat", second.paymentNumber !== wrong.paymentNumber, `${wrong.paymentNumber} / ${second.paymentNumber}`);
    check("payment keeps the customer name", Boolean((await store.getPayments()).find((x: any) => x.id === wrong.id)?.customerName));
    await store.reversePayment(wrong.id, "typed wrong", actor);
    await store.reversePayment(second.id, "typed wrong", actor);
    const b3r = (await store.getBill(b1.id))!;
    check("taking back payments restores the balance", r2(b3r.balanceDue) === r2(b3a.balanceDue), `${b3a.balanceDue} -> ${b3r.balanceDue}`);
    const shownBack = (b3r.payments || []).filter((p: any) => p.isReversed);
    check("taken-back payments still listed on the bill (item 8)", shownBack.some((p: any) => p.id === wrong.id) && shownBack.some((p: any) => p.id === second.id), String(shownBack.length));

    // 3d. Overpayment and payment dates (item 5)
    let over = "";
    try { await store.recordPayment({ billId: b1.id, paymentType: "RENTAL_PAYMENT", paymentMethod: "CASH", amount: r2(b3r.balanceDue + 1), paymentDate: today, actor }); } catch (e) { over = (e as Error).message; }
    check("rent above the balance is refused", /balance is only/i.test(over), over);
    let overAdv = "";
    try { await store.recordPayment({ billId: b1.id, paymentType: "ADVANCE", paymentMethod: "CASH", amount: r2(b3r.balanceDue + 1), paymentDate: today, actor }); } catch (e) { overAdv = (e as Error).message; }
    check("advance above the balance is refused", /balance is only/i.test(overAdv), overAdv);
    let overDmg = "";
    try { await store.recordPayment({ billId: b1.id, paymentType: "DAMAGE_SETTLEMENT", paymentMethod: "CASH", amount: r2(b3r.balanceDue + 1), paymentDate: today, actor }); } catch (e) { overDmg = (e as Error).message; }
    check("damage payment above the balance is refused", /balance is only/i.test(overDmg), overDmg);
    let future = "";
    try { await store.recordPayment({ billId: b1.id, paymentType: "RENTAL_PAYMENT", paymentMethod: "CASH", amount: 1, paymentDate: tomorrow, actor }); } catch (e) { future = (e as Error).message; }
    check("payment date in the future is refused", /future/i.test(future), future);
    let old = "";
    try { await store.recordPayment({ billId: b1.id, paymentType: "RENTAL_PAYMENT", paymentMethod: "CASH", amount: 1, paymentDate: "2019-12-31", actor }); } catch (e) { old = (e as Error).message; }
    check("payment date before 2020 is refused", /too old/i.test(old), old);
    let bad = "";
    try { await store.recordPayment({ billId: b1.id, paymentType: "RENTAL_PAYMENT", paymentMethod: "CASH", amount: 1, paymentDate: "2026-02-30", actor }); } catch (e) { bad = (e as Error).message; }
    check("payment date that does not exist is refused", /correct payment date/i.test(bad), bad);
    let noBill = "";
    try { await store.recordPayment({ paymentType: "RENTAL_PAYMENT", paymentMethod: "CASH", amount: 1, customerName: "x", actor }); } catch (e) { noBill = (e as Error).message; }
    check("money not for a bill is refused", /Open the bill/i.test(noBill), noBill);
    let noReason = "";
    try { await store.reversePayment(wrong.id, "  ", actor); } catch (e) { noReason = (e as Error).message; }
    check("take back needs a reason", noReason.length > 0, noReason);

    // 4. Deposit in and out must not touch the bill balance or income. A deposit has no limit (it is more than the balance here)
    const bigDeposit = r2(b3r.balanceDue + 1000);
    await store.recordPayment({ billId: b1.id, paymentType: "SECURITY_DEPOSIT", paymentMethod: "CASH", amount: bigDeposit, paymentDate: today, actor });
    await store.recordPayment({ billId: b1.id, paymentType: "DEPOSIT_REFUND", paymentMethod: "CASH", amount: bigDeposit, paymentDate: today, actor });
    check("deposit above the balance is allowed (and given back)", r2((await store.getBill(b1.id))!.securityDepositHeld || 0) === 0);
    await store.recordPayment({ billId: b1.id, paymentType: "SECURITY_DEPOSIT", paymentMethod: "CASH", amount: 1000, paymentDate: today, actor });
    const b4 = (await store.getBill(b1.id))!;
    check("deposit does not reduce balance", r2(b4.balanceDue) === r2(b3r.balanceDue), `${b4.balanceDue}`);
    const d4 = await dashboard();
    check("deposit shown as held", r2(d4.depositsHeld.total - d0.depositsHeld.total) === 1000, `${d0.depositsHeld.total} -> ${d4.depositsHeld.total}`);
    check("deposit not counted as received income", r2(d4.thisMonth.received - d1.thisMonth.received) === 0, `${d1.thisMonth.received} -> ${d4.thisMonth.received}`);
    let cancelMsg = "";
    try { await store.cancelBill(b1.id, "test cancel while deposit held", actor); } catch (e) { cancelMsg = (e as Error).message; }
    check("cannot cancel a bill whose goods went out", cancelMsg.length > 0, cancelMsg);
    let overRefund = "";
    try { await store.recordPayment({ billId: b1.id, paymentType: "DEPOSIT_REFUND", paymentMethod: "CASH", amount: 1500, paymentDate: today, actor }); } catch (e) { overRefund = (e as Error).message; }
    check("cannot give back more deposit than held", /held/i.test(overRefund), overRefund);

    // 5. Pay the rest by UPI; finishing waits for the deposit to go back (item 7)
    const due = (await store.getBill(b1.id))!.balanceDue;
    let unpaidClose = "";
    try { await store.closeBill(b1.id, { actor: { ...actor, role: "BILLING" } }, { ...actor, role: "BILLING" }); } catch (e) { unpaidClose = (e as Error).message; }
    check("finish refused while deposit held (checked first)", /Give the deposit back first/i.test(unpaidClose), unpaidClose);
    await store.recordPayment({ billId: b1.id, paymentType: "DEPOSIT_REFUND", paymentMethod: "CASH", amount: 1000, paymentDate: today, actor });
    let dueClose = "";
    try { await store.closeBill(b1.id, { actor }, actor); } catch (e) { dueClose = (e as Error).message; }
    check("finish refused while money is due", /Take the payment first/i.test(dueClose), dueClose);
    await store.recordPayment({ billId: b1.id, paymentType: "SECURITY_DEPOSIT", paymentMethod: "CASH", amount: 1000, paymentDate: today, actor });
    await store.recordPayment({ billId: b1.id, paymentType: "RENTAL_PAYMENT", paymentMethod: "UPI", amount: due, paymentDate: today, actor });
    const b6 = (await store.getBill(b1.id))!;
    check("fully paid: balance 0", r2(b6.balanceDue) === 0, `${b6.balanceDue}`);
    check("payment status fully paid", b6.paymentStatus === "FULLY_PAID", String(b6.paymentStatus));
    check("stage Paid", invoiceStage(b6, today) === "PAID", invoiceStage(b6, today));
    let depositClose = "";
    try { await store.closeBill(b1.id, { actor }, actor); } catch (e) { depositClose = (e as Error).message; }
    check("paid but deposit held: finish refused", /Give the deposit back first/i.test(depositClose), depositClose);
    await store.recordPayment({ billId: b1.id, paymentType: "DEPOSIT_REFUND", paymentMethod: "CASH", amount: 1000, paymentDate: today, actor });
    const d5 = await dashboard();
    check("deposit refunded: held back to before", r2(d5.depositsHeld.total) === r2(d0.depositsHeld.total), `${d5.depositsHeld.total}`);
    check("deposit in+out leaves cash unchanged", r2(cash(d5) - cash(d1)) === 0, `${cash(d1)} -> ${cash(d5)}`);
    const closed = await store.closeBill(b1.id, { actor }, actor);
    check("bill can be finished", closed.status === "CLOSED", closed.status);
    const d6 = await dashboard();
    check("money to collect back to before", r2(d6.receivables.total) === r2(d0.receivables.total), `${d0.receivables.total} -> ${d6.receivables.total}`);
    check("received this month = advance + rest", r2(d6.thisMonth.received - d0.thisMonth.received) === r2(500 + due), `${d6.thisMonth.received - d0.thisMonth.received} vs ${500 + due}`);
    const bank = (d: any) => d.cashAndBank.accounts.find((a: any) => a.kind === "BANK")?.balance ?? 0;
    check("UPI landed in bank account", r2(bank(d6) - bank(d0)) === r2(due), `${bank(d0)} -> ${bank(d6)}`);
    check("billed this month grew by the bill total", r2(d6.thisMonth.billed - d0.thisMonth.billed) === r2(b6.grandTotal), `${d6.thisMonth.billed - d0.thisMonth.billed} vs ${b6.grandTotal}`);
    // Late returns (item 4): worked out from the India date, only while goods are still out
    const late: any = { status: "OUT_ON_RENT", expectedReturnDate: "2026-12-10", totalDispatched: 5, totalReturnedGood: 2, totalDamaged: 0, totalMissing: 0 };
    applyBillOverdue(late, "2026-12-19");
    check("overdue: 9 days late while goods out", late.isOverdue === true && late.overdueDays === 9, `${late.isOverdue}/${late.overdueDays}`);
    const allBack: any = { ...late, totalReturnedGood: 5 };
    applyBillOverdue(allBack, "2026-12-19");
    check("overdue: not late once everything is back", allBack.isOverdue === false && allBack.overdueDays === 0);
    const dueToday: any = { ...late, expectedReturnDate: "2026-12-19" };
    applyBillOverdue(dueToday, "2026-12-19");
    check("overdue: due today is not late", dueToday.isOverdue === false);
    const finished: any = { ...late, status: "CLOSED" };
    applyBillOverdue(finished, "2026-12-19");
    check("overdue: finished bill never late", finished.isOverdue === false);

    const q = (await store.getQuotation(QID))!;
    check("quote shows Bill made", q.status === "CONVERTED");
    check("bill number uses the bill date's year", /2026-27\//.test(b6.billNumber), b6.billNumber);

    // 6. Saving an account again must not move past money
    const banking0 = await booksStore.getBankingData();
    const acc = banking0.accounts.find((a: any) => a.kind === "CASH")!;
    await booksStore.saveMoneyAccount({ name: acc.name, kind: acc.kind, usedFor: acc.usedFor, openingBalance: acc.openingBalance, openingDate: acc.openingDate, notes: acc.notes }, acc.id);
    const d7 = await dashboard();
    check("re-saving an account keeps balances", r2(cash(d7)) === r2(cash(d6)) && r2(bank(d7)) === r2(bank(d6)), `${cash(d6)}/${bank(d6)} -> ${cash(d7)}/${bank(d7)}`);
    const newAcc = await booksStore.saveMoneyAccount({ name: "Test second cash", kind: "CASH", usedFor: ["CASH"], openingBalance: 0 });
    const d8 = await dashboard();
    check("new account taking Cash leaves old cash where it was", r2(cash(d8)) === r2(cash(d6)), `${cash(d6)} -> ${cash(d8)}`);
    // (Another change now refuses removing an account that still holds money; either outcome keeps past money)
    let rmMsg = "";
    let rm: any = null;
    try { rm = await booksStore.removeMoneyAccount(acc.id); } catch (e) { rmMsg = (e as Error).message; }
    check("account with past money is not deleted", (rm && rm.deleted === false) || /still has/i.test(rmMsg), rm?.message || rmMsg);
    void newAcc;

    // 7. A bill whose goods never went out: no early finish, no cancel while a deposit is held
    const all = await store.getBills();
    const gps = await store.getGatePasses();
    const cand = all.find((b: any) => b.status !== "CANCELLED" && b.status !== "CLOSED" && !gps.some((g: any) => g.billId === b.id)
      && Number(b.securityDepositHeld || 0) === 0);
    const undispatched = cand ? await store.getBill(cand.id) : null;
    console.log("not-sent bill", undispatched?.billNumber, undispatched?.status);
    if (!undispatched) { console.log("SKIP no undispatched bill in the copy"); } else {
      let closeMsg = "";
      try { await store.closeBill(undispatched.id, { actor }, actor); } catch (e) { closeMsg = (e as Error).message; }
      check("cannot finish a bill whose goods were never sent", /never sent/i.test(closeMsg), closeMsg);
      // An old bill from Import old records never sends goods
      {
        const { Client } = await import("pg/lib/index.js");
        const pgc = new Client({ connectionString: process.env.DATABASE_URL });
        await pgc.connect();
        const oldNotes = (await pgc.query("select notes from bills where id = $1", [undispatched.id])).rows[0]?.notes ?? null;
        await pgc.query("update bills set notes = $2 where id = $1", [undispatched.id, "Imported historical record. test"]);
        const line = ((undispatched.documentLines || []) as any[]).find((l) => l.productId && l.entryType !== "note");
        let impMsg = "";
        try {
          await store.createGatePass({ billId: undispatched.id, customerId: undispatched.customerId, customerName: undispatched.customerName, dispatchDate: new Date().toISOString(), items: [{ productId: line?.productId, itemName: line?.itemName, quantityDispatched: 1 }], actor });
        } catch (e) { impMsg = (e as Error).message; }
        check("imported old bill: Send goods refused", /Import old records/i.test(impMsg), impMsg);
        await pgc.query("update bills set notes = $2 where id = $1", [undispatched.id, oldNotes]);
        await pgc.end();
      }
      let c1 = "";
      try { await store.cancelBill(undispatched.id, "test cancel with money taken", actor); } catch (e) { c1 = (e as Error).message; }
      check("cannot cancel while money is taken", /Take back/i.test(c1) || Number(undispatched.amountPaid || 0) + Number(undispatched.advancePaid || 0) === 0, c1);
      for (const pay of await store.getPayments(undispatched.id)) {
        if (!(pay as any).isReversed) await store.reversePayment(pay.id, "test: order called off", actor);
      }
      const afterTakeBack = (await store.getBill(undispatched.id))!;
      check("taking back all payments leaves nothing received", r2(Number(afterTakeBack.amountPaid || 0) + Number(afterTakeBack.advancePaid || 0)) === 0, `${afterTakeBack.amountPaid}/${afterTakeBack.advancePaid}`);
      await store.recordPayment({ billId: undispatched.id, paymentType: "SECURITY_DEPOSIT", paymentMethod: "CASH", amount: 50, paymentDate: today, actor });
      let c2 = "";
      try { await store.cancelBill(undispatched.id, "test cancel while deposit held", actor); } catch (e) { c2 = (e as Error).message; }
      check("cannot cancel while a deposit is held", /deposit/i.test(c2), c2);
      await store.recordPayment({ billId: undispatched.id, paymentType: "DEPOSIT_REFUND", paymentMethod: "CASH", amount: 50, paymentDate: today, actor });
      const cancelled = await store.cancelBill(undispatched.id, "test cancel after deposit given back", actor);
      check("cancel works once the deposit is given back", cancelled.status === "CANCELLED", cancelled.status);
      let reopenMsg = "";
      try { await store.reopenBill(undispatched.id, "test", actor); } catch (e) { reopenMsg = (e as Error).message; }
      check("a cancelled bill cannot be reopened", reopenMsg.length > 0, reopenMsg);
    }
  } catch (e) {
    fails++;
    console.log("ERROR", (e as Error).message, String((e as Error).stack || "").split(String.fromCharCode(10)).slice(1, 5).join(" | "));
  } finally {
    console.log(fails ? `${fails} FAILED` : "ALL PASSED");
    process.exit(fails ? 1 : 0);
  }
})();
