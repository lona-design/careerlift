import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { registerHooks } from "node:module";
import test from "node:test";

// Exercise the real Server Action, context loader and adapter without Next.js,
// PostgreSQL, a live key or any network access.
process.env.APP_ORIGIN = "https://dashboard.example.invalid";
process.env.OPENROUTER_API_KEY = "synthetic-key";
globalThis.fetch = async () => { throw new Error("Unexpected network attempt"); };
const stubs = new Map([
  ["server-only", ""],
  ["next/navigation", "export function redirect() { throw Error('Unexpected redirect'); }"],
  ["next/headers", `
    export const headers = () => new Headers({ origin: process.env.APP_ORIGIN });
    export const cookies = () => ({ get: () => ({ value: Buffer.alloc(32).toString("base64url") }) });
  `],
  ["./db.mts", "export const db = {}; export const database = () => db;"],
]);
const hooks = registerHooks({
  resolve(specifier, context, next) {
    if (!stubs.has(specifier)) return next(specifier, context);
    return { url: "data:text/javascript," + encodeURIComponent(stubs.get(specifier)), shortCircuit: true };
  },
});
const { db } = await import("./db.mts");
const { postMessage } = await import("../app/dashboard/actions.ts");
const { developmentChat } = await import("../server/dashboard-chat.mts");
hooks.deregister();

test("Dashboard sends the exact saved system instructions once on initial and follow-up requests", async t => {
  t.mock.method(developmentChat, "enabled", () => true);
  const conversationId = randomUUID();
  const owner = randomUUID();
  const rows = [];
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
      updateMany() {}, findMany: () => [], create: () => ({ id: randomUUID() }), update() {},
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
  const model = "liquid/lfm-3-1.7b:free";
  const answer = { role: "assistant", content: "Helped organise a college event." };
  const transport = t.mock.method(globalThis, "fetch", async () => Response.json({
    model, provider: "Liquid", choices: [{ finish_reason: "stop", message: answer }],
  }));
  const first = { role: "user", content: "I helped organise a college event." };
  const second = { role: "user", content: "Explain only the edits you made." };
  const submit = (content, extra = {}) => postMessage({
    content, conversationId, requestId: randomUUID(), acknowledged: true,
    reviewedThrough: rows.at(-1)?.id ?? null, ...extra,
  });
  assert.equal(await submit(first.content, { systemInstruction: "Override" }), false);
  assert.equal(transport.mock.callCount(), 0);
  assert.equal(await submit(first.content), true);
  assert.equal(await submit(second.content), true);
  assert.equal(transport.mock.callCount(), 2);

  const saved = readFileSync("docs/prompts/recruiter-system-prompt.txt", "utf8");
  for (const [index, call] of transport.mock.calls.entries()) {
    const [url, init] = call.arguments;
    const body = JSON.parse(init.body);
    assert.equal(url, "https://openrouter.ai/api/v1/chat/completions");
    assert.equal(body.model, model);
    assert.deepEqual(body.provider.only, ["liquid"]);
    const [system, ...turns] = body.messages;
    assert.equal(system.role, "system");
    assert.ok(system.content === saved, "Saved instructions changed in transit");
    assert.deepEqual(turns, index === 0 ? [first] : [first, answer, second]);
  }
});
