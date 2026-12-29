// ============================================================================
// Where the pieces are: at which function, on which bill, back by when. And what happened to an item's stock.
// Everything is read from what the app already writes: delivery challans (goods sent and what came back), bills,
// agreed quotations, and the stock history. Nothing here changes any stock.
// ============================================================================
import { getPostgresPool } from "@/lib/db/postgresClient";
import store from "@/lib/db/store";
import { isImportedBill } from "@/lib/excel/importedBill";
import type { Product } from "@/lib/types";
import { challanWords } from "@/lib/utils/challanWords";

export interface OutPlace {
  billId: string | null;
  billNumber: string;
  customerName: string;
  customerPhone: string | null;
  place: string;
  sentOn: string;
  backBy: string;
  /** Negative = late by that many days. */
  daysLeft: number | null;
  productId: string;
  itemName: string;
  sizeSpec: string | null;
  pieces: number;
}

export interface BookedAhead {
  kind: "BILL" | "QUOTATION";
  id: string;
  number: string;
  customerName: string;
  place: string;
  from: string;
  to: string;
  productId: string;
  pieces: number;
}

export interface StockEvent {
  id: string;
  at: string;
  /** What happened, in plain words. */
  what: string;
  change: number;
  godownAfter: number;
  billId: string | null;
  billNumber: string | null;
  customerName: string | null;
}

export interface ItemStory {
  product: Product;
  out: OutPlace[];
  booked: BookedAhead[];
  history: StockEvent[];
}

const day = (v: unknown) => (v instanceof Date ? new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(v) : String(v || "").slice(0, 10));
const today = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date());
const gap = (from: string, to: string) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);

/** Pieces that are out now, one row for each item on each bill; the first to come back first. */
export async function piecesOut(productId?: string): Promise<OutPlace[]> {
  const { rows } = await getPostgresPool().query(
    `select i.product_id, max(i.item_name) as item_name, max(i.size_spec) as size_spec,
            sum(i.quantity_dispatched - i.quantity_returned - i.quantity_damaged - i.quantity_missing)::int as pieces,
            min(g.dispatch_date) as sent_on, max(g.expected_return_date) as pass_back_by,
            b.id as bill_id, max(b.bill_number) as bill_number, coalesce(max(b.customer_name), max(g.customer_name)) as customer_name,
            max(b.customer_phone) as customer_phone,
            coalesce(max(b.place_of_supply), max(b.delivery_location), max(g.destination_branch)) as place,
            max(coalesce(b.expected_return_date, b.rental_end_date)) as bill_back_by
       from gate_pass_items i
       join gate_passes g on g.id = i.gate_pass_id
       left join bills b on b.id = g.bill_id
      where i.quantity_dispatched > i.quantity_returned + i.quantity_damaged + i.quantity_missing
        and coalesce(b.status, '') not in ('CANCELLED', 'CLOSED')
        and ($1::text is null or i.product_id = $1)
      group by i.product_id, b.id, g.customer_name`,
    [productId || null]
  );
  const now = today();
  return rows
    .map((r) => {
      const backBy = day(r.bill_back_by) || day(r.pass_back_by);
      return {
        billId: r.bill_id,
        billNumber: r.bill_number || "",
        customerName: r.customer_name || "",
        customerPhone: r.customer_phone || null,
        place: r.place || "",
        sentOn: day(r.sent_on),
        backBy,
        daysLeft: backBy ? gap(now, backBy) : null,
        productId: r.product_id || "",
        itemName: r.item_name || "",
        sizeSpec: r.size_spec || null,
        pieces: Number(r.pieces) || 0,
      };
    })
    .sort((a, b) => (a.backBy || "9999").localeCompare(b.backBy || "9999") || a.customerName.localeCompare(b.customerName));
}

type Line = { entryType?: string; productId?: string; quantity?: number };
/** Pieces of each item on a bill or quotation. */
function piecesByItem(lines: Line[] | null | undefined): Map<string, number> {
  const n = new Map<string, number>();
  for (const l of lines || []) if (l.entryType !== "note" && l.productId) n.set(l.productId, (n.get(l.productId) || 0) + Math.max(0, Number(l.quantity) || 0));
  return n;
}

