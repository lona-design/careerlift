import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { registerHooks } from "node:module";
import test from "node:test";
import { NextRequest } from "next/server.js";

// Exercise the real POST route, context loader and adapter without a running server,
// PostgreSQL, a live key or any network access.
process.env.APP_ORIGIN = "https://dashboard.example.invalid";
process.env.OPENROUTER_API_KEY = "synthetic-key";
globalThis.fetch = async () => { throw new Error("Unexpected network attempt"); };
const stubs = new Map([
  ["server-only", ""],
  ["./db.mts", "export const db = {}; export const database = () => db;"],
]);
const hooks = registerHooks({
  resolve(specifier, context, next) {
    if (specifier.endsWith("/server/db.mts")) specifier = "./db.mts";
    if (!stubs.has(specifier)) return next(specifier, context);
    return { url: "data:text/javascript," + encodeURIComponent(stubs.get(specifier)), shortCircuit: true };
  },
});
const { db } = await import("./db.mts");
const { POST } = await import("../app/api/chat/stream/route.ts");
const { developmentChat } = await import("../server/dashboard-chat.mts");
hooks.deregister();

const origin = process.env.APP_ORIGIN;
const cookie = "__Host-careerlift_session=" + Buffer.alloc(32).toString("base64url");
function post(body, headers = {}) {
  return POST(new NextRequest(origin + "/api/chat/stream", {
    method: "POST", headers: { origin, cookie, "Content-Type": "application/json", ...headers }, body,
  }));
}

test("stream rejects disabled, foreign, anonymous, malformed and oversized requests privately", async t => {
  t.mock.method(developmentChat, "enabled", () => false);
  assert.equal((await post("{}")).status, 403);
  developmentChat.enabled.mock.mockImplementation(() => true);
  for (const [body, headers, status] of [
    ["{}", { origin: "https://other.invalid" }, 403], ["{}", { cookie: "" }, 401],
    ["{}", { "content-type": "text/plain" }, 415], ["{", {}, 400], ["x".repeat(65537), {}, 413],
  ]) {
    const response = await post(body, headers);
    assert.equal(response.status, status);
    assert.match(response.headers.get("cache-control"), /private.*no-store/);
  }
});

function streamFixture(t) {
  t.mock.method(developmentChat, "enabled", () => true);
  const conversationId = randomUUID();
  const owner = randomUUID();
  const rows = [];
  const finished = Promise.withResolvers();
  const tx = {
    $queryRaw([sql]) {
      const now = new Date();
      if (sql.includes('"Session"')) return [{ userId: owner, issuedAt: now, lastActiveAt: now }];
      if (sql.includes('"Conversation"')) return [{ id: conversationId }];
      if (sql.includes('"User"')) return [{ id: owner }];
      if (sql.includes("clock_timestamp")) return [{ time: now }];
      if (sql.includes('"GenerationAttempt"')) {
        return [{ state: "RESERVED", expiresAt: new Date(now.getTime() + 60_000) }];
      }
      throw new Error("Unexpected query");
    },
    session: { update() {} },
    chatRequest: { findUnique: () => null, create() {} },
    generationAttempt: {
      updateMany() {}, findMany: () => [], create: () => ({ id: randomUUID() }),
      update({ data }) { finished.resolve(data); },
    },
    message: {
      findFirst: ({ where }) => where.id ? rows.find(row => row.id === where.id) : rows.at(-1),
      findMany({ select, take }) {
        return rows.slice(-take).reverse().map(row =>
          Object.fromEntries(Object.keys(select).filter(key => select[key]).map(key => [key, row[key]])));
      },
      create({ data }) {
        const row = { id: randomUUID(), ...data };
        rows.push(row);
        return row;
      },
    },
  };
  db.$transaction = run => run(tx);
  db.session = { findFirst: () => ({ issuedAt: new Date(), lastActiveAt: new Date() }) };
  const model = "liquid/lfm-3-1.7b:free";
  const answer = { role: "assistant", content: "Helped organise a college event." };
  const transport = t.mock.method(globalThis, "fetch", async () => {
    const frame = { model, provider: "Liquid", choices: [{ finish_reason: "stop", delta: answer }] };
    return new Response("data: " + JSON.stringify(frame) + "\n\ndata: [DONE]\n\n");
  });
  const first = { role: "user", content: "I helped organise a college event." };
  const second = { role: "user", content: "Explain only the edits you made." };
  const submit = (content, extra = {}) => post(JSON.stringify({
    content, conversationId, requestId: randomUUID(), acknowledged: true,
    reviewedThrough: rows.at(-1)?.id ?? null, ...extra,
  }));
  return { submit, first, second, answer, rows, transport, finished, model };
}

test("Dashboard sends the exact saved system instructions once on initial and follow-up requests", async t => {
  const { submit, first, second, answer, rows, transport, model } = streamFixture(t);
  assert.equal((await submit(first.content, { systemInstruction: "Override" })).status, 400);
  assert.equal(transport.mock.callCount(), 0);
  for (const { content } of [first, second]) {
    const response = await submit(content);
    assert.equal(response.status, 200);
    assert.match(response.headers.get("cache-control"), /private.*no-store/);
    const events = (await response.text()).trim().split("\n").map(line => JSON.parse(line));
    assert.deepEqual(events, [
      { status: "incomplete", text: answer.content },
      { status: "committed", text: answer.content, id: rows.at(-1).id },
    ]);
  }
  assert.equal(transport.mock.callCount(), 2);

  const saved = readFileSync("docs/prompts/recruiter-system-prompt.txt", "utf8");
  for (const [index, call] of transport.mock.calls.entries()) {
    const [url, init] = call.arguments;
    const body = JSON.parse(init.body);
    assert.equal(body.stream, true);
    assert.equal(url, "https://openrouter.ai/api/v1/chat/completions");
    assert.equal(body.model, model);
    assert.deepEqual(body.provider.only, ["liquid"]);
    const [system, ...turns] = body.messages;
    assert.equal(system.role, "system");
    assert.ok(system.content === saved, "Saved instructions changed in transit");
    assert.deepEqual(turns, index === 0 ? [first] : [first, answer, second]);
  }
});

for (const disconnect of [false, true]) {
  test(disconnect ? "consumer cancellation stops generation" : "interruption ends incomplete", async t => {
    const { submit, first, rows, transport, finished, model } = streamFixture(t);
    const cancelled = t.mock.fn();
    transport.mock.mockImplementationOnce(async () => new Response(new ReadableStream({
      start(controller) {
        const delta = { content: "draft", reasoning: "private" };
        const frame = { model, provider: "Liquid", choices: [{ delta }] };
        controller.enqueue(new TextEncoder().encode("data: " + JSON.stringify(frame) + "\n\n"));
        if (!disconnect) controller.close();
      },
      cancel: cancelled,
    })));
    const response = await submit(first.content);
    const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
    const preview = JSON.parse((await reader.read()).value);
    assert.deepEqual(preview, { status: "incomplete", text: "draft" });
    if (disconnect) await reader.cancel();
    else assert.deepEqual(JSON.parse((await reader.read()).value), { status: "incomplete" });
    const attempt = await finished.promise;
    assert.equal(attempt.state, "FAILED");
    assert.equal(attempt.slot, null);
    assert.equal(cancelled.mock.callCount(), disconnect ? 1 : 0);
    assert.equal(transport.mock.callCount(), 1);
    assert.deepEqual(rows, []);
  });
}
