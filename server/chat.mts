import "server-only";
import { createHash, randomUUID } from "node:crypto";
import { z } from "zod";
import { hasContactDetails } from "../shared/synthetic.mts";
import type { Prisma } from "../generated/prisma/client.mts";
import { withValidatedSession } from "./auth-session.mts";
import { digestSessionToken, isExpired, sessionExpiresAt } from "./auth.mts";
import { database } from "./db.mts";
import { requestAnswer } from "./ai-context.mts";
import { plainAssistantText } from "./assistant-text.mts";
import { openrouter, OpenRouterError, model, streamingOpenRouter, type Preview } from "./openrouter.mts";

export const developmentChat = {
  enabled() {
    return process.env.NODE_ENV === "development" && process.env.CAREERLIFT_DEV_CHAT === "enabled";
  },
};

const conversationFields = { id: true, createdAt: true };
const messageFields = { id: true, position: true, role: true, content: true, createdAt: true };
const draft = z.strictObject({
  conversationId: z.uuid(),
  content: z.string().refine(value => value.trim().length > 0),
});
type Draft = z.infer<typeof draft>;
const syntheticDraft = draft.extend({
  acknowledged: z.literal(true),
  reviewedThrough: z.uuid().nullable(),
});
type Turn = { id: string; role: string; content: string };

// Only this worker's acknowledged, committed exchanges can become outgoing history.
// The development route and page have separate module instances in the same worker.
const worker = globalThis as typeof globalThis & { careerLiftReviewed?: Map<string, string> };
const reviewed = worker.careerLiftReviewed ??= new Map<string, string>();
function fingerprint(messages: Turn[]) {
  const context = messages.slice(-9).map(({ id, role, content }) => [id, role, content]);
  return createHash("sha256").update(JSON.stringify(context)).digest("hex");
}

export function syntheticHistory(id: string, messages: Turn[]) {
  return !messages.length || (reviewed.get(id) === fingerprint(messages) &&
    messages.slice(-9).every(row => !hasContactDetails(row.content)));
}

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
  return contextSnapshot(token, conversationId).then(snapshot => snapshot.history);
}