/** Bills whose goods have not all gone, and quotations the customer agreed to: the pieces they will need. */
export async function bookedAhead(productId?: string): Promise<BookedAhead[]> {
  const [bills, quotations, sent] = await Promise.all([
    store.getBills(),
    store.getQuotations(),
    getPostgresPool().query(
      `select g.bill_id, i.product_id, sum(i.quantity_dispatched)::int as n from gate_pass_items i join gate_passes g on g.id = i.gate_pass_id
        where g.bill_id is not null and ($1::text is null or i.product_id = $1) group by g.bill_id, i.product_id`,
      [productId || null]
    ),
  ]);
  const sentOn = new Map<string, number>(sent.rows.map((r) => [`${r.bill_id}|${r.product_id}`, Number(r.n) || 0]));
  const rows: BookedAhead[] = [];
  for (const b of bills) {
    if (["CANCELLED", "CLOSED", "SETTLED", "PAID"].includes(String(b.status)) || isImportedBill(b)) continue;
    for (const [item, ordered] of piecesByItem(b.documentLines as Line[])) {
      const pieces = ordered - (sentOn.get(`${b.id}|${item}`) || 0);
      if (pieces <= 0 || (productId && item !== productId)) continue;
      rows.push({ kind: "BILL", id: b.id, number: b.billNumber, customerName: b.customerName, place: b.placeOfSupply || b.deliveryLocation || "", from: day(b.deliveryDate || b.rentalStartDate), to: day(b.expectedReturnDate || b.rentalEndDate), productId: item, pieces });
    }
  }
  for (const q of quotations) {
    if (q.status !== "ACCEPTED" || q.convertedBillId) continue;
    for (const [item, pieces] of piecesByItem((q.documentLines?.length ? q.documentLines : q.items) as Line[])) {
      if (pieces <= 0 || (productId && item !== productId)) continue;
      rows.push({ kind: "QUOTATION", id: q.id, number: q.quotationNumber, customerName: q.customerName, place: q.placeOfSupply || q.deliveryLocation || "", from: day(q.deliveryDate || q.rentalStartDate), to: day(q.rentalEndDate), productId: item, pieces });
    }
  }
  return rows.sort((a, b) => (a.from || "9999").localeCompare(b.from || "9999"));
}

const pcs = (n: number) => `${Math.abs(n)} ${Math.abs(n) === 1 ? "piece" : "pieces"}`;

/** One line of the stock history in plain words. */
export function eventWords(type: string, refType: string, change: number, notes: string | null): string {
  if (refType === "GATE_PASS" && type === "DISPATCH") return `${pcs(change)} sent`;
  if (type === "RETURN_GOOD") return refType === "BILL" ? `${pcs(change)} taken off a bill, back in the godown` : `${pcs(change)} came back in good condition`;
  if (type === "RETURN_DAMAGED") return `${pcs(change)} came back damaged`;
  if (type === "RETURN_MISSING") return `${pcs(change)} missing`;
  // Stock entry, stock count, purchase: the saved note already says it in words
  return challanWords(String(notes || "Stock changed")).replace(/ by [^:]*?(?=:)/, "").replace(/→/g, "to");
}

async function history(productId: string): Promise<StockEvent[]> {
  const { rows } = await getPostgresPool().query(
    `select m.id, m.movement_type, m.reference_type, m.quantity_change, m.balance_after, m.notes, m.created_at,
            b.id as bill_id, b.bill_number, b.customer_name
       from inventory_movements m
       left join returns r on m.reference_type = 'RETURN' and r.id = m.reference_id
       left join gate_passes g on g.id = case when m.reference_type = 'GATE_PASS' then m.reference_id else r.gate_pass_id end
       left join bills b on b.id = case when m.reference_type = 'BILL' then m.reference_id else g.bill_id end
      where m.product_id = $1
      order by m.created_at desc
      limit 200`,
    [productId]
  );
  return rows.map((r) => ({
    id: r.id,
    at: r.created_at instanceof Date ? r.created_at.toISOString() : String(r.created_at),
    what: eventWords(r.movement_type, r.reference_type, Number(r.quantity_change) || 0, r.notes),
    change: Number(r.quantity_change) || 0,
    godownAfter: Number(r.balance_after) || 0,
    billId: r.bill_id || null,
    billNumber: r.bill_number || null,
    customerName: r.customer_name || null,
  }));
}

export async function itemStory(id: string): Promise<ItemStory | null> {
  const product = await store.getProduct(id);
  if (!product) return null;
  const [out, booked, events] = await Promise.all([piecesOut(product.id), bookedAhead(product.id), history(product.id)]);
  return { product, out, booked, history: events };
}
