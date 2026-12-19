// ============================================================================
// TAMILNADU SUPPLIERS - CURRENT AUTHENTICATED USER ROUTE
// Returns authenticated user details and active role permissions
// ============================================================================

import { NextRequest, NextResponse } from "next/server";
import { getActorFromRequestAsync } from "@/lib/auth/serverAuth";
import { SESSION_COOKIE_NAME, isCookieSecureForRequest } from "@/lib/auth/session";
import { friendlyApiError } from "@/lib/db/friendlyError";

export async function GET(req: NextRequest) {
  try {
    const actor = await getActorFromRequestAsync(req);
    const isSecure = isCookieSecureForRequest(req);

    if (actor.isSessionRejected) {
      const response = NextResponse.json(
        {
          authenticated: false,
          isSessionRejected: true,
          error: "Your session has been terminated by the Super Admin.",
          code: "SESSION_REJECTED",
        },
        { status: 401 }
      );
      response.cookies.set({
        name: SESSION_COOKIE_NAME,
        value: "",
        httpOnly: true,
        secure: isSecure,
        sameSite: "lax",
        path: "/",
        maxAge: 0,
        expires: new Date(0),
      });
      return response;
    }

    if (!actor.isAuthenticated || !actor.user) {
      const response = NextResponse.json(
        {
          authenticated: false,
          user: null,
        },
        { status: 401 }
      );
      response.cookies.set({
        name: SESSION_COOKIE_NAME,
        value: "",
        httpOnly: true,
        secure: isSecure,
        sameSite: "lax",
        path: "/",
        maxAge: 0,
        expires: new Date(0),
      });
      return response;
    }

    return NextResponse.json({
      authenticated: true,
      user: {
        id: actor.user.id,
        name: actor.user.name,
        email: actor.user.email,
        // My Account shows and saves the username; without it the box was always empty
        username: actor.user.username,
        phone: actor.user.phone,
        role: actor.user.role,
        status: actor.user.status,
        permissions: actor.user.permissions,
        mustChangePassword: !!actor.user.mustChangePassword,
      },
    });
  } catch (error: any) {
    console.error("GET /api/auth/me error:", error);
    return NextResponse.json(
      { error: friendlyApiError(error, "Failed to resolve session.") },
      { status: 500 }
    );
  }
}
