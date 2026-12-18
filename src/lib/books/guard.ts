// The accounts screens (dashboard figures, expenses, payments made) are for
// the owner and accountant: Admin or Super Admin accounts.

import { NextResponse } from "next/server";
import { getActorFromRequestAsync, type RequestActor } from "@/lib/auth/serverAuth";

export async function requireOwnerOrAdmin(req: Request): Promise<{ actor: RequestActor; denied: null } | { actor: null; denied: NextResponse }> {
  const actor = await getActorFromRequestAsync(req);
  if (!actor.isAuthenticated) {
    return { actor: null, denied: NextResponse.json({ error: "Please sign in again." }, { status: 401 }) };
  }
  if (actor.role !== "ADMIN" && actor.role !== "SUPER_ADMIN") {
    return {
      actor: null,
      denied: NextResponse.json({ error: "Only the owner or an admin can use the accounts screens.", code: "PERMISSION_DENIED" }, { status: 403 }),
    };
  }
  return { actor, denied: null };
}
