import "server-only";
import type { PrismaClient, Session } from "../generated/prisma/client.mts";
import { digestSessionToken, isExpired, sessionExpiresAt } from "./auth.mts";

type SessionState = Pick<Session, "userId" | "issuedAt" | "lastActiveAt">;

function tokenKey(token: unknown) {
  // Require the canonical unpadded base64url encoding of exactly 32 bytes.
  if (typeof token !== "string" || token.length !== 43) return null;
  if (Buffer.from(token, "base64url").toString("base64url") !== token) return null;
  return digestSessionToken(token);
}

export async function validateSession(db: PrismaClient, token: unknown) {
  const tokenDigest = tokenKey(token);
  if (!tokenDigest) return null;

  return db.$transaction(async tx => {
    // Logout deletes this same row. A validator waiting behind a committed
    // delete sees no session, and a refresh never inserts a replacement.
    const [session] = await tx.$queryRaw<SessionState[]>`
      SELECT "userId", "issuedAt", "lastActiveAt"
      FROM "Session" WHERE "tokenDigest" = ${tokenDigest}
      FOR UPDATE`;
    if (!session) return null;

    const { userId, issuedAt, lastActiveAt } = session;
    const now = new Date(Date.now());
    if (isExpired(sessionExpiresAt(issuedAt, lastActiveAt), now)) return null;

    if (now > lastActiveAt) {
      await tx.session.update({
        where: { tokenDigest },
        data: { lastActiveAt: now },
        select: { userId: true },
      });
    }
    return { userId };
  }, { isolationLevel: "ReadCommitted" });
}

export async function logoutSession(db: Pick<PrismaClient, "session">, token: unknown) {
  const tokenDigest = tokenKey(token);
  if (!tokenDigest) return;
  await db.session.deleteMany({ where: { tokenDigest } });
}