function contextSnapshot(
  token: unknown, conversationId: string, requestId?: string, reviewedThrough?: string | null,
  recoverContent?: string,
) {
  return authorized(token, async (tx, ownerId) => {
    await lockActiveChat(tx, ownerId, conversationId);
    if (requestId) {
      const duplicate = await tx.message.findFirst({
        where: { id: requestId, conversation: { ownerId, deletedAt: null } },
        select: { conversationId: true, role: true, content: true, position: true },
      });
      // A lost response may leave the client acknowledging the pre-commit tail.
      // Recover only an exact committed pair, before checking the new day's slots.
      if (duplicate?.role === "user" && duplicate.conversationId === conversationId &&
          duplicate.content === recoverContent) {
        const committed = await tx.generationAttempt.findFirst({
          where: { requestId, ownerId, state: "COMMITTED", request: { conversationId } },
          select: { id: true },
        });
        const recovered = committed && await tx.message.findFirst({
          where: { conversationId, position: duplicate.position + 1, role: "assistant" },
          select: messageFields,
        });
        if (recovered) return { history: [], attempt: null, recovered };
      }
      if (duplicate) throw new ChatError("Duplicate message.");
    }
    const latest = await tx.message.findMany({
      where: { conversationId },
      orderBy: { position: "desc" },
      take: 9,
      select: { id: true, role: true, content: true },
    });
    const history = latest.reverse();
    if (requestId && reviewedThrough !== (history.at(-1)?.id ?? null)) {
      throw new ChatError("Conversation changed. Review the new messages.");
    }
    if (requestId && !syntheticHistory(conversationId, history)) {
      throw new ChatError("Start a new synthetic chat.");
    }
    const attempt = requestId ? await reserve(tx, ownerId, conversationId, requestId) : null;
    return { history, attempt };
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
    const storedText = role === "assistant" ? plainAssistantText(content) : content;

    await lockActiveChat(tx, ownerId, conversationId);
    const last = await tx.message.findFirst({
      where: { conversationId }, orderBy: { position: "desc" }, select: { position: true },
    });
    const position = (last?.position ?? 0) + 1;
    const inserted = await tx.message.createManyAndReturn({
      data: [{ id, conversationId, position, role, content: storedText }],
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

type Tx = Prisma.TransactionClient;
const ist = new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Kolkata" });

export const allowanceClock = {
  async now(tx: Tx) {
    const [row] = await tx.$queryRaw<{ time: Date }[]>`SELECT clock_timestamp()::timestamptz(3) AS time`;
    return row.time;
  },
};

const slots = [1, 2, 3];

export function chatAllowance(token: unknown) {
  return authorized(token, async (tx, ownerId) => {
    const now = await allowanceClock.now(tx);
    const day = ist.format(now);
    const occupied = await tx.generationAttempt.findMany({
      where: { ownerId, dayIst: new Date(day), OR: [
        { state: "COMMITTED" }, { state: "RESERVED", expiresAt: { gt: now } },
      ] },
      select: { state: true, expiresAt: true },
    });
    const held = occupied.filter(row => row.state === "RESERVED");
    const midnight = Date.parse(day + "T00:00:00+05:30") + 86_400_000;
    return {
      used: occupied.length - held.length, reserved: held.length,
      available: slots.length - occupied.length,
      resetDate: ist.format(midnight),
      refreshIn: Math.min(midnight, ...held.map(row => row.expiresAt.getTime())) - now.getTime(),
    };
  });
}

async function reserve(tx: Tx, ownerId: string, conversationId: string, requestId: string) {
  // Serialize admissions across sessions and conversations, after locking the active chat.
  await tx.$queryRaw`SELECT id FROM "User" WHERE id = ${ownerId}::uuid FOR NO KEY UPDATE`;
  const reservedAt = await allowanceClock.now(tx);
  const dayIst = new Date(ist.format(reservedAt));
  await tx.generationAttempt.updateMany({
    where: { ownerId, state: "RESERVED", expiresAt: { lte: reservedAt } },
    data: { state: "EXPIRED", finishedAt: reservedAt, slot: null },
  });
  const request = await tx.chatRequest.findUnique({
    where: { id: requestId },
    include: { attempts: { where: { slot: { not: null } }, select: { id: true } } },
  });
  if (request && (request.ownerId !== ownerId || request.conversationId !== conversationId ||
      request.attempts.length)) throw new ChatError("Duplicate message.");

  const occupied = await tx.generationAttempt.findMany({
    where: { ownerId, dayIst, slot: { not: null } }, select: { slot: true, state: true },
  });
  const slot = slots.find(n => !occupied.some(row => row.slot === n));
  if (!slot) {
    throw new ChatError(occupied.every(row => row.state === "COMMITTED")
      ? "Daily limit reached. Resets at midnight IST." : "Allowance temporarily reserved.");
  }
  if (!request) await tx.chatRequest.create({ data: { id: requestId, ownerId, conversationId } });
  return tx.generationAttempt.create({
    data: { requestId, ownerId, dayIst, slot, reservedAt, requestedModel: model,
      expiresAt: new Date(reservedAt.getTime() + 60_000) },
    select: { id: true },
  });
}

type Answer = Awaited<ReturnType<typeof openrouter.generate>>;

async function finish(tx: Tx, id: string, result: Answer | OpenRouterError | undefined, commit: boolean) {
  const [row] = await tx.$queryRaw<{ state: string; expiresAt: Date }[]>`
    SELECT state, "expiresAt" FROM "GenerationAttempt" WHERE id = ${id}::uuid FOR UPDATE`;
  const finishedAt = await allowanceClock.now(tx);
  const expired = finishedAt >= row.expiresAt;
  if (commit && (row.state !== "RESERVED" || expired)) throw new ChatError("Reservation expired.");
  if (row.state === "COMMITTED") return; // Ambiguous commit acknowledgement.
  const { cost, ...tokens } = result?.usage ?? {};
  await tx.generationAttempt.update({
    where: { id },
    data: {
      ...tokens, costUsd: cost, returnedModel: result?.returnedModel, provider: result?.provider,
      ...(row.state === "RESERVED" && {
        finishedAt, state: commit ? "COMMITTED" : expired ? "EXPIRED" : "FAILED",
        ...(!commit && { slot: null }),
      }),
    },
  });
}

export function sendMessage(token: unknown, input: unknown, requestId: unknown) {
  return exchange(token, input, requestId);
}

type Stream = { emit: Preview; signal: AbortSignal };

// Only this resolved result can replace the provisional fragments with a final answer.
export async function streamMessage(token: unknown, input: unknown, requestId: unknown, stream: Stream) {
  const incomplete = { status: "incomplete" } as const;
  if (!developmentChat.enabled() || stream.signal.aborted) return incomplete;
  try {
    const reply = await exchange(token, input, requestId, stream);
    if (stream.signal.aborted) return incomplete;
    return { status: "committed", id: reply.id, text: reply.content } as const;
  } catch {
    return incomplete;
  }
}

// Check visibility with one non-locking read. No transaction spans a network read or write.
async function previewAllowed(token: unknown, conversationId: string) {
  if (typeof token !== "string") return false;
  const session = await database().session.findFirst({
    where: {
      tokenDigest: digestSessionToken(token),
      user: { conversations: { some: { id: conversationId, deletedAt: null } } },
    },
    select: { issuedAt: true, lastActiveAt: true },
  });
  return session && !isExpired(sessionExpiresAt(session.issuedAt, session.lastActiveAt), new Date());
}

async function exchange(token: unknown, input: unknown, requestId: unknown, stream?: Stream) {
  const parsed = syntheticDraft.safeParse(input);
  const key = z.uuid().safeParse(requestId);
  if (!parsed.success || !key.success) throw new ChatError("Invalid message.");
  const { conversationId, content } = parsed.data;
  if (hasContactDetails(content)) throw new ChatError("Remove contact details.");
  const id = key.data.toLowerCase();
  const { history, attempt, recovered } = await contextSnapshot(
    token, conversationId, id, parsed.data.reviewedThrough, stream ? content : undefined,
  );
  if (recovered) return recovered;
  if (!attempt) throw new ChatError("Reservation unavailable.");
  const tail = history.at(-1)?.id;
  const current = { id, role: "user" as const, content };
  let result: Answer | OpenRouterError | undefined;
  try {
    const provider = stream ? streamingOpenRouter(async (fragment, signal) => {
      if (!await previewAllowed(token, conversationId)) throw new ChatError("Conversation unavailable.");
      signal.throwIfAborted();
      await stream.emit(fragment, signal);
    }, stream.signal) : openrouter;
    const answer = await requestAnswer(provider, { history, current });
    result = answer;
    stream?.signal.throwIfAborted();
    // Format the full answer once so delimiters can span multiple deltas.
    const visibleText = plainAssistantText(answer.text);

    // Only the adapter's complete visible answer crosses the persistence boundary.
    const committed = await authorized(token, async (tx, ownerId) => {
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
      const reply = await tx.message.create({
        data: { conversationId, position: position + 1, role: "assistant", content: visibleText },
        select: messageFields,
      });
      await finish(tx, attempt.id, answer, true);
      stream?.signal.throwIfAborted();
      return reply;
    });
    reviewed.delete(conversationId);
    if (reviewed.size >= 256) reviewed.delete(reviewed.keys().next().value!);
    reviewed.set(conversationId, fingerprint([...history, current, committed]));
    return committed;
  } catch (error) {
    if (error instanceof OpenRouterError) result = error;
    try {
      await database().$transaction(tx => finish(tx, attempt.id, result, false));
    } catch {
      throw new ChatError("Chat storage unavailable.");
    }
    if (error instanceof ChatError) throw error;
    throw new ChatError("Couldn’t complete the answer.");
  }
}
