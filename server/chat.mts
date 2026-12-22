import "server-only";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import type { Prisma } from "../generated/prisma/client.mts";
import { withValidatedSession } from "./auth-session.mts";
import { database } from "./db.mts";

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
  return authorized(token, async (tx, ownerId) => {
    await lockActiveChat(tx, ownerId, conversationId);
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
