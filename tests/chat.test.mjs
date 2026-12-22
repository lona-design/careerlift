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
process.env.OPENROUTER_API_KEY = "synthetic-key";
globalThis.fetch = async () => { throw new Error("Unexpected network attempt"); };

const hooks = registerHooks({
  resolve(specifier, context, next) {
    if (specifier === "server-only") return { url: "data:text/javascript,", shortCircuit: true };
    return next(specifier, context);
  },
});
const { database } = await import("../server/db.mts");
const { generateSessionToken, digestSessionToken } = await import("../server/auth.mts");
const {
  allowanceClock, createConversation, listConversations, readMessages, appendUserMessage, appendAssistantMessage,
  deleteConversation, clearConversationHistory, readConversationContext, chatAllowance,
  sendMessage: sendAcknowledged, streamMessage,
} = await import("../server/chat.mts");
const { submitMessage, developmentChat } = await import("../server/dashboard-chat.mts");
const sendMessage = (token, input, key) =>
  sendAcknowledged(token, { reviewedThrough: null, ...input, acknowledged: true }, key);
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
      [db.generationAttempt, { ownerId: id }],
      [db.chatRequest, { ownerId: id }],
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

function reply(finish = "stop", content = "Mock answer") {
  return Response.json({
    model: "liquid/lfm-3-1.7b:free", provider: "Liquid",
    choices: [{
      finish_reason: finish,
      message: { role: "assistant", content, reasoning: "private trace" },
    }],
  });
}

test("complete exchanges use nine prior turns, preserve repeated text and store only visible text", async t => {
  const { token } = await account(t);
  const { id } = await createConversation(token);
  const transport = t.mock.method(globalThis, "fetch", async () => reply());
  let day = 1;
  let reviewedThrough = null;
  t.mock.method(allowanceClock, "now", async () => new Date(Date.UTC(2026, 11, day)));
  for (; day <= 6; day++) {
    const turn = { conversationId: id, content: String(day * 2 - 2), reviewedThrough };
    reviewedThrough = (await sendMessage(token, turn, randomUUID())).id;
  }
  const prior = await readMessages(token, id);
  transport.mock.resetCalls();
  const input = { conversationId: id, content: "10", reviewedThrough };
  await assert.rejects(sendMessage(token, draft(id), randomUUID()), /changed/);
  const requestId = randomUUID();
  const result = await sendMessage(token, input, requestId);
  const { messages } = JSON.parse(transport.mock.calls[0].arguments[1].body);
  assert.equal(messages[0].role, "system");
  assert.ok(messages[0].content === readFileSync("docs/prompts/recruiter-system-prompt.txt", "utf8"));
  assert.deepEqual(messages.slice(1), [
    ...prior.slice(-9).map(({ role, content }) => ({ role, content })),
    { role: "user", content: input.content },
  ]);
  const rows = await readMessages(token, id);
  assert.equal(rows.length, 14);
  assert.equal(rows[12].id, requestId);
  assert.equal(rows[12].position, 13);
  assert.equal(rows[12].role, "user");
  assert.equal(rows[12].content, input.content);
  assert.deepEqual(rows[13], result);
  assert.equal(result.position, 14);
  assert.equal(result.role, "assistant");
  assert.equal(result.content, "Mock answer");
  assert.ok(!JSON.stringify(result).includes("private trace"));
  await assert.rejects(sendMessage(token, input, requestId), /Duplicate/);
  const other = await createConversation(token);
  await assert.rejects(sendMessage(token, draft(other.id), requestId), /Duplicate/);
  assert.equal(transport.mock.callCount(), 1);
});

test("invalid input, missing authentication, foreign and deleted chats never call the provider", async t => {
  const { token } = await account(t);
  const other = await account(t);
  const { id } = await createConversation(token);
  const transport = t.mock.method(globalThis, "fetch", async () => reply());
  const send = session => sendMessage(session, draft(id), randomUUID());
  await assert.rejects(send(undefined), /Authentication required/);
  const expired = await other.signIn();
  const past = new Date(Date.now() - 31 * 60_000);
  await db.session.update({
    where: { tokenDigest: digestSessionToken(expired) },
    data: { issuedAt: past, lastActiveAt: past },
  });
  await assert.rejects(send(expired), /Authentication required/);
  await assert.rejects(send(other.token), /Conversation unavailable/);
  await assert.rejects(sendMessage(token, draft(id), "bad"), /Invalid message/);
  for (const extra of [{ content: " " }, { role: "assistant" }, { ownerId: other.id }]) {
    await assert.rejects(sendMessage(token, { ...draft(id), ...extra }, randomUUID()), /Invalid message/);
  }
  await deleteConversation(token, single(id));
  await assert.rejects(send(token), /Conversation unavailable/);
  assert.equal(transport.mock.callCount(), 0);
});

