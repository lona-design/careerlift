import "server-only";
import { z } from "zod";
import { setSessionCookie } from "../../../../server/auth-cookie.mts";
import { authEmail, authInput, empty } from "../../../../server/auth-http.mts";
import { verifyEmailCode } from "../../../../server/auth-verification.mts";
import { database } from "../../../../server/db.mts";

const verification = z.strictObject({
  email: authEmail,
  challengeId: z.uuidv4().toLowerCase(),
  purpose: z.enum(["SIGNUP", "LOGIN"]),
  code: z.string().regex(/^\d{6}$/),
});

export async function POST(request: Request) {
  try {
    const input = await authInput(request, verification);
    if (typeof input === "number") return empty(input);

    // Origin checks enforce HTTPS for secure cookies. The service validates
    // both HMAC keys during admission, before any challenge can be consumed.
    const result = await verifyEmailCode(database(), { ...input.data, ip: input.ip });
    if (result.status === "invalid") return empty(401);
    if (result.status === "throttled") {
      const response = empty(429);
      response.headers.set("Retry-After", String(result.retryAfterSeconds));
      return response;
    }
    const response = empty(204);
    setSessionCookie(response, result);
    return response;
  } catch {
    return empty(503);
  }
}
