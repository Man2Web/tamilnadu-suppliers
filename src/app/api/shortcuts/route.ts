// ============================================================================
// TAMILNADU SUPPLIERS - MY KEYBOARD SHORTCUTS
// GET: the signed-in person's own shortcuts (null = never saved, the standard ones apply).
// PUT { shortcuts: [{ key, href }, ...] }: save their own list; { shortcuts: null } = back to the standard ones.
// Only ever the signed-in person's own row: there is no user id in the request.
// ============================================================================

import { NextResponse } from "next/server";
import { getActorFromRequestAsync, requireAuthenticatedAsync } from "@/lib/auth/serverAuth";
import { friendlyApiError } from "@/lib/db/friendlyError";
import { getUserShortcuts, saveUserShortcuts } from "@/lib/db/shortcutsStore";
import { checkShortcuts, DEFAULT_SHORTCUTS } from "@/lib/shortcuts";
import { shortcutTargets } from "@/components/layout/menuLinks";
import { withRequestKey } from "@/lib/idempotency/server";

const noStore = { "Cache-Control": "no-store" };

export async function GET(req: Request) {
  const denied = await requireAuthenticatedAsync(req);
  if (denied) return denied;
  try {
    const actor = await getActorFromRequestAsync(req);
    const shortcuts = await getUserShortcuts(String(actor.userId));
    return NextResponse.json({ shortcuts, defaults: DEFAULT_SHORTCUTS }, { headers: noStore });
  } catch (err) {
    return NextResponse.json({ error: friendlyApiError(err, "Could not load your shortcuts.") }, { status: 500, headers: noStore });
  }
}

export const PUT = withRequestKey(async function PUT(req: Request) {
  const denied = await requireAuthenticatedAsync(req);
  if (denied) return denied;
  try {
    const actor = await getActorFromRequestAsync(req);
    const body = await req.json().catch(() => null);
    if (!body || typeof body !== "object" || !("shortcuts" in body)) {
      return NextResponse.json({ error: "The shortcut list could not be read. Please try again." }, { status: 400, headers: noStore });
    }

    if (body.shortcuts === null) {
      await saveUserShortcuts(String(actor.userId), null);
      return NextResponse.json({ shortcuts: null, defaults: DEFAULT_SHORTCUTS }, { headers: noStore });
    }

    // A shortcut may only open a page in this person's own menu (owner/admin: sidebar; staff: top menu)
    const targets = shortcutTargets({
      isAdmin: actor.role === "ADMIN" || actor.role === "SUPER_ADMIN",
      isSuperAdmin: actor.role === "SUPER_ADMIN",
      hasPermission: (p) => actor.hasPermission(p),
    });
    const checked = checkShortcuts(body.shortcuts, targets.map((t) => t.href));
    if (!checked.ok) return NextResponse.json({ error: checked.error }, { status: 400, headers: noStore });

    await saveUserShortcuts(String(actor.userId), checked.shortcuts);
    return NextResponse.json({ shortcuts: checked.shortcuts, defaults: DEFAULT_SHORTCUTS }, { headers: noStore });
  } catch (err) {
    return NextResponse.json({ error: friendlyApiError(err, "Could not save your shortcuts.") }, { status: 400, headers: noStore });
  }
});