test("provider errors, truncation and empty answers never commit a partial exchange", async t => {
  const { token } = await account(t);
  const { id } = await createConversation(token);
  const responses = [new Response("private", { status: 429 }), reply("length"), reply("stop", "")];
  const transport = t.mock.method(globalThis, "fetch", async () => responses.shift());
  for (let i = 0; i < 3; i++) {
    await assert.rejects(sendMessage(token, draft(id), randomUUID()), {
      message: "Couldn’t complete the answer.",
    });
  }
  assert.equal(transport.mock.callCount(), 3);
  assert.deepEqual(await readMessages(token, id), []);
});

test("independent sessions cannot submit one UUID twice during generation", async t => {
  const { token, signIn } = await account(t);
  const other = await signIn();
  const { id } = await createConversation(token);
  const key = randomUUID();
  const started = Promise.withResolvers();
  const resume = Promise.withResolvers();
  const transport = t.mock.method(globalThis, "fetch", async () => {
    started.resolve();
    await resume.promise;
    return reply();
  });
  const first = sendMessage(token, draft(id), key);
  await Promise.race([first, started.promise]);
  try {
    await assert.rejects(sendMessage(other, draft(id), key.toUpperCase()), /Duplicate/);
  } finally {
    resume.resolve();
    await first;
  }
  assert.equal(transport.mock.callCount(), 1);
  assert.equal((await readMessages(token, id)).length, 2);
});

test("different submissions on the same snapshot commit only the first completed pair", async t => {
  const { token, signIn } = await account(t);
  const other = await signIn();
  const { id } = await createConversation(token);
  const winner = randomUUID();
  let calls = 0;
  t.mock.method(globalThis, "fetch", async () => {
    if (++calls === 1) {
      await sendMessage(other, draft(id), winner);
      return reply("stop", "Late response");
    }
    return reply();
  });
  await assert.rejects(sendMessage(token, draft(id), randomUUID()), /Conversation changed/);
  const rows = await readMessages(token, id);
  assert.equal(calls, 2);
  assert.equal(rows.length, 2);
  assert.equal(rows[0].id, winner);
  assert.equal(rows[1].content, "Mock answer");
});

for (const change of ["delete", "clear", "logout", "append"]) {
  test(change + " can commit during generation and blocks the late answer", async t => {
    const { token } = await account(t);
    const { id } = await createConversation(token);
    const transport = t.mock.method(globalThis, "fetch", async () => {
      if (change === "delete") await deleteConversation(token, single(id));
      if (change === "clear") await clearConversationHistory(token, history);
      if (change === "logout") await db.session.delete({ where: { tokenDigest: digestSessionToken(token) } });
      if (change === "append") await appendUserMessage(token, draft(id));
      return reply();
    });
    const error = {
      delete: /Conversation unavailable/, clear: /Conversation unavailable/,
      logout: /Authentication required/, append: /changed/,
    };
    await assert.rejects(sendMessage(token, draft(id), randomUUID()), error[change]);
    assert.equal(transport.mock.callCount(), 1);
    const count = await db.message.count({ where: { conversationId: id } });
    assert.equal(count, change === "append" ? 1 : 0);
  });
}

test("synthetic chat checks consent, contact details and the full locked history before reserving", async t => {
  const { token, id: ownerId } = await account(t);
  const { id } = await createConversation(token);
  const input = { ...draft(id), requestId: randomUUID(), reviewedThrough: null };
  t.mock.method(developmentChat, "enabled", () => true);
  const transport = t.mock.method(globalThis, "fetch", async () => reply("stop", "test@example.invalid"));
  for (const acknowledged of [undefined, false, "true"]) {
    assert.equal(await submitMessage(token, { ...input, acknowledged }), false);
  }
  const send = extra => submitMessage(token, { ...input, acknowledged: true, ...extra });
  assert.equal(await send({ content: "test@example.invalid" }), false);
  const prior = await appendUserMessage(token, draft(id));
  assert.equal(await send({ reviewedThrough: prior.id }), false);
  assert.equal(transport.mock.callCount(), 0);
  assert.equal(await db.generationAttempt.count({ where: { ownerId } }), 0);
  const fresh = await createConversation(token);
  assert.equal(await send({ conversationId: fresh.id }), true);
  const last = (await readMessages(token, fresh.id)).at(-1);
  assert.equal(await send({ conversationId: fresh.id, requestId: randomUUID(), reviewedThrough: last.id }), false);
  assert.equal(transport.mock.callCount(), 1);
});

