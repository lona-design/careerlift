import "server-only";
import type {
  ChallengePurpose, EmailCodeChallenge, Prisma, PrismaClient,
} from "../generated/prisma/client.mts";
import {
  authSettings, digestSessionToken, generateSessionToken, isExpired, matchesCode, normalizeEmail,
} from "./auth.mts";
import { withAuthAdmission } from "./auth-rate-limit.mts";

type Verification = {
  email: string;
  ip: string;
  challengeId: string;
  purpose: ChallengePurpose;
  code: string;
};

async function resolveUser(tx: Prisma.TransactionClient, challenge: EmailCodeChallenge) {
  const { email, purpose, pendingName } = challenge;
  if (purpose === "LOGIN") {
    return tx.user.findUnique({ where: { email }, select: { id: true } });
  }
  if (!pendingName) return null;

  // Never convert a duplicate signup into a login or overwrite an existing user.
  const [created] = await tx.user.createManyAndReturn({
    data: [{ email, name: pendingName }],
    skipDuplicates: true,
    select: { id: true },
  });
  return created;
}

const invalid = { status: "invalid" } as const;

export async function verifyEmailCode(db: PrismaClient, input: Verification) {
  const email = normalizeEmail(input.email);
  const { challengeId, purpose, code, ip } = input;
  const result = await withAuthAdmission(db, "VERIFY_CODE", email, ip, async tx => {
    // Email and IP counters are locked first, just as for issuance.
    const [challenge] = await tx.$queryRaw<EmailCodeChallenge[]>`
      SELECT * FROM "EmailCodeChallenge" WHERE "email" = ${email} FOR UPDATE`;

    return {
      earliestMs: 0,
      async apply(now: number) {
        const issuedAt = new Date(now);
        const limit = authSettings.maxIncorrectAttempts;
        // Return normal failures to commit admission. Stale submissions must
        // not use up guesses on a replacement challenge.
        if (!challenge?.codeDigest || challenge.challengeId !== challengeId ||
            challenge.purpose !== purpose || challenge.failedAttempts >= limit ||
            isExpired(challenge.expiresAt, issuedAt)) {
          return invalid;
        }

        if (!matchesCode(challenge, code.trim(), challenge.codeDigest)) {
          const failedAttempts = challenge.failedAttempts + 1;
          await tx.emailCodeChallenge.update({
            where: { email },
            data: {
              failedAttempts,
              ...(failedAttempts === limit ? { codeDigest: null } : {}),
            },
          });
          return invalid;
        }

        await tx.emailCodeChallenge.update({
          where: { email },
          data: { codeDigest: null },
        });
        const user = await resolveUser(tx, challenge);
        if (!user) return invalid;

        const token = generateSessionToken();
        await tx.session.create({
          data: {
            userId: user.id,
            tokenDigest: digestSessionToken(token),
            issuedAt,
            lastActiveAt: issuedAt,
          },
        });
        return { status: "verified" as const, issuedAt, takeToken: () => token };
      },
    };
  });

  if ("allowed" in result) {
    return { status: "throttled" as const, retryAfterSeconds: result.retryAfterSeconds };
  }
  if (result.status === "invalid") return result;
  // The transaction has committed. Only the server cookie handler needs this token.
  return {
    status: result.status,
    issuedAt: result.issuedAt,
    token: result.takeToken(),
    // SIGNUP reaches this point only when createManyAndReturn inserted a user.
    welcomeEmail: purpose === "SIGNUP" ? email : null,
  };
}
