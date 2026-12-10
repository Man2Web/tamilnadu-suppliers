import { NextResponse } from "next/server";

/** File name safe for every browser: letters, digits, dot, dash and underscore only (bill numbers can contain "/"). */
export function safePdfName(base: string): string {
  return `${String(base || "document").replace(/[^A-Za-z0-9._-]+/g, "_").replace(/_+/g, "_").replace(/^_|_$/g, "")}.pdf`;
}

/** A PDF that opens in the browser, or is saved as a file when the link has ?download=1. */
export function pdfFileResponse(req: Request, pdf: Buffer, fileBase: string): NextResponse {
  const download = new URL(req.url).searchParams.get("download") === "1";
  return new NextResponse(new Uint8Array(pdf), {
    status: 200,
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `${download ? "attachment" : "inline"}; filename="${safePdfName(fileBase)}"`,
      "Cache-Control": "no-store",
    },
  });
}

const wantsPage = (req: Request) => (req.headers.get("accept") || "").includes("text/html");

const escapeHtml = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c] as string);

/**
 * Print and Download are plain links, so an error would otherwise show raw JSON in a new tab.
 * For a browser page this returns a short readable message (or the sign-in page); API callers still get JSON.
 */
export function documentErrorResponse(req: Request, status: number, message: string): NextResponse {
  if (!wantsPage(req)) return NextResponse.json({ error: message }, { status });
  if (status === 401) {
    const from = new URL(req.headers.get("referer") || "/dashboard", req.url).pathname;
    return NextResponse.redirect(new URL(`/login?from=${encodeURIComponent(from)}`, req.url));
  }
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Could not open the document</title></head>
<body style="font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;background:#f8fafc;color:#0f172a;margin:0;padding:40px 20px">
<div style="max-width:520px;margin:0 auto;background:#fff;border:1px solid #e2e8f0;border-radius:12px;padding:24px">
<h1 style="font-size:20px;margin:0 0 8px">Could not open the document</h1>
<p style="font-size:16px;line-height:1.5;margin:0 0 16px">${escapeHtml(message)}</p>
<p style="font-size:15px;margin:0"><a href="javascript:window.close()" style="color:#1d4ed8">Close this tab</a> and try again. If it keeps happening, tell the owner.</p>
</div></body></html>`;
  return new NextResponse(html, { status, headers: { "Content-Type": "text/html; charset=utf-8" } });
}

/** Turns a permission-check response into the readable version for browser pages. */
export async function documentDenied(req: Request, denied: Response): Promise<NextResponse> {
  const body = await denied.clone().json().catch(() => ({} as { error?: string }));
  const msg =
    denied.status === 401
      ? "Please sign in again."
      : (body as { error?: string }).error || "You do not have permission to open this document. Ask the owner to give you print permission.";
  return documentErrorResponse(req, denied.status, msg);
}
