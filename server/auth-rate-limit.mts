import "server-only";
import type { Prisma, PrismaClient, RateOperation } from "../generated/prisma/client.mts";
import { authSettings, emailIdentifier, ipIdentifier } from "./auth.mts";

export type RateDecision =
  | { allowed: true; retryAfterSeconds: 0 }
  | { allowed: false; retryAfterSeconds: number };

type CodeOperation = Extract<RateOperation, "REQUEST_CODE" | "VERIFY_CODE">;
type Subject = Prisma.AuthRateLimitOperationScopeSubjectDigestCompoundUniqueInput;

async function lockHistory(tx: Prisma.TransactionClient, subject: Subject) {
  await tx.authRateLimit.createMany({ data: [subject], skipDuplicates: true });
  const [row] = await tx.$queryRaw<{ admittedAt: Date[] }[]>`
    SELECT "admittedAt" FROM "AuthRateLimit"
    WHERE "operation" = ${subject.operation}::"RateOperation"
      AND "scope" = ${subject.scope}::"RateScope"
      AND "subjectDigest" = ${subject.subjectDigest}
    FOR UPDATE`;
  return row.admittedAt;
}

// D14 returns a delay instead of throwing so revocation can still commit.
export async function countLogout(tx: Prisma.TransactionClient, ip: string) {
  const subject: Subject = { operation: "LOGOUT", scope: "IP", subjectDigest: ipIdentifier(ip) };
  const events = await lockHistory(tx, subject);
  const now = Date.now();
  const cutoff = now - authSettings.rollingWindowMs;
  const recent = events.filter(event => event.getTime() > cutoff && event.getTime() <= now);
  if (recent.length >= authSettings.logout.ip) {
    const oldest = Math.min(...recent.map(event => event.getTime()));
    return Math.ceil((oldest - cutoff) / 1000);
  }
  await tx.authRateLimit.update({
    where: { operation_scope_subjectDigest: subject },
    data: { admittedAt: [...recent, new Date(now)] },
  });
  return 0;
}

// Roll back even newly inserted empty rows when the other scope is full.
class Throttled extends Error {
  readonly retryAfterSeconds: number;
  constructor(delayMs: number) {
    super("Authentication rate limit reached");
    this.retryAfterSeconds = Math.ceil(delayMs / 1000);
  }
}

// No signup/login dimension: both flows and all resends share the operation's keys.
// Issuance uses withAuthAdmission directly. Don't charge it twice.
export async function admitAuthRequest(
  db: PrismaClient, operation: CodeOperation, email: string, ip: string,
): Promise<RateDecision> {
  return withAuthAdmission<RateDecision>(db, operation, email, ip, async () => ({
    earliestMs: 0,
    apply: async () => ({ allowed: true, retryAfterSeconds: 0 }),
  }));
}

// Acquire any additional locks before reading the clock. Apply the change
// and charge both scopes in the same transaction, or roll back all three.
export async function withAuthAdmission<T>(
  db: PrismaClient, operation: CodeOperation, email: string, ip: string,
  prepare: (tx: Prisma.TransactionClient) => Promise<{
    earliestMs: number;
    apply: (now: number) => Promise<T>;
  }>,
): Promise<T | Extract<RateDecision, { allowed: false }>> {
  const limits = operation === "REQUEST_CODE" ? authSettings.requestCode : authSettings.verifyCode;
  const subjects: Subject[] = [
    { operation, scope: "EMAIL", subjectDigest: emailIdentifier(email) },
    { operation, scope: "IP", subjectDigest: ipIdentifier(ip) },
  ];

  try {
    return await db.$transaction(async tx => {
      const histories: Date[][] = [];
      // Always acquire EMAIL before IP, including when the keys don't exist yet.
      for (const subject of subjects) {
        histories.push(await lockHistory(tx, subject));
      }

      const pending = await prepare(tx);
      // Read the server clock after lock waits. The window is (now - 15 min, now].
      const now = Date.now();
      const cutoff = now - authSettings.rollingWindowMs;
      let retryMs = Math.max(0, pending.earliestMs - now);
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
      return pending.apply(now);
    }, { isolationLevel: "ReadCommitted" });
  } catch (error) {
    if (error instanceof Throttled) {
      return { allowed: false, retryAfterSeconds: error.retryAfterSeconds };
    }
    throw error;
  }
}
