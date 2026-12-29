/** The goods paper was called "gate pass" until 29 Dec 2026. Records saved before that are shown with the new name; the records stay as they are. */
export const challanWords = (text: string): string =>
  text.replace(/gate pass(es)?/gi, (was, many) => `${was[0] === "G" ? "Delivery" : "delivery"} challan${many ? "s" : ""}`);
