import test from "node:test";
import assert from "node:assert/strict";
import { freeOn } from "../src/lib/inventory/freeOn";

const today = "2026-12-28";
const free = (date: string, out: Parameters<typeof freeOn>[3] = [], booked: Parameters<typeof freeOn>[4] = [], inGodown = 20) => freeOn(date, today, inGodown, out, booked);

test("nothing out, nothing booked: all in the godown are free", () => assert.equal(free(today), 20));

test("goods that are out are free again the day after they are due back", () => {
  const out = [{ pieces: 8, backBy: "2026-12-30" }];
  assert.equal(free("2026-12-30", out), 20);
  assert.equal(free("2026-12-31", out), 28);
});

test("goods that are late, or have no return date, are not counted on", () => {
  assert.equal(free("2027-01-20", [{ pieces: 8, backBy: "2026-12-20" }]), 20);
  assert.equal(free("2027-01-20", [{ pieces: 8, backBy: "" }]), 20);
});

test("a booking takes its pieces only on its own days, first and last day too", () => {
  const booked = [{ pieces: 5, from: "2027-01-02", to: "2027-01-03" }];
  assert.deepEqual(["2027-01-01", "2027-01-02", "2027-01-03", "2027-01-04"].map((d) => free(d, [], booked)), [20, 15, 15, 20]);
});

test("a booking whose day has passed but never went still holds its pieces", () => assert.equal(free(today, [], [{ pieces: 5, from: "2026-12-20", to: "2026-12-21" }]), 15));

test("more booked than there is shows as less than zero", () => assert.equal(free("2027-01-02", [], [{ pieces: 30, from: "2027-01-02", to: "2027-01-02" }]), -10));