test("changed earlier context fails even with the acknowledged last ID", async t => {
  const { token } = await account(t);
  const { id } = await createConversation(token);
  const transport = t.mock.method(globalThis, "fetch", async () => reply());
  const key = randomUUID();
  const last = await sendMessage(token, draft(id), key);
  await db.message.update({ where: { id: key }, data: { content: "unreviewed fixture" } });
  const input = { ...draft(id), reviewedThrough: last.id };
  await assert.rejects(sendMessage(token, input, randomUUID()), /new synthetic chat/);
  assert.equal(transport.mock.callCount(), 1);
});

test("Dashboard gates generation and reconciles only identical owned retries", async t => {
  const original = process.env;
  process.env = { ...original, NODE_ENV: "development", CAREERLIFT_DEV_CHAT: "" };
  t.after(() => { process.env = original; });
  const { token, signIn } = await account(t);
  const other = await account(t);
  const { id } = await createConversation(token);
  const input = { ...draft(id), requestId: randomUUID(), acknowledged: true, reviewedThrough: null };
  let calls = 0;
  const transport = t.mock.method(globalThis, "fetch", async () => {
    if (++calls === 1) return new Response(null, { status: 503 });
    return reply();
  });
  assert.equal(await submitMessage(token, input), false);
  process.env = { ...original, NODE_ENV: "production", CAREERLIFT_DEV_CHAT: "enabled" };
  assert.equal(await submitMessage(token, input), false);
  t.mock.method(developmentChat, "enabled", () => true);
  for (const extra of [{ ownerId: other.id }, { role: "assistant" }, { content: " " }]) {
    assert.equal(await submitMessage(token, { ...input, ...extra }), false);
  }
  const expired = await signIn();
  const past = new Date(Date.now() - 31 * 60_000);
  await db.session.update({
    where: { tokenDigest: digestSessionToken(expired) }, data: { issuedAt: past, lastActiveAt: past },
  });
  for (const invalid of [undefined, expired, other.token]) {
    assert.equal(await submitMessage(invalid, input), false);
  }
  assert.equal(transport.mock.callCount(), 0);
  assert.equal(await submitMessage(token, input), false);
  assert.deepEqual(await readMessages(token, id), []);
  const first = await sendMessage(token, draft(id), randomUUID());
  const secondTurn = await sendMessage(token, { ...draft(id), reviewedThrough: first.id }, randomUUID());
  input.reviewedThrough = secondTurn.id;
  // Simulate loss of the successful retry's acknowledgement.
  await submitMessage(token, input);
  assert.equal(await submitMessage(token, input), true);
  assert.equal(await submitMessage(token, { ...input, content: "edited" }), false);
  const second = await createConversation(token);
  assert.equal(await submitMessage(token, { ...input, conversationId: second.id }), false);
  assert.equal(await submitMessage(other.token, input), false);
  assert.equal((await readMessages(token, id)).length, 6);
  assert.deepEqual(await readMessages(token, second.id), []);
  await deleteConversation(token, single(id));
  assert.equal(await submitMessage(token, input), false);
  assert.equal(transport.mock.callCount(), 4);
});

test("four concurrent sessions share three slots across chats before any generation completes", async t => {
  const { id: ownerId, signIn } = await account(t);
  const jobs = await Promise.all(Array.from({ length: 4 }, async () => {
    const token = await signIn();
    const { id } = await createConversation(token);
    return { token, input: draft(id), key: randomUUID() };
  }));
  const resume = Promise.withResolvers();
  const transport = t.mock.method(globalThis, "fetch", async () => {
    await resume.promise;
    return reply();
  });
  const sends = jobs.map(j => sendMessage(j.token, j.input, j.key));
  const results = Promise.allSettled(sends);
  try {
    await assert.rejects(Promise.race(sends), /temporarily reserved/);
    assert.equal(await db.generationAttempt.count({ where: { ownerId, state: "RESERVED" } }), 3);
    const snapshot = await chatAllowance(jobs[0].token);
    assert.deepEqual([snapshot.used, snapshot.reserved, snapshot.available], [0, 3, 0]);
  } finally {
    resume.resolve();
    await results;
  }
  assert.equal((await results).filter(r => r.status === "fulfilled").length, 3);
  const { token, input } = jobs[0];
  const reviewedThrough = (await readMessages(token, input.conversationId)).at(-1)?.id ?? null;
  await assert.rejects(sendMessage(token, { ...input, reviewedThrough }, randomUUID()), /midnight IST/);
  const snapshot = await chatAllowance(token);
  assert.deepEqual([snapshot.used, snapshot.reserved, snapshot.available], [3, 0, 0]);
  assert.equal(transport.mock.callCount(), 3);
  assert.equal(await db.generationAttempt.count({ where: { ownerId, state: "COMMITTED" } }), 3);
});

