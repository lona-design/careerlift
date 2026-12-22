import "server-only";
import type { NextRequest, NextResponse } from "next/server.js";
import type { verifyEmailCode } from "./auth-verification.mts";
import { authSettings } from "./auth.mts";

type Verified = Extract<Awaited<ReturnType<typeof verifyEmailCode>>, { status: "verified" }>;

function cookieOptions() {
  const secure = process.env.NODE_ENV !== "development";
  return {
    name: secure ? "__Host-careerlift_session" : "careerlift_session",
    httpOnly: true,
    sameSite: "lax" as const,
    path: "/",
    secure,
  };
}

export function readSessionCookie(request: { cookies: Pick<NextRequest["cookies"], "get"> }) {
  return request.cookies.get(cookieOptions().name)?.value;
}

// Only set on sign-in. The database still checks both deadlines on every use.
export function setSessionCookie(response: NextResponse, session: Verified) {
  const expires = new Date(session.issuedAt.getTime() + authSettings.sessionAbsoluteMs);
  response.cookies.set({ ...cookieOptions(), value: session.token, expires });
}

export function clearSessionCookie(response: { cookies: Pick<NextResponse["cookies"], "set"> }) {
  response.cookies.set({ ...cookieOptions(), value: "", expires: new Date(0), maxAge: 0 });
}
