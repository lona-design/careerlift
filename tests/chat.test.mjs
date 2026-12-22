import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { registerHooks } from "node:module";
import { after, test } from "node:test";
import { parseEnv } from "node:util";

const connection = parseEnv(readFileSync(".env", "utf8")).DATABASE_URL;
if (!URL.canParse(connection)) throw new Error("Local test database required");
const url = new URL(connection);
if (!["postgres:", "postgresql:"].includes(url.protocol) || url.search ||
    !["localhost", "127.0.0.1", "[::1]"].includes(url.hostname) ||
    url.pathname !== "/careerlift" || (url.port && url.port !== "5432")) {
  throw new Error("Expected local CareerLift database");
}
process.env.DATABASE_URL = connection;

const hooks = registerHooks({
  resolve(specifier, context, next) {
    if (specifier === "server-only") return { url: "data:text/javascript,", shortCircuit: true };
    return next(specifier, context);
  },
});
const { database } = await import("../server/db.mts");
const { generateSessionToken, digestSessionToken } = await import("../server/auth.mts");
const {
  createConversation, listConversations, readMessages, appendUserMessage, appendAssistantMessage,
  deleteConversation, clearConversationHistory, readConversationContext,
} = await import("../server/chat.mts");
hooks.deregister();
const db = database();
after(() => db.$disconnect());

async function account(t) {
  const id = randomUUID();
  const email = id + "@example.invalid";
  await db.user.create({ data: { id, email, name: "test" } });
  t.after(async () => {
    const chats = await db.conversation.findMany({ where: { ownerId: id }, select: { id: true } });
    const cleanup = [
      [db.message, { conversationId: { in: chats.map(chat => chat.id) } }],
      [db.conversation, { ownerId: id }],
      [db.session, { userId: id }],
      [db.user, { id, email }],
    ];
    for (const [table, where] of cleanup) await table.deleteMany({ where });
    for (const [table, where] of cleanup) assert.equal(await table.count({ where }), 0);
  });
  async function signIn() {
    const token = generateSessionToken();
    await db.session.create({ data: { userId: id, tokenDigest: digestSessionToken(token) } });
    return token;
  }
  return { id, token: await signIn(), signIn };
}

const draft = conversationId => ({ conversationId, content: "Synthetic question" });
const single = conversationId => ({ scope: "conversation", conversationId, confirmed: true });
const history = { scope: "history", confirmed: true };
const stored = id => db.conversation.findUniqueOrThrow({ where: { id } });

async function unavailable(token, id) {
  const error = /Conversation unavailable/;
  await assert.rejects(readMessages(token, id), error);
  await assert.rejects(readConversationContext(token, id), error);
  await assert.rejects(appendUserMessage(token, draft(id)), error);
  await assert.rejects(appendAssistantMessage(token, draft(id)), error);
}

test("two owners cannot list, read or append each other's messages", async t => {
  const a = await account(t);
  const b = await account(t);
  const first = await createConversation(a.token);
  const second = await createConversation(b.token);
  await appendUserMessage(a.token, draft(first.id));
  await appendUserMessage(b.token, draft(second.id));
  assert.deepEqual(await listConversations(a.token), [first]);
  assert.deepEqual(await listConversations(b.token), [second]);
  await unavailable(a.token, second.id);
  await unavailable(b.token, first.id);
  await unavailable(a.token, randomUUID());
  assert.equal((await readMessages(a.token, first.id)).length, 1);
  assert.equal((await readMessages(b.token, second.id)).length, 1);
});

