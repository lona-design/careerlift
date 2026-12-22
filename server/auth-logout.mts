import "server-only";
import { z } from "zod";
import { trustedOrigin } from "./auth-http.mts";
import { logoutSession } from "./auth-session.mts";
import { database } from "./db.mts";

const sessionToken = z.base64url().length(43);

// The route and Server Action may clear the cookie only after a 204 result.
export async function revokeSession(origin: string | null, value: unknown) {
  const expected = trustedOrigin();
  if (!expected) return 503;
  if (origin !== expected) return 403;

  try {
    const token = sessionToken.safeParse(value);
    if (token.success) await logoutSession(database(), token.data);
    return 204;
  } catch {
    return 503;
  }
}
