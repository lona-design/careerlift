import "server-only";
import { NextResponse, type NextRequest } from "next/server.js";
import { clearSessionCookie, readSessionCookie } from "../../../../server/auth-cookie.mts";
import { logoutSession } from "../../../../server/auth-session.mts";
import { database } from "../../../../server/db.mts";

function trustedOrigin() {
  const development = process.env.NODE_ENV === "development";
  const configured = process.env.APP_ORIGIN ?? (development ? "http://127.0.0.1:3000" : "");
  if (!URL.canParse(configured)) return null;
  const url = new URL(configured);
  if (url.origin !== configured) return null;
  if (url.protocol === "https:") return configured;
  const local = ["127.0.0.1", "localhost", "[::1]"].includes(url.hostname);
  return development && local && url.protocol === "http:" ? configured : null;
}

function empty(status: number) {
  return new NextResponse(null, { status, headers: { "Cache-Control": "no-store" } });
}

export async function POST(request: NextRequest) {
  const origin = trustedOrigin();
  if (!origin) return empty(503);
  if (request.headers.get("origin") !== origin) return empty(403);

  try {
    const token = readSessionCookie(request);
    if (token) await logoutSession(database(), token);
  } catch {
    // Keep the cookie available for retry if revocation could not be confirmed.
    return empty(503);
  }

  const response = empty(204);
  clearSessionCookie(response);
  return response;
}
