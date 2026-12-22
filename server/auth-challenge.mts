import "server-only";
import { randomUUID } from "node:crypto";
import type { EmailCodeChallenge, PrismaClient } from "../generated/prisma/client.mts";
import {
  authSettings, codeExpiresAt, digestCode, generateCode, matchesCode, normalizeEmail,
} from "./auth.mts";
import { withAuthAdmission } from "./auth-rate-limit.mts";

type ChallengeRequest = { email: string; ip: string } & (
  | { purpose: "SIGNUP"; name: string }
  | { purpose: "LOGIN" }
);

function freshCode(previous: EmailCodeChallenge | null) {
  // A new challenge ID alone wouldn't prevent the same six digits working again.
  for (let i = 0; i < 8; i++) {
    const code = generateCode();
    if (!previous || !matchesCode(previous, code, previous.codeDigest)) return code;
  }
  throw new Error("Could not generate a distinct code");
}

// Caller supplies validated input and a server-only handoff. Handoff failures
// happen after commit, so the cooldown and request limits still apply.
export async function issueEmailCode(
  db: PrismaClient, input: ChallengeRequest, onCode: (code: string) => void | Promise<void>,
) {
  const email = normalizeEmail(input.email);
  const { purpose, ip } = input;
  const pendingName = input.purpose === "SIGNUP" ? input.name.trim().toLowerCase() : null;
  const result = await withAuthAdmission(db, "REQUEST_CODE", email, ip, async tx => {
    // The email counter serializes first issuance even when no challenge exists.
    await tx.$queryRaw`SELECT 1 FROM "EmailCodeChallenge" WHERE "email" = ${email} FOR UPDATE`;
    const previous = await tx.emailCodeChallenge.findUnique({ where: { email } });
    return {
      earliestMs: previous ? previous.issuedAt.getTime() + authSettings.resendDelayMs : 0,
      async apply(now: number) {
        const issuedAt = new Date(now);
        const expiresAt = codeExpiresAt(issuedAt);
        const challengeId = randomUUID();
        const code = freshCode(previous);
        const data = {
          challengeId, purpose, pendingName, issuedAt, expiresAt, failedAttempts: 0,
          codeDigest: digestCode({ email, challengeId, purpose }, code),
        };
        await tx.emailCodeChallenge.upsert({
          where: { email }, create: { email, ...data }, update: data,
        });
        return {
          allowed: true as const, retryAfterSeconds: 0 as const, challengeId, expiresAt,
          handoff: () => onCode(code),
        };
      },
    };
  });
  if (!result.allowed) return result;
  const { handoff, ...metadata } = result;
  try {
    await handoff();
  } catch {
    // SMTP can fail after a resend. Preserve the cooldown and any newer code.
    await db.emailCodeChallenge.updateMany({
      where: { email, challengeId: metadata.challengeId },
      data: { codeDigest: null },
    });
    throw new Error("Code handoff failed.");
  }
  return metadata;
}
