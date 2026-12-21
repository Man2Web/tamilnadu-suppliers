import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { formatNumberDisplay } from "../../src/components/ui/NumberInput";
import { DEFAULT_SHORTCUTS, checkShortcuts } from "../../src/lib/shortcuts";
import { round2 } from "../../src/lib/calculations/financial";

describe("amount display formatting and shortcut routes", () => {
  it("formats with Indian grouping for display only", () => {
    assert.equal(formatNumberDisplay("1234.5", 2), "1,234.50");
    assert.equal(formatNumberDisplay("1234567", 2), "12,34,567.00");
    assert.equal(formatNumberDisplay("1500", 0), "1,500");
    assert.equal(formatNumberDisplay("", 2), "");
    assert.equal(formatNumberDisplay(".", 2), ".");
  });

  it("formatted text is never what gets stored: the plain value round-trips", () => {
    const plain = "98765.43";
    const shown = formatNumberDisplay(plain, 2);
    assert.equal(shown, "98,765.43");
    assert.equal(Number(shown.replace(/,/g, "")), Number(plain));
  });

  it("money arithmetic stays exact to 2 decimals", () => {
    assert.equal(round2(0.1 + 0.2), 0.3);
    assert.equal(round2(1.005), 1.01);
  });

  it("standard shortcuts point at the real routes, and a saved list is checked", () => {
    assert.deepEqual(
      DEFAULT_SHORTCUTS.map((s) => [s.key, s.href]),
      [["q", "/quotations/create"], ["b", "/bills/create"], ["c", "/customers"]]
    );
    const allowed = ["/quotations/create", "/bills/create", "/customers", "/reports/gst"];
    assert.equal(checkShortcuts([{ key: "g", href: "/reports/gst" }], allowed).ok, true);
    assert.equal(checkShortcuts([{ key: "p", href: "/reports/gst" }], allowed).ok, false); // Print
    assert.equal(checkShortcuts([{ key: "g", href: "/admin/users" }], allowed).ok, false); // not in this menu
    assert.equal(checkShortcuts([{ key: "g", href: "/customers" }, { key: "g", href: "/bills/create" }], allowed).ok, false); // twice
  });
});
