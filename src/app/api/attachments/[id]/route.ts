import { NextResponse } from "next/server";
import { getActorFromRequestAsync } from "@/lib/auth/serverAuth";
import modulesStore from "@/lib/db/modulesStore";
import { friendlyApiError } from "@/lib/db/friendlyError";
import { attachmentPermissions } from "@/lib/auth/attachmentPermissions";
import { withRequestKey } from "@/lib/idempotency/server";

type Ctx = { params: Promise<{ id: string }> };

// GET streams the file. ?download=1 saves it instead of opening it in the browser.
export async function GET(req: Request, { params }: Ctx) {
  const actor = await getActorFromRequestAsync(req);
  if (!actor.isAuthenticated) return NextResponse.json({ error: "Please sign in again." }, { status: 401 });
  try {
    const { id } = await params;
    const file = await modulesStore.getAttachmentFile(id);
    if (!file) return NextResponse.json({ error: "File not found." }, { status: 404 });
    if (!attachmentPermissions(file.meta.entityType, "read").some((p) => actor.hasPermission(p))) {
      return NextResponse.json({ error: "Your account does not have access to this file." }, { status: 403 });
    }
    const download = new URL(req.url).searchParams.get("download") === "1";
    const safeName = file.meta.fileName.replace(/"/g, "");
    return new NextResponse(new Uint8Array(file.data), {
      headers: {
        "Content-Type": file.meta.mimeType,
        "Content-Length": String(file.data.length),
        "Content-Disposition": `${download ? "attachment" : "inline"}; filename="${safeName}"`,
        "Cache-Control": "private, max-age=300",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch (err) {
    return NextResponse.json({ error: friendlyApiError(err) }, { status: 500 });
  }
}

export const DELETE = withRequestKey(async function DELETE(req: Request, { params }: Ctx) {
  const actor = await getActorFromRequestAsync(req);
  if (!actor.isAuthenticated) return NextResponse.json({ error: "Please sign in again." }, { status: 401 });
  try {
    const { id } = await params;
    const file = await modulesStore.getAttachmentFile(id);
    if (!file) return NextResponse.json({ success: true });
    if (!attachmentPermissions(file.meta.entityType, "write").some((p) => actor.hasPermission(p))) {
      return NextResponse.json({ error: "Your account cannot delete this file." }, { status: 403 });
    }
    await modulesStore.deleteAttachment(id);
    return NextResponse.json({ success: true });
  } catch (err) {
    return NextResponse.json({ error: friendlyApiError(err) }, { status: 400 });
  }
});
