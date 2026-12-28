import { NextResponse } from "next/server";
import { getActorFromRequestAsync } from "@/lib/auth/serverAuth";
import { attachmentPermissions } from "@/lib/auth/attachmentPermissions";
import modulesStore from "@/lib/db/modulesStore";
import { friendlyApiError } from "@/lib/db/friendlyError";
import type { AttachmentEntityType } from "@/lib/types/modules";
import { MAX_ATTACHMENT_BYTES } from "@/lib/types/modules";
import { withRequestKey } from "@/lib/idempotency/server";

const ENTITY_TYPES: AttachmentEntityType[] = ["BILL", "PURCHASE", "EWAY_BILL"];

async function guard(req: Request, entityType: AttachmentEntityType, mode: "read" | "write") {
  const actor = await getActorFromRequestAsync(req);
  if (!actor.isAuthenticated) {
    return { actor, denied: NextResponse.json({ error: "Please sign in again." }, { status: 401 }) };
  }
  const allowed = attachmentPermissions(entityType, mode).some((p) => actor.hasPermission(p));
  if (!allowed) {
    return { actor, denied: NextResponse.json({ error: "Your account does not have access to these files." }, { status: 403 }) };
  }
  return { actor, denied: null };
}

// GET ?entityType=BILL[&entityId=...] lists attachment details (never the file contents).
export async function GET(req: Request) {
  const params = new URL(req.url).searchParams;
  const entityType = String(params.get("entityType") || "").toUpperCase() as AttachmentEntityType;
  if (!ENTITY_TYPES.includes(entityType)) return NextResponse.json({ error: "Unknown attachment type." }, { status: 400 });
  const { denied } = await guard(req, entityType, "read");
  if (denied) return denied;
  try {
    return NextResponse.json(await modulesStore.getAttachments(entityType, params.get("entityId")));
  } catch (err) {
    return NextResponse.json({ error: friendlyApiError(err, "Could not load attachments.") }, { status: 500 });
  }
}

// POST multipart/form-data: file, entityType, entityId, entityLabel?, caption?
export const POST = withRequestKey(async function POST(req: Request) {
  let form: FormData;
  try {
    form = await req.formData();
  } catch {
    return NextResponse.json({ error: "Send the file as a form upload." }, { status: 400 });
  }
  const entityType = String(form.get("entityType") || "").toUpperCase() as AttachmentEntityType;
  if (!ENTITY_TYPES.includes(entityType)) return NextResponse.json({ error: "Unknown attachment type." }, { status: 400 });
  const { actor, denied } = await guard(req, entityType, "write");
  if (denied) return denied;

  const file = form.get("file");
  if (!file || typeof file === "string") return NextResponse.json({ error: "Choose a file to upload." }, { status: 400 });
  if (file.size > MAX_ATTACHMENT_BYTES) return NextResponse.json({ error: "Each file must be 5 MB or smaller." }, { status: 400 });

  try {
    const bytes = Buffer.from(await file.arrayBuffer());
    const attachment = await modulesStore.addAttachment({
      entityType,
      entityId: String(form.get("entityId") || ""),
      entityLabel: form.get("entityLabel") ? String(form.get("entityLabel")) : null,
      fileName: file.name,
      mimeType: file.type,
      bytes,
      caption: form.get("caption") ? String(form.get("caption")) : null,
      uploadedBy: actor.name || null,
    });
    return NextResponse.json(attachment, { status: 201 });
  } catch (err) {
    return NextResponse.json({ error: friendlyApiError(err, "Could not upload the file.") }, { status: 400 });
  }
});
