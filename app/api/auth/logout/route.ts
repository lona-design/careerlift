import "server-only";
import type { NextRequest } from "next/server.js";
import { clearSessionCookie, readSessionCookie } from "../../../../server/auth-cookie.mts";
import { empty } from "../../../../server/auth-http.mts";
import { revokeSession } from "../../../../server/auth-logout.mts";

export async function POST(request: NextRequest) {
  const result = await revokeSession(request.headers, readSessionCookie(request));
  if (typeof result === "number") return empty(result);

  const response = empty(result.retryAfterSeconds ? 429 : 204);
  if (result.retryAfterSeconds) {
    response.headers.set("Retry-After", String(result.retryAfterSeconds));
  }
  clearSessionCookie(response);
  return response;
}