test("all operations reject missing, expired and logged-out sessions", async t => {
  const { token, id, signIn } = await account(t);
  const chat = await createConversation(token);
  await db.session.deleteMany({ where: { userId: id } });
  const expired = await signIn();
  const past = new Date(Date.now() - 31 * 60_000);
  await db.session.update({
    where: { tokenDigest: digestSessionToken(expired) },
    data: { issuedAt: past, lastActiveAt: past },
  });
  for (const invalid of [undefined, id, token, expired]) {
    const error = /Authentication required/;
    await assert.rejects(createConversation(invalid), error);
    await assert.rejects(listConversations(invalid), error);
    await assert.rejects(readMessages(invalid, chat.id), error);
    await assert.rejects(readConversationContext(invalid, chat.id), error);
    await assert.rejects(deleteConversation(invalid, single(chat.id)), error);
    await assert.rejects(clearConversationHistory(invalid, history), error);
    await assert.rejects(appendUserMessage(invalid, draft(chat.id)), error);
    await assert.rejects(appendAssistantMessage(invalid, draft(chat.id)), error);
  }
});

test("timestamp ties resolve by ID and marked chats become inaccessible", async t => {
  const { token, id } = await account(t);
  const chats = [await createConversation(token), await createConversation(token)];
  await db.conversation.updateMany({ where: { ownerId: id }, data: { createdAt: new Date() } });
  const ids = chats.map(chat => chat.id).sort().reverse();
  assert.deepEqual((await listConversations(token)).map(chat => chat.id), ids);
  await appendUserMessage(token, draft(ids[0]));
  await db.conversation.update({ where: { id: ids[0] }, data: { deletedAt: new Date() } });
  await unavailable(token, ids[0]);
  assert.deepEqual((await listConversations(token)).map(chat => chat.id), ids.slice(1));
});

test("user input cannot assign identity, role, ID or position", async t => {
  const { token } = await account(t);
  const { id } = await createConversation(token);
  for (const extra of [{ role: "assistant" }, { role: "system" }, { ownerId: randomUUID() },
    { position: 4 }, { id: randomUUID() }, { content: " " }]) {
    await assert.rejects(appendUserMessage(token, { ...draft(id), ...extra }), /Invalid message/);
  }
  assert.deepEqual(await readMessages(token, id), []);
});

test("duplicate IDs cannot overwrite content or consume another position", async t => {
  const { token } = await account(t);
  const { id } = await createConversation(token);
  const reserved = randomUUID();
  const first = await appendUserMessage(token, draft(id), reserved);
  const reply = { conversationId: id, content: "Mock reply" };
  await assert.rejects(appendAssistantMessage(token, reply, reserved), /Duplicate message/);
  const second = await appendAssistantMessage(token, reply);
  assert.equal(first.id, reserved);
  assert.equal(first.role, "user");
  assert.equal(second.role, "assistant");
  assert.equal(second.position, first.position + 1);
  assert.deepEqual(await readMessages(token, id), [first, second]);
});

test("racing writes with one reserved ID persist only the winner", async t => {
  const { token, signIn } = await account(t);
  const { id } = await createConversation(token);
  const other = await signIn();
  const reserved = randomUUID();
  const results = await Promise.allSettled([
    appendUserMessage(token, draft(id), reserved),
    appendUserMessage(other, { conversationId: id, content: "Different text" }, reserved),
  ]);
  const winner = results.find(result => result.status === "fulfilled");
  const loser = results.find(result => result.status === "rejected");
  assert.ok(winner && loser);
  assert.match(loser.reason.message, /Duplicate message/);
  assert.deepEqual(await readMessages(token, id), [winner.value]);
});

test("independent sessions serialize concurrent appends with stable ordering", async t => {
  const { token, signIn } = await account(t);
  const { id } = await createConversation(token);
  const sessions = await Promise.all(Array.from({ length: 6 }, signIn));
  const results = await Promise.allSettled(sessions.map(session => appendUserMessage(session, draft(id))));
  assert.ok(results.every(result => result.status === "fulfilled"));
  const rows = await readMessages(token, id);
  assert.deepEqual(rows.map(row => row.position), [1, 2, 3, 4, 5, 6]);
  assert.equal(new Set(rows.map(row => row.id)).size, 6);
  assert.deepEqual(rows, results.map(r => r.value).sort((a, b) => a.position - b.position));
  assert.deepEqual(await readMessages(sessions[0], id), rows);
});

