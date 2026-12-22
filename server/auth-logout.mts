import "server-only";
import { z } from "zod";
import { countLogout } from "./auth-rate-limit.mts";
import { clientIP, trustedOrigin } from "./auth-http.mts";
import { logoutSession } from "./auth-session.mts";
import { database } from "./db.mts";

const sessionToken = z.base64url().length(43);

export async function revokeSession(headers: Headers, value: unknown) {
  const expected = trustedOrigin();
  if (!expected) return 503;
  if (headers.get("origin") !== expected) return 403;
  const ip = clientIP(headers);
  if (!ip) return 503;

  try {
    const token = sessionToken.safeParse(value);
    return await database().$transaction(async tx => {
      const retryAfterSeconds = await countLogout(tx, ip);
      if (token.success) await logoutSession(tx, token.data);
      return { retryAfterSeconds };
    }, { isolationLevel: "ReadCommitted" });
  } catch {
    return 503;
  }
}
