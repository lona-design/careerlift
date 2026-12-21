import "server-only";
import type { Prisma, PrismaClient, RateOperation } from "../generated/prisma/client.mts";
import { authSettings, emailIdentifier, ipIdentifier } from "./auth.mts";

export type RateDecision =
  | { allowed: true; retryAfterSeconds: 0 }
  | { allowed: false; retryAfterSeconds: number };

type Subject = Prisma.AuthRateLimitOperationScopeSubjectDigestCompoundUniqueInput;

// Roll back even newly inserted empty rows when the other scope is full.
class Throttled extends Error {
  readonly retryAfterSeconds: number;
  constructor(delayMs: number) {
    super("Authentication rate limit reached");
    this.retryAfterSeconds = Math.ceil(delayMs / 1000);
  }
}

// No signup/login dimension: both flows and all resends share the operation's keys.
// Call once per validated submission, before checking a submitted code.
export async function admitAuthRequest(
  db: PrismaClient, operation: RateOperation, email: string, ip: string,
): Promise<RateDecision> {
  const limits = operation === "REQUEST_CODE" ? authSettings.requestCode : authSettings.verifyCode;
  const subjects: Subject[] = [
    { operation, scope: "EMAIL", subjectDigest: emailIdentifier(email) },
    { operation, scope: "IP", subjectDigest: ipIdentifier(ip) },
  ];

  try {
    await db.$transaction(async tx => {
      const histories: Date[][] = [];
      // Always acquire EMAIL before IP, including when the keys don't exist yet.
      for (const subject of subjects) {
        await tx.authRateLimit.createMany({ data: [subject], skipDuplicates: true });
        const [row] = await tx.$queryRaw<{ admittedAt: Date[] }[]>`
          SELECT "admittedAt" FROM "AuthRateLimit"
          WHERE "operation" = ${operation}::"RateOperation"
            AND "scope" = ${subject.scope}::"RateScope"
            AND "subjectDigest" = ${subject.subjectDigest}
          FOR UPDATE`;
        histories.push(row.admittedAt);
      }

      // Read the server clock after lock waits. The window is (now - 15 min, now].
      const now = Date.now();
      const cutoff = now - authSettings.rollingWindowMs;
      let retryMs = 0;
      const active = histories.map((events, index) => {
        const limit = subjects[index].scope === "EMAIL" ? limits.email : limits.ip;
        const recent = events.filter(event => event.getTime() > cutoff && event.getTime() <= now);
        if (recent.length >= limit) {
          const oldest = Math.min(...recent.map(event => event.getTime()));
          retryMs = Math.max(retryMs, oldest - cutoff);
        }
        return recent;
      });
      if (retryMs > 0) throw new Throttled(retryMs);

      for (const [index, subject] of subjects.entries()) {
        await tx.authRateLimit.update({
          where: { operation_scope_subjectDigest: subject },
          data: { admittedAt: [...active[index], new Date(now)] },
        });
      }
    }, { isolationLevel: "ReadCommitted" });
    return { allowed: true, retryAfterSeconds: 0 };
  } catch (error) {
    if (error instanceof Throttled) {
      return { allowed: false, retryAfterSeconds: error.retryAfterSeconds };
    }
    throw error;
  }
}
