import { NextResponse } from "next/server";
import store from "@/lib/db/store";
import { getActorFromRequestAsync } from "@/lib/auth/serverAuth";
import { friendlyApiError } from "@/lib/db/friendlyError";
import { withRequestKey } from "@/lib/idempotency/server";

// Users (accounts and what each person may do) are Super Admin only.
export async function GET(req: Request) {
  const actor = await getActorFromRequestAsync(req);
  if (!actor.isAuthenticated) {
    return NextResponse.json(
      { error: "You are signed out. Please sign in again." },
      { status: 401 }
    );
  }
  if (actor.role !== "SUPER_ADMIN") {
    return NextResponse.json(
      { error: "You are not allowed to do this. Ask the owner." },
      { status: 403 }
    );
  }

  return NextResponse.json(await store.getUsers());
}

export const POST = withRequestKey(async function POST(req: Request) {
  const actor = await getActorFromRequestAsync(req);
  if (!actor.isAuthenticated) {
    return NextResponse.json(
      { error: "You are signed out. Please sign in again." },
      { status: 401 }
    );
  }
  if (actor.role !== "SUPER_ADMIN") {
    return NextResponse.json(
      { error: "You are not allowed to do this. Ask the owner." },
      { status: 403 }
    );
  }

  try {
    const body = await req.json().catch(() => ({}));
    const newUser = await store.createUser(body, actor.role);
    return NextResponse.json(newUser, { status: 201 });
  } catch (err: any) {
    return NextResponse.json({ error: friendlyApiError(err) }, { status: 400 });
  }
});