test("failed attempts free capacity and retain only their own reported usage", async t => {
  const { token } = await account(t);
  const { id } = await createConversation(token);
  const requestId = randomUUID();
  const partial = await reply("length").json();
  partial.usage = { prompt_tokens: 20, completion_tokens: 8, total_tokens: 28, cost: 0,
    completion_tokens_details: { reasoning_tokens: 7 } };
  const complete = await reply().json();
  complete.usage = { completion_tokens: 4, completion_tokens_details: { reasoning_tokens: 2 } };
  const unavailable = Response.json({ usage: { prompt_tokens: 9 } }, { status: 503 });
  const responses = [unavailable, Response.json(partial), Response.json(complete)];
  t.mock.method(globalThis, "fetch", async () => responses.shift());
  await assert.rejects(sendMessage(token, draft(id), requestId), /complete the answer/);
  await assert.rejects(sendMessage(token, draft(id), requestId), /complete the answer/);
  assert.equal((await chatAllowance(token)).available, 3);
  await sendMessage(token, draft(id), requestId);
  assert.equal((await chatAllowance(token)).available, 2);
  const attempts = await db.generationAttempt.findMany({ where: { requestId } });
  const unavailableRow = attempts.find(row => row.promptTokens === 9);
  assert.ok(unavailableRow.slot === null && unavailableRow.completionTokens === null);
  const failed = attempts.find(row => row.state === "FAILED" && row.promptTokens === 20);
  const success = attempts.find(row => row.state === "COMMITTED");
  assert.equal(failed.slot, null);
  assert.equal(failed.provider, "Liquid");
  assert.deepEqual([failed.promptTokens, failed.completionTokens, failed.thinkingTokens,
    failed.totalTokens, Number(failed.costUsd)], [20, 8, 7, 28, 0]);
  assert.equal(success.completionTokens, 4);
  assert.equal(success.thinkingTokens, 2);
  assert.ok(failed.costUsd !== null && success.totalTokens === null && success.costUsd === null);
  assert.ok(!JSON.stringify(attempts).includes("private trace"));
});

for (const ms of [59_999, 60_000, 60_001]) {
  test("IST midnight and atomic completion at " + ms + " ms", async t => {
    const { token } = await account(t);
    const { id } = await createConversation(token);
    const requestId = randomUUID();
    let now = Date.parse("2026-12-23T18:29:59Z");
    t.mock.method(allowanceClock, "now", async () => new Date(now));
    const before = await chatAllowance(token);
    assert.equal(before.resetDate, "2026-12-24");
    assert.equal(before.refreshIn, 1000);
    t.mock.method(globalThis, "fetch", async () => {
      assert.equal((await chatAllowance(token)).reserved, 1);
      now += ms;
      return reply();
    });
    const sent = sendMessage(token, draft(id), requestId);
    if (ms < 60_000) await sent;
    else await assert.rejects(sent, /expired/);
    const row = await db.generationAttempt.findFirstOrThrow({ where: { requestId } });
    const after = await chatAllowance(token);
    assert.deepEqual([after.resetDate, after.available], ["2026-12-25", 3]);
    assert.equal(row.dayIst.toISOString().slice(0, 10), "2026-12-23");
    assert.equal(row.state, ms < 60_000 ? "COMMITTED" : "EXPIRED");
    assert.equal((await readMessages(token, id)).length, ms < 60_000 ? 2 : 0);
  });
}

