import "server-only";
import { randomUUID } from "node:crypto";
import { Client } from "pg";
import { z } from "zod";
import type { Prisma } from "../generated/prisma/client.mts";
import { withValidatedSession } from "./auth-session.mts";
import { connectionOptions, database } from "./db.mts";
import { requestAnswer } from "./ai-context.mts";
import { openrouter } from "./openrouter.mts";

const conversationFields = { id: true, createdAt: true };
const messageFields = { id: true, position: true, role: true, content: true, createdAt: true };
const draft = z.strictObject({
  conversationId: z.uuid(),
  content: z.string().refine(value => value.trim().length > 0),
});
type Draft = z.infer<typeof draft>;

class ChatError extends Error {}

async function authorized<T>(
  token: unknown,
  operation: (tx: Prisma.TransactionClient, ownerId: string) => Promise<T>,
) {
  try {
    const result = await withValidatedSession(database(), token, operation);
    if (result === null) throw new ChatError("Authentication required.");
    return result;
  } catch (error) {
    if (error instanceof ChatError) throw error;
    throw new ChatError("Chat storage unavailable.");
  }
}

export function createConversation(token: unknown) {
  return authorized(token, (tx, ownerId) => tx.conversation.create({
    data: { ownerId },
    select: conversationFields,
  }));
}

export function listConversations(token: unknown) {
  return authorized(token, (tx, ownerId) => tx.conversation.findMany({
    where: { ownerId, deletedAt: null },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    select: conversationFields,
  }));
}

// Serialize against changes to ownership, deletion and the message tail.
// At ReadCommitted, the next statement sees the previous writer's commit.
async function lockActiveChat(tx: Prisma.TransactionClient, ownerId: string, conversationId: string) {
  if (!z.uuid().safeParse(conversationId).success) throw new ChatError("Conversation unavailable.");
  const [owned] = await tx.$queryRaw<{ id: string }[]>`
    SELECT id FROM "Conversation"
    WHERE id = ${conversationId}::uuid AND "ownerId" = ${ownerId}::uuid
      AND "deletedAt" IS NULL FOR UPDATE`;
  if (!owned) throw new ChatError("Conversation unavailable.");
}

export function readMessages(token: unknown, conversationId: string) {
  return authorized(token, async (tx, ownerId) => {
    await lockActiveChat(tx, ownerId, conversationId);
    return tx.message.findMany({
      where: { conversationId },
      orderBy: { position: "asc" },
      select: messageFields,
    });
  });
}

// Fetch history before appending the current request, which occupies slot ten.
export function readConversationContext(token: unknown, conversationId: string) {
  return contextSnapshot(token, conversationId);
}

function contextSnapshot(token: unknown, conversationId: string, requestId?: string) {
  return authorized(token, async (tx, ownerId) => {
    await lockActiveChat(tx, ownerId, conversationId);
    if (requestId) {
      const duplicate = await tx.message.findFirst({
        where: { id: requestId, conversation: { ownerId, deletedAt: null } },
        select: { id: true },
      });
      if (duplicate) throw new ChatError("Duplicate message.");
    }
    const latest = await tx.message.findMany({
      where: { conversationId },
      orderBy: { position: "desc" },
      take: 9,
      select: { id: true, role: true, content: true },
    });
    return latest.reverse();
  });
}

const singleConfirmation = z.strictObject({
  scope: z.literal("conversation"),
  conversationId: z.uuid(),
  confirmed: z.literal(true),
});
const historyConfirmation = z.strictObject({
  scope: z.literal("history"),
  confirmed: z.literal(true),
});

export function deleteConversation(token: unknown, input: unknown) {
  return authorized(token, async (tx, ownerId) => {
    const confirmation = singleConfirmation.safeParse(input);
    if (!confirmation.success) throw new ChatError("Conversation confirmation required.");
    const id = confirmation.data.conversationId;
    await lockActiveChat(tx, ownerId, id);
    const result = await tx.conversation.updateMany({
      where: { id, ownerId, deletedAt: null },
      data: { deletedAt: new Date() },
    });
    if (result.count !== 1) throw new ChatError("Conversation unavailable.");
  });
}

