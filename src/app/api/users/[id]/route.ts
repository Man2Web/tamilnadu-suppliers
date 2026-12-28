import { NextResponse } from "next/server";
import store from "@/lib/db/store";
import { getActorFromRequestAsync } from "@/lib/auth/serverAuth";
import { friendlyApiError } from "@/lib/db/friendlyError";
import { withRequestKey } from "@/lib/idempotency/server";

export async function GET(
  req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;
  const actor = await getActorFromRequestAsync(req);
  if (!actor.isAuthenticated) {
    return NextResponse.json({ error: "You are signed out. Please sign in again." }, { status: 401 });
  }
  if (actor.role !== "SUPER_ADMIN") {
    return NextResponse.json(
      { error: "You are not allowed to do this. Ask the owner." },
      { status: 403 }
    );
  }

  const user = await store.getUser(id);
  if (!user) {
    return NextResponse.json({ error: "User not found" }, { status: 404 });
  }

  return NextResponse.json(user);
}

export const PUT = withRequestKey(async function PUT(
  req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;
  const actor = await getActorFromRequestAsync(req);
  if (!actor.isAuthenticated) {
    return NextResponse.json({ error: "You are signed out. Please sign in again." }, { status: 401 });
  }
  const isSelf = actor.userId === id;
  // Anyone may edit their own profile (My Account); other accounts are Super Admin only (as in updateUser)
  if (!isSelf && actor.role !== "SUPER_ADMIN") {
    return NextResponse.json(
      { error: "Only the owner can change other accounts." },
      { status: 403 }
    );
  }

  try {
    const body = await req.json().catch(() => null);
    if (!body || typeof body !== "object" || Array.isArray(body)) {
      return NextResponse.json({ error: "Nothing to save." }, { status: 400 });
    }
    // A password is only ever set through `password` (hashed by the store), never as a ready-made hash
    delete body.passwordHash;
    delete body.id;

    if (isSelf && actor.role !== "SUPER_ADMIN") {
      // My Account: only name, phone, email and username
      const updated = await store.updateOwnProfile(id, body);
      return NextResponse.json(updated);
    }

    if (isSelf) {
      // The owner must not lock themselves out
      if (body.status !== undefined && body.status !== "ACTIVE") {
        return NextResponse.json({ error: "You cannot switch off your own account." }, { status: 400 });
      }
      if (body.role !== undefined && body.role !== "SUPER_ADMIN") {
        return NextResponse.json({ error: "You cannot lower your own role." }, { status: 400 });
      }
      if (body.password !== undefined && body.password !== null && body.password !== "") {
        return NextResponse.json({ error: "To change your own password, use My account, Change password." }, { status: 400 });
      }
    }

    const updated = await store.updateUser(id, body, actor.role);
    return NextResponse.json(updated);
  } catch (err: any) {
    return NextResponse.json({ error: friendlyApiError(err) }, { status: 400 });
  }
});

export const DELETE = withRequestKey(async function DELETE(
  req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;
  const actor = await getActorFromRequestAsync(req);
  if (!actor.isAuthenticated) {
    return NextResponse.json({ error: "You are signed out. Please sign in again." }, { status: 401 });
  }
  if (actor.role !== "SUPER_ADMIN") {
    return NextResponse.json(
      { error: "You are not allowed to do this. Ask the owner." },
      { status: 403 }
    );
  }

  if (actor.userId === id) {
    return NextResponse.json({ error: "You cannot delete your own account." }, { status: 400 });
  }

  try {
    const result = await store.deleteUser(id, actor.role);
    return NextResponse.json(result);
  } catch (err: any) {
    return NextResponse.json({ error: friendlyApiError(err) }, { status: 400 });
  }
});

export const PATCH = withRequestKey(async function PATCH(
  req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;
  const actor = await getActorFromRequestAsync(req);
  if (!actor.isAuthenticated) {
    return NextResponse.json({ error: "You are signed out. Please sign in again." }, { status: 401 });
  }
  if (actor.role !== "SUPER_ADMIN") {
    return NextResponse.json(
      { error: "You are not allowed to do this. Ask the owner." },
      { status: 403 }
    );
  }

  try {
    const body = await req.json().catch(() => ({}));
    if (body.action === "toggle-status") {
      if (actor.userId === id) {
        return NextResponse.json({ error: "You cannot switch off your own account." }, { status: 400 });
      }
      const updated = await store.toggleUserStatus(id, actor.role);
      return NextResponse.json(updated);
    }
    if (body.action === "reset-password") {
      if (!body.password) {
        return NextResponse.json({ error: "New password is required" }, { status: 400 });
      }
      const result = await store.resetUserPassword(id, body.password, actor.role);
      return NextResponse.json(result);
    }

    return NextResponse.json({ error: "Invalid action" }, { status: 400 });
  } catch (err: any) {
    return NextResponse.json({ error: friendlyApiError(err) }, { status: 400 });
  }
});