test("a retry can reclaim an abandoned slot without a late result charging it", async t => {
  const { token, id: ownerId } = await account(t);
  const { id } = await createConversation(token);
  const key = randomUUID();
  let now = Date.parse("2026-12-23T12:00:00Z");
  t.mock.method(allowanceClock, "now", async () => new Date(now));
  let calls = 0;
  t.mock.method(globalThis, "fetch", async () => {
    if (++calls === 1) {
      now += 60_000;
      assert.equal((await chatAllowance(token)).available, 3);
      await sendMessage(token, draft(id), key);
      return reply("stop", "Late result");
    }
    return reply();
  });
  await assert.rejects(sendMessage(token, draft(id), key), /Conversation changed/);
  const rows = await db.generationAttempt.findMany({ where: { ownerId }, orderBy: { reservedAt: "asc" } });
  assert.deepEqual(rows.map(row => [row.state, row.slot]), [["EXPIRED", null], ["COMMITTED", 1]]);
  assert.equal((await readMessages(token, id))[1].content, "Mock answer");
});

const reported = {
  prompt_tokens: 11, completion_tokens: 8, completion_tokens_details: { reasoning_tokens: 3 }, cost: 0,
};
function event(content, finish_reason = null, usage) {
  const delta = { content, reasoning: "hidden fixture" };
  const data = { model: "liquid/lfm-3-1.7b:free", provider: "Liquid", choices: [{ delta, finish_reason }], usage };
  return "data: " + JSON.stringify(data) + "\n\n";
}
const complete = event("", "stop", reported) + "data: [DONE]\n\n";
const incomplete = { status: "incomplete" };

async function streaming(t, source) {
  const { token, signIn } = await account(t);
  const { id } = await createConversation(token);
  const input = { ...draft(id), acknowledged: true, reviewedThrough: null };
  const key = randomUUID();
  const abort = new AbortController();
  const gate = t.mock.method(developmentChat, "enabled", () => true);
  const transport = t.mock.method(globalThis, "fetch", async () => new Response(source));
  const parts = [];
  function run(emit = part => parts.push(part), session = token, changes = {}) {
    return streamMessage(session, { ...input, ...changes }, key, { emit, signal: abort.signal });
  }
  return { token, signIn, id, key, abort, gate, transport, run, parts };
}

test("stream previews before commit, formats across deltas and recovers a lost final response", async t => {
  const source = event("*") + event("*Helped") + event("*") + event("* organise.") + complete;
  const { token, signIn, key, id, transport, run, parts } = await streaming(t, source);
  const other = await signIn();
  const clock = allowanceClock.now;
  const beforeCommit = Promise.withResolvers();
  const resume = Promise.withResolvers();
  let reads = 0;
  t.mock.method(allowanceClock, "now", async tx => {
    if (++reads === 2) {
      beforeCommit.resolve();
      await resume.promise;
    }
    return clock(tx);
  });
  let resolved = false;
  const response = run().then(value => {
    resolved = true;
    return value;
  });
  try {
    await Promise.race([response, beforeCommit.promise]);
    assert.equal(resolved, false);
    assert.deepEqual(parts, ["*", "*Helped", "*", "* organise."].map(text => ({ ...incomplete, text })));
    assert.equal(await db.message.count({ where: { conversationId: id } }), 0);
    const pending = await db.generationAttempt.findFirstOrThrow({ where: { requestId: key } });
    assert.equal(pending.state, "RESERVED");
  } finally {
    resume.resolve();
  }
  const result = await response;
  const saved = await readMessages(token, id);
  assert.equal(saved.length, 2);
  assert.equal(saved[1].content, "Helped organise.");
  assert.deepEqual(result, { status: "committed", id: saved[1].id, text: saved[1].content });
  assert.equal(JSON.parse(transport.mock.calls[0].arguments[1].body).stream, true);
  assert.deepEqual(await run(undefined, other), result);
  assert.deepEqual(await run(undefined, other, { content: "Different draft" }), incomplete);
  assert.equal(transport.mock.callCount(), 1);
  assert.equal(parts.length, 4);
  assert.equal((await chatAllowance(token)).used, 1);
  await deleteConversation(token, single(id));
  assert.deepEqual(await run(), incomplete);
});