test("confirmation must be explicit and specific to the operation", async t => {
  const { token } = await account(t);
  const chat = await createConversation(token);
  const one = single(chat.id);
  for (const [operation, valid, wrong] of [
    [deleteConversation, one, history],
    [clearConversationHistory, history, one],
  ]) {
    const { confirmed, ...missing } = valid;
    for (const input of [undefined, missing, wrong, { ...valid, confirmed: false },
      { ...valid, confirmed: "true" }, { ...valid, scope: wrong.scope },
      { ...valid, ownerId: randomUUID() }]) {
      await assert.rejects(operation(token, input), /confirmation required/);
    }
  }
  await assert.rejects(clearConversationHistory(token, { ...history, conversationId: chat.id }),
    /confirmation required/);
  assert.deepEqual(await listConversations(token), [chat]);
});

test("single deletion preserves rows and hides missing, foreign and repeated targets alike", async t => {
  const { token } = await account(t);
  const other = await account(t);
  const { id } = await createConversation(token);
  const keep = await createConversation(token);
  const messages = [];
  for (let i = 0; i < 10; i++) messages.push(await appendUserMessage(token, draft(id)));
  const expected = messages.slice(-9).map(({ id, role, content }) => ({ id, role, content }));
  assert.deepEqual(await readConversationContext(token, id), expected);

  const denied = { message: "Conversation unavailable." };
  await assert.rejects(deleteConversation(other.token, single(id)), denied);
  await assert.rejects(deleteConversation(token, single(randomUUID())), denied);
  assert.equal((await stored(id)).deletedAt, null);
  await deleteConversation(token, single(id));
  const marked = await stored(id);
  assert.ok(marked.deletedAt instanceof Date);
  await unavailable(token, id);
  await assert.rejects(deleteConversation(token, single(id)), denied);
  assert.deepEqual(await stored(id), marked);
  assert.deepEqual(await listConversations(token), [keep]);
  assert.equal(await db.message.count({ where: { conversationId: id } }), 10);
});

test("clearing affects only active owned chats and retains messages and prior marks", async t => {
  const { token } = await account(t);
  const other = await account(t);
  const foreign = await createConversation(other.token);
  const reply = await appendAssistantMessage(other.token, draft(foreign.id));
  const prior = await createConversation(token);
  await deleteConversation(token, single(prior.id));
  const previous = await stored(prior.id);
  const chats = [await createConversation(token), await createConversation(token)];
  for (const chat of chats) await appendUserMessage(token, draft(chat.id));
  await clearConversationHistory(token, history);
  assert.deepEqual(await listConversations(token), []);
  const marked = await Promise.all(chats.map(chat => stored(chat.id)));
  await clearConversationHistory(token, history);
  for (const row of marked) {
    assert.ok(row.deletedAt instanceof Date);
    assert.deepEqual(await stored(row.id), row);
    await unavailable(token, row.id);
    assert.equal(await db.message.count({ where: { conversationId: row.id } }), 1);
  }
  assert.deepEqual(await stored(prior.id), previous);
  assert.deepEqual(await listConversations(other.token), [foreign]);
  assert.deepEqual(await readMessages(other.token, foreign.id), [reply]);
});

for (const scope of ["conversation", "history"]) {
  test(scope + " deletion races an independent writer without reopening the chat", async t => {
    const { token, signIn } = await account(t);
    const writer = await signIn();
    const { id } = await createConversation(token);
    const [deletion, write] = await Promise.allSettled([
      scope === "conversation" ? deleteConversation(token, single(id))
        : clearConversationHistory(token, history),
      appendAssistantMessage(writer, draft(id)),
    ]);
    assert.equal(deletion.status, "fulfilled");
    if (write.status === "rejected") assert.match(write.reason.message, /Conversation unavailable/);
    assert.ok((await stored(id)).deletedAt instanceof Date);
    assert.deepEqual(await listConversations(writer), []);
    await unavailable(writer, id);
    const count = await db.message.count({ where: { conversationId: id } });
    assert.equal(count, write.status === "fulfilled" ? 1 : 0);
  });
}
