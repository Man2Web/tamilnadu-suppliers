// Paper for bills and quotations of a company without GST: normal A4, or A5 (half sheet).
// The choice is kept on the phone or computer (a cookie), so Print, Download and WhatsApp all use it.
// Bills and quotations with GST are always on A4.
export type Paper = "a4" | "a5";
export const PAPER_COOKIE = "tns_paper";

const paperIn = (v: unknown): Paper | null => (v === "a5" || v === "a4" ? v : null);
export const paperFromCookies = (cookies: string): Paper | null =>
  paperIn(cookies.split(";").map((c) => c.trim()).find((c) => c.startsWith(`${PAPER_COOKIE}=`))?.split("=")[1]);

/** ?paper=a5 in the link, else the choice kept on this phone or computer, else A4. */
export const paperOf = (req: Request): Paper =>
  paperIn(new URL(req.url).searchParams.get("paper")) || paperFromCookies(req.headers.get("cookie") || "") || "a4";