export function clearConversationHistory(token: unknown, input: unknown) {
  return authorized(token, async (tx, ownerId) => {
    if (!historyConfirmation.safeParse(input).success) {
      throw new ChatError("History confirmation required.");
    }
    // One UPDATE locks the matching rows against FOR UPDATE in reads and appends.
    // Already marked rows retain their original timestamps, even on repeated clears.
    await tx.conversation.updateMany({
      where: { ownerId, deletedAt: null },
      data: { deletedAt: new Date() },
    });
  });
}

function append(token: unknown, input: Draft, role: "user" | "assistant", id: string) {
  return authorized(token, async (tx, ownerId) => {
    const parsed = draft.safeParse(input);
    if (!parsed.success || !z.uuid().safeParse(id).success) throw new ChatError("Invalid message.");
    const { conversationId, content } = parsed.data;

    await lockActiveChat(tx, ownerId, conversationId);
    const last = await tx.message.findFirst({
      where: { conversationId }, orderBy: { position: "desc" }, select: { position: true },
    });
    const position = (last?.position ?? 0) + 1;
    const inserted = await tx.message.createManyAndReturn({
      data: [{ id, conversationId, position, role, content }],
      select: messageFields,
      skipDuplicates: true,
    });
    if (!inserted.length) throw new ChatError("Duplicate message.");
    return inserted[0];
  });
}

// IDs may be reserved by server code before context construction. The input
// object cannot supply an ID, author, position, role or provider metadata.
export function appendUserMessage(token: unknown, input: Draft, id: string = randomUUID()) {
  return append(token, input, "user", id);
}

// Only server-generated replies may use this path. Never dispatch on a client role.
export function appendAssistantMessage(token: unknown, input: Draft, id: string = randomUUID()) {
  return append(token, input, "assistant", id);
}

// The caller reserves one UUID for a submission and reuses it on resubmission.
// A dedicated connection owns only a session advisory lock for that UUID.
// No transaction, session row or conversation row stays locked across fetch.
export async function sendMessage(token: unknown, input: unknown, requestId: unknown) {
  const parsed = draft.safeParse(input);
  const key = z.uuid().safeParse(requestId);
  if (!parsed.success || !key.success) throw new ChatError("Invalid message.");
  const { conversationId, content } = parsed.data;
  const id = key.data.toLowerCase();
  await authorized(token, (tx, ownerId) => lockActiveChat(tx, ownerId, conversationId));

  const guard = new Client(connectionOptions());
  let disconnected = false;
  guard.on("error", () => { disconnected = true; });
  try {
    await guard.connect();
    const lock = await guard.query<{ acquired: boolean }>(
      "SELECT pg_try_advisory_lock(hashtextextended($1, 0)) AS acquired", ["chat:" + id],
    );
    if (!lock.rows[0].acquired) throw new ChatError("Duplicate message.");
    // Check after acquiring the guard in case an earlier attempt just committed.
    const history = await contextSnapshot(token, conversationId, id);
    const tail = history.at(-1)?.id;

    const current = { id, role: "user" as const, content };
    const answer = await requestAnswer(openrouter, { history, current }).catch(() => {
      throw new ChatError("Couldn’t complete the answer.");
    });
    if (disconnected) throw new ChatError("Chat storage unavailable.");

    // Only the adapter's complete visible answer crosses the persistence boundary.
    return await authorized(token, async (tx, ownerId) => {
      await lockActiveChat(tx, ownerId, conversationId);
      const last = await tx.message.findFirst({
        where: { conversationId },
        orderBy: { position: "desc" },
        select: { id: true, position: true },
      });
      if (last?.id !== tail) throw new ChatError("Conversation changed. Reload the chat.");
      const position = (last?.position ?? 0) + 1;
      await tx.message.create({
        data: { ...current, conversationId, position },
        select: { id: true },
      });
      return tx.message.create({
        data: { conversationId, position: position + 1, role: "assistant", content: answer.text },
        select: messageFields,
      });
    });
  } catch (error) {
    if (error instanceof ChatError) throw error;
    throw new ChatError("Chat storage unavailable.");
  } finally {
    // Closing the unpooled connection releases the guard even on failure.
    await guard.end().catch(() => {});
  }
}
