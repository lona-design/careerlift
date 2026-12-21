import "server-only";
import type { NextRequest } from "next/server.js";
import { z } from "zod";
import { clearSessionCookie, readSessionCookie } from "../../../../server/auth-cookie.mts";
import { logoutSession } from "../../../../server/auth-session.mts";
import { database } from "../../../../server/db.mts";
import { empty, trustedOrigin } from "../../../../server/auth-http.mts";

const sessionToken = z.base64url().length(43);

export async function POST(request: NextRequest) {
  const origin = trustedOrigin();
  if (!origin) return empty(503);
  if (request.headers.get("origin") !== origin) return empty(403);

  try {
    const token = sessionToken.safeParse(readSessionCookie(request));
    if (token.success) await logoutSession(database(), token.data);
  } catch {
    // Keep the cookie available for retry if revocation could not be confirmed.
    return empty(503);
  }

  const response = empty(204);
  clearSessionCookie(response);
  return response;
}