test("stream admission enforces the gate, ownership, acknowledgement and in-flight deduplication", async t => {
  const { token, id, signIn, gate, run, transport } = await streaming(t, event("draft") + complete);
  const other = await account(t);
  gate.mock.mockImplementationOnce(() => false);
  assert.deepEqual(await run(), incomplete);
  assert.deepEqual(await run(undefined, other.token), incomplete);
  assert.deepEqual(await run(undefined, null), incomplete);
  assert.deepEqual(await run(undefined, token, { acknowledged: false }), incomplete);
  const old = await createConversation(token);
  const last = await appendUserMessage(token, draft(old.id));
  assert.deepEqual(await run(undefined, token, { conversationId: old.id, reviewedThrough: last.id }), incomplete);
  assert.equal(transport.mock.callCount(), 0);
  const second = await signIn();
  const result = await run(async () => {
    // Independent transactions can finish while the provider is still streaming.
    assert.deepEqual(await readMessages(token, id), []);
    assert.deepEqual(await run(undefined, second), incomplete);
  });
  assert.equal(result.status, "committed");
  assert.equal(transport.mock.callCount(), 1);
});

test("stream recovery at the daily limit cannot generate a fourth answer", async t => {
  const now = new Date();
  t.mock.method(allowanceClock, "now", async () => now);
  const { run, token, transport } = await streaming(t, event("answer") + complete);
  const first = await run();
  assert.equal(first.status, "committed");
  for (let i = 0; i < 3; i++) {
    const { id } = await createConversation(token);
    const input = { ...draft(id), acknowledged: true, reviewedThrough: null };
    const result = await streamMessage(token, input, randomUUID(), {
      emit() {}, signal: new AbortController().signal,
    });
    assert.equal(result.status, i < 2 ? "committed" : "incomplete");
  }
  assert.deepEqual(await run(), first);
  assert.equal(transport.mock.callCount(), 3);
  assert.equal((await chatAllowance(token)).used, 3);
});

test("stream interruption without usage permits manual retry with the same ID", async t => {
  const { run, key, transport } = await streaming(t, event("complete") + complete);
  transport.mock.mockImplementationOnce(async () => new Response(event("partial")));
  assert.deepEqual(await run(), incomplete);
  const failed = await db.generationAttempt.findFirstOrThrow({ where: { requestId: key } });
  assert.deepEqual([failed.slot, failed.promptTokens, failed.completionTokens], [null, null, null]);
  assert.equal(transport.mock.callCount(), 1);
  assert.equal((await run()).status, "committed");
  assert.equal(transport.mock.callCount(), 2);
  assert.equal(await db.generationAttempt.count({ where: { requestId: key, state: "COMMITTED" } }), 1);
});

for (const scenario of [
  "delete", "expiry", "disconnect", "cancel", "interruption", "rollback", "late cancel",
  "delete after last fragment", "expiry after last fragment",
]) {
  test("incomplete stream preserves usage and releases the slot on " + scenario, async t => {
    const source = scenario.endsWith("last fragment") ? event("draft") + complete :
      event("draft", null, reported) + (scenario === "interruption" ? "" : event("more") + complete);
    const { token, key, id, abort, run, transport, parts } = await streaming(t, source);
    const clock = allowanceClock.now;
    let reads = 0;
    let inserted;
    t.mock.method(allowanceClock, "now", async tx => {
      if (++reads === 2 && ["rollback", "late cancel"].includes(scenario)) {
        inserted = await tx.message.count({ where: { conversationId: id } });
        if (scenario === "rollback") throw Error("private database error");
        abort.abort();
      }
      return clock(tx);
    });
    const result = await run(async part => {
      parts.push(part);
      if (scenario.startsWith("delete")) await deleteConversation(token, single(id));
      if (scenario.startsWith("expiry")) {
        const past = new Date(Date.now() - 31 * 60_000);
        await db.session.update({
          where: { tokenDigest: digestSessionToken(token) }, data: { issuedAt: past, lastActiveAt: past },
        });
      }
      if (scenario === "disconnect") throw Error("private consumer error");
      if (scenario === "cancel") {
        abort.abort();
        await new Promise(() => {});
      }
    });
    assert.deepEqual(result, incomplete);
    assert.equal(transport.mock.callCount(), 1);
    if (scenario.startsWith("delete")) assert.ok((await stored(id)).deletedAt);
    if (["rollback", "late cancel"].includes(scenario)) assert.equal(inserted, 2);
    else assert.deepEqual(parts, [{ ...incomplete, text: "draft" }]);
    assert.equal(await db.message.count({ where: { conversationId: id } }), 0);
    const row = await db.generationAttempt.findFirstOrThrow({ where: { requestId: key } });
    assert.deepEqual([row.state, row.slot, row.promptTokens, row.completionTokens, row.thinkingTokens,
      row.totalTokens], ["FAILED", null, 11, 8, 3, null]);
    if (scenario === "interruption") assert.equal((await chatAllowance(token)).available, 3);
  });
}
