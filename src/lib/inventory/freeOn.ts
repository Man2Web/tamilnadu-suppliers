// How many pieces of an item are free on a date. Used by the item page and the stock report (no server code here).

type Out = { pieces: number; backBy: string };
type Booked = { pieces: number; from: string; to: string };

/**
 * All good pieces (in the godown + out) less the ones busy that day: still out (due back that day or later, or
 * already late), and booked on a bill or an agreed quotation. Below 0 = more is booked than there is.
 */
export function freeOn(date: string, today: string, inGodown: number, out: Out[], booked: Booked[]): number {
  const outNow = out.reduce((n, o) => n + o.pieces, 0);
  const stillOut = out.reduce((n, o) => n + (!o.backBy || o.backBy >= date || o.backBy < today ? o.pieces : 0), 0);
  // A booking whose day has passed but whose goods never went is still expected to go
  const busy = booked.reduce((n, b) => n + ((!b.from || b.from <= date) && (!b.to || b.to >= date || b.to < today) ? b.pieces : 0), 0);
  return inGodown + outNow - stillOut - busy;
}
