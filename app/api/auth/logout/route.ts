import "server-only";
import type { NextRequest } from "next/server.js";
import { clearSessionCookie, readSessionCookie } from "../../../../server/auth-cookie.mts";
import { empty } from "../../../../server/auth-http.mts";
import { revokeSession } from "../../../../server/auth-logout.mts";

export async function POST(request: NextRequest) {
  const status = await revokeSession(request.headers.get("origin"), readSessionCookie(request));
  const response = empty(status);
  if (status === 204) clearSessionCookie(response);
  return response;
}
