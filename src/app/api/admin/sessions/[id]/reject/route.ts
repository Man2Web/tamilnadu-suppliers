import { NextResponse } from "next/server";
import store from "@/lib/db/store";
import { getActorFromRequestAsync } from "@/lib/auth/serverAuth";
import { friendlyApiError } from "@/lib/db/friendlyError";
import { withRequestKey } from "@/lib/idempotency/server";

export const POST = withRequestKey(async function POST(
  req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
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
    const { id: sessionId } = await params;
    const session = await store.getSession(sessionId);

    if (!session) {
      return NextResponse.json(
        { error: "Session not found." },
        { status: 404 }
      );
    }

    if (session.status !== "ACTIVE") {
      return NextResponse.json(
        { error: `Session is already ${session.status}. Only ACTIVE sessions can be rejected.` },
        { status: 400 }
      );
    }

    // Safety guard: Super Admin cannot reject their own current active session
    if (session.id === actor.sessionId) {
      return NextResponse.json(
        { error: "You cannot sign yourself out from here. Use Sign out in the menu." },
        { status: 400 }
      );
    }

    const updatedSession = await store.rejectSession(sessionId, actor);

    return NextResponse.json({
      success: true,
      message: `${updatedSession.userName} is signed out.`,
      session: updatedSession,
    });
  } catch (err: any) {
    return NextResponse.json(
      { error: friendlyApiError(err, "Failed to reject session.") },
      { status: 400 }
    );
  }
});
