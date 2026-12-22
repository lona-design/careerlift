import "server-only";
import { z } from "zod";
import { authSettings } from "../../../../server/auth.mts";
import { issueEmailCode } from "../../../../server/auth-challenge.mts";
import { authEmail, authInput, empty } from "../../../../server/auth-http.mts";
import { database } from "../../../../server/db.mts";
import { sendLoginCode, smtpConfigured } from "../../../../server/smtp.mts";

const codeRequest = z.discriminatedUnion("purpose", [
  z.strictObject({ email: authEmail, purpose: z.literal("LOGIN") }),
  z.strictObject({
    email: authEmail,
    purpose: z.literal("SIGNUP"),
    name: z.string().trim().min(1).regex(/^[^\p{Cc}]+$/u).toLowerCase(),
  }),
]);

export async function POST(request: Request) {
  try {
    const input = await authInput(request, codeRequest);
    if (typeof input === "number") return empty(input);
    if (!smtpConfigured()) return empty(503);

    // Account eligibility is checked only during verification.
    const result = await issueEmailCode(database(), { ...input.data, ip: input.ip },
      code => sendLoginCode(input.data.email, code));
    if (!result.allowed) {
      const response = empty(429);
      response.headers.set("Retry-After", String(result.retryAfterSeconds));
      return response;
    }

    const { challengeId, expiresAt } = result;
    const issued = expiresAt.getTime() - authSettings.codeLifetimeMs;
    const resendAt = new Date(issued + authSettings.resendDelayMs);
    return Response.json({ challengeId, expiresAt, resendAt }, {
      headers: { "Cache-Control": "no-store" },
    });
  } catch {
    return empty(503);
  }
}
