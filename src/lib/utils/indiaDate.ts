// Dates as the shop sees them. The server clock runs on UTC, so between
// midnight and 5:30 AM India time a plain toISOString() date is yesterday.

const indiaFormat = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" });

/** Today's date in India as YYYY-MM-DD. */
export function indiaToday(now: Date = new Date()): string {
  return indiaFormat.format(now);
}

/** The India date `days` days from today, as YYYY-MM-DD. */
export function indiaDateIn(days: number, now: Date = new Date()): string {
  const [y, m, d] = indiaToday(now).split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}
