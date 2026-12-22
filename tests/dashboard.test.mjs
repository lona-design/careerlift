// Run after npm run build. Use synthetic users and isolated rate identifiers.
import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { randomBytes, randomUUID, createHash, createHmac } from "node:crypto";
import { once } from "node:events";
import { readFileSync } from "node:fs";
import { registerHooks } from "node:module";
import { parseEnv } from "node:util";
import pg from "pg";
import { request } from "node:http";
import { developmentProxy, host } from "../scripts/dev-proxy.mjs";
import { observedReply, expectedReply } from "./fixtures/college-event.mjs";

const connectionString = parseEnv(readFileSync(".env", "utf8")).DATABASE_URL;
if (!URL.canParse(connectionString)) throw new Error("Local test database required");
const url = new URL(connectionString);
if (!["postgres:", "postgresql:"].includes(url.protocol) || url.search ||
    !["localhost", "127.0.0.1", "[::1]"].includes(url.hostname) ||
    (url.port && url.port !== "5432") || url.pathname !== "/careerlift") {
  throw new Error("Expected the local CareerLift database");
}

async function dashboard(t, databaseUrl, settings = {}) {
  const child = spawn(process.execPath, [
    "node_modules/next/dist/bin/next", "start", "-H", "127.0.0.1", "-p", "0",
  ], {
    env: { ...process.env, ...settings, DATABASE_URL: databaseUrl, NEXT_TELEMETRY_DISABLED: "1" },
    stdio: ["ignore", "pipe", "ignore"],
  });
  t.after(async () => {
    if (child.exitCode !== null) return;
    const stopped = once(child, "exit");
    child.kill();
    await stopped;
  });

  let output = "";
  for await (const chunk of child.stdout.iterator({ destroyOnReturn: false })) {
    output += chunk;
    if (output.includes("Ready in")) break;
  }
  const address = output.match(/http:\/\/127\.0\.0\.1:\d+/)?.[0];
  if (!address) throw new Error("Build the app before running Dashboard tests");
  return async (token, suffix = "") => {
    const response = await fetch(address + "/dashboard" + suffix, {
      redirect: "manual",
      headers: token ? { Cookie: "__Host-careerlift_session=" + token } : {},
    });
    const html = await response.text();
    if (token) assert.ok(!html.includes(token));
    return { response, html };
  };
}

function checkBlocked({ response, html }) {
  assert.equal(response.status, 307);
  assert.equal(response.headers.get("location"), "/auth");
  assert.ok(!html.includes("Upload CV"));
}

test("the Dashboard displays exactly the saved plain reply and untouched user message", async t => {
  const visit = await dashboard(t, connectionString);
  const hooks = registerHooks({
    resolve(specifier, context, next) {
      if (specifier === "server-only") return { url: "data:text/javascript,", shortCircuit: true };
      return next(specifier, context);
    },
  });
  const { database } = await import("../server/db.mts");
  const { createConversation, sendMessage, appendAssistantMessage } = await import("../server/chat.mts");
  hooks.deregister();
  const original = process.env;
  process.env = { ...original, DATABASE_URL: connectionString, OPENROUTER_API_KEY: "synthetic-key" };
  t.after(() => { process.env = original; });
  const db = database();
  const ownerId = randomUUID();
  const token = randomBytes(32).toString("base64url");
  const tokenDigest = createHash("sha256").update(token).digest();
  t.after(async () => {
    const cleanup = [
      [db.generationAttempt, { ownerId }], [db.chatRequest, { ownerId }],
      [db.message, { conversation: { ownerId } }], [db.conversation, { ownerId }],
      [db.session, { userId: ownerId }], [db.user, { id: ownerId }],
    ];
    try {
      for (const [table, where] of cleanup) {
        await table.deleteMany({ where });
        assert.equal(await table.count({ where }), 0);
      }
    } finally {
      await db.$disconnect();
    }
  });
  await db.user.create({ data: { id: ownerId, email: ownerId + "@example.invalid", name: "test" } });
  await db.session.create({ data: { userId: ownerId, tokenDigest } });
  const { id: conversationId } = await createConversation(token);
  const content = "I **helped** organise a college event.";
  const transport = t.mock.method(globalThis, "fetch", async () => Response.json({
    model: "liquid/lfm-3-1.7b:free", provider: "Liquid",
    choices: [{ finish_reason: "stop", message: { role: "assistant", content: observedReply } }],
  }));
  const answer = await sendMessage(token, {
    conversationId, content, acknowledged: true, reviewedThrough: null,
  }, randomUUID());
  assert.equal(transport.mock.callCount(), 1);
  transport.mock.restore();
  const saved = await db.message.findMany({ where: { conversationId }, orderBy: { position: "asc" } });
  assert.equal(saved[0].content, content);
  assert.equal(saved[1].content, expectedReply);
  assert.equal(answer.content, saved[1].content);
  const { response, html } = await visit(token, "?chat=" + conversationId);
  assert.equal(response.status, 200);
  assert.ok(html.includes("<p>" + saved[0].content + "</p>"));
  assert.ok(html.includes("<p>" + saved[1].content + "</p>"));
  const appended = await appendAssistantMessage(token, { conversationId, content: "**Example**" });
  assert.equal(appended.content, "Example");
});

test("Dashboard checks every session and prevents shared caching", async t => {
  const visit = await dashboard(t, connectionString);
  checkBlocked(await visit());
  checkBlocked(await visit("malformed"));
  checkBlocked(await visit(randomBytes(32).toString("base64url")));

  const db = new pg.Client({ connectionString });
  await db.connect();
  t.after(() => db.end());
  const id = randomUUID();
  const email = id + "@example.invalid";
  const token = randomBytes(32).toString("base64url");
  const digest = createHash("sha256").update(token).digest();
  await db.query('INSERT INTO "User" (id, email, name) VALUES ($1, $2, $3)', [id, email, "test"]);
  try {
    await db.query('INSERT INTO "Session" ("userId", "tokenDigest") VALUES ($1, $2)', [id, digest]);
    const { response, html } = await visit(token);
    assert.equal(response.status, 200);
    assert.ok(html.includes("Upload CV"));
    assert.match(response.headers.get("cache-control"), /private/);
    assert.match(response.headers.get("cache-control"), /no-store/);
    checkBlocked(await visit());

    for (const [age, idle] of [[31, 31], [481, 1]]) {
      const ago = minutes => new Date(Date.now() - minutes * 60_000);
      const updated = await db.query('UPDATE "Session" SET "issuedAt"=$1, "lastActiveAt"=$2 WHERE "tokenDigest"=$3',
        [ago(age), ago(idle), digest]);
      assert.equal(updated.rowCount, 1);
      checkBlocked(await visit(token));
    }
  } finally {
    await db.query('DELETE FROM "Session" WHERE "userId"=$1 AND "tokenDigest"=$2', [id, digest]);
    await db.query('DELETE FROM "User" WHERE id=$1 AND email=$2', [id, email]);
    assert.equal((await db.query('SELECT 1 FROM "Session" WHERE "userId"=$1', [id])).rowCount, 0);
    assert.equal((await db.query('SELECT 1 FROM "User" WHERE id=$1', [id])).rowCount, 0);
  }
});

test("unreachable database exposes only the session check failure", async t => {
  const visit = await dashboard(t, "postgresql://127.0.0.1:1/unavailable");
  const { html } = await visit(randomBytes(32).toString("base64url"));
  assert.ok(html.includes("check your session"));
  assert.ok(!html.includes("Upload CV") && !html.includes("Chat history"));
  assert.ok(!html.includes("ECONNREFUSED"));
});

async function logoutProxy(t, databaseUrl) {
  const key = randomBytes(32).toString("hex");
  const rate = randomBytes(32).toString("hex");
  const origin = "https://127.0.0.1:3000";
  const visit = await dashboard(t, databaseUrl, {
    APP_ORIGIN: origin, AUTH_PROXY_KEY: key, AUTH_RATE_LIMIT_HMAC_KEY: rate,
  });
  const upstream = new URL((await visit()).response.url);
  const proxy = developmentProxy(Number(upstream.port), key);
  proxy.listen(0, host);
  await once(proxy, "listening");
  t.after(() => proxy.stop());

  const manifest = JSON.parse(readFileSync(".next/server/server-reference-manifest.json", "utf8"));
  const action = Object.keys(manifest.node).find(id => manifest.node[id].exportedName === "logout");
  assert.ok(action);
  async function post(isAction, token) {
    const headers = {
      host: new URL(origin).host, origin,
      "x-careerlift-client-ip": "192.0.2.7", "x-careerlift-proxy-key": "spoof",
      "x-forwarded-for": "192.0.2.8", "x-real-ip": "192.0.2.9",
    };
    if (token) headers.cookie = "__Host-careerlift_session=" + token;
    if (isAction) headers["next-action"] = action;
    const req = request({
      host, port: proxy.address().port, method: "POST", headers,
      path: isAction ? "/dashboard?test=1" : "/api/auth/logout",
    });
    const pending = once(req, "response");
    req.end(isAction ? "[null]" : "");
    const [response] = await pending;
    let body = "";
    for await (const chunk of response) body += chunk;
    assert.ok(!body.includes(key) && !body.includes(rate));
    if (token) assert.ok(!body.includes(token));
    assert.match(response.headers["cache-control"], /no-store/);
    return { response, body };
  }
  return { visit, post, rate };
}

test("database outage through proxy never clears cookies or signals successful logout", async t => {
  const { post } = await logoutProxy(t, "postgresql://127.0.0.1:1/unavailable");
  for (const isAction of [false, true]) {
    const { response, body } = await post(isAction, randomBytes(32).toString("base64url"));
    assert.ok(!response.headers["set-cookie"] && !response.headers["x-action-redirect"]);
    if (isAction) assert.ok(body.includes("Couldn’t log out"));
    else assert.equal(response.statusCode, 503);
    assert.ok(!body.includes("ECONNREFUSED"));
  }
});

test("running proxy shares the socket counter across Dashboard action and API", async t => {
  const { visit, post, rate } = await logoutProxy(t, connectionString);
  async function logout(isAction, token) {
    const { response } = await post(isAction, token);
    assert.ok(response.headers["set-cookie"]?.some(value => value.includes("Max-Age=0")));
    if (isAction) {
      assert.equal(response.statusCode, 200);
      assert.ok(response.headers["x-action-redirect"]?.startsWith("/auth;"));
    }
    return response;
  }

  const db = new pg.Client({ connectionString });
  await db.connect();
  t.after(() => db.end());
  const id = randomUUID();
  const digest = createHmac("sha256", rate).update(JSON.stringify(["IP", host])).digest();
  const counter = `FROM "AuthRateLimit" WHERE operation='LOGOUT' AND scope='IP' AND "subjectDigest"=$1`;
  assert.equal((await db.query("SELECT 1 " + counter, [digest])).rowCount, 0);
  await db.query('INSERT INTO "User" (id, email, name) VALUES ($1, $2, $3)', [id, id + "@example.invalid", "test"]);
  try {
    for (let i = 0; i < 29; i++) assert.equal((await logout(false)).statusCode, 204);
    for (const isAction of [true, false, true]) {
      const token = randomBytes(32).toString("base64url");
      await db.query('INSERT INTO "Session" ("userId", "tokenDigest") VALUES ($1, $2)',
        [id, createHash("sha256").update(token).digest()]);
      assert.equal((await visit(token)).response.status, 200);
      const result = await logout(isAction, token);
      if (!isAction) {
        assert.equal(result.statusCode, 429);
        assert.ok(Number(result.headers["retry-after"]) > 0);
      }
      checkBlocked(await visit(token));
      const { rows } = await db.query('SELECT cardinality("admittedAt") AS n ' + counter, [digest]);
      assert.equal(rows[0].n, 30);
    }
  } finally {
    await db.query("DELETE " + counter, [digest]);
    await db.query('DELETE FROM "Session" WHERE "userId"=$1', [id]);
    await db.query('DELETE FROM "User" WHERE id=$1', [id]);
    assert.equal((await db.query("SELECT 1 " + counter, [digest])).rowCount, 0);
    assert.equal((await db.query('SELECT 1 FROM "Session" WHERE "userId"=$1', [id])).rowCount, 0);
    assert.equal((await db.query('SELECT 1 FROM "User" WHERE id=$1', [id])).rowCount, 0);
  }
});

test("private history, ordered messages and confirmed owner-only deletion", async t => {
  const origin = "https://127.0.0.1:3000";
  const visit = await dashboard(t, connectionString, { APP_ORIGIN: origin });
  const db = new pg.Client({ connectionString });
  await db.connect();
  const owners = [randomUUID(), randomUUID()];
  const chats = [randomUUID(), randomUUID()];
  const token = randomBytes(32).toString("base64url");
  const digest = createHash("sha256").update(token).digest();
  t.after(async () => {
    try {
      for (const [table, field, ids] of [
        ["Message", "conversationId", chats], ["Conversation", "id", chats],
        ["Session", "userId", owners], ["User", "id", owners],
      ]) {
        const filter = `FROM "${table}" WHERE "${field}" = ANY($1::uuid[])`;
        await db.query("DELETE " + filter, [ids]);
        assert.equal((await db.query("SELECT 1 " + filter, [ids])).rowCount, 0);
      }
    } finally {
      await db.end();
    }
  });
  for (const [index, owner] of owners.entries()) {
    await db.query('INSERT INTO "User" (id,email,name) VALUES ($1,$2,$3)',
      [owner, owner + "@example.invalid", "test"]);
    await db.query('INSERT INTO "Conversation" (id,"ownerId") VALUES ($1,$2)', [chats[index], owner]);
    for (const position of [2, 1]) {
      await db.query('INSERT INTO "Message" (id,"conversationId",position,role,content) VALUES ($1,$2,$3,$4,$5)',
        [randomUUID(), chats[index], position, "user", "synthetic-" + index + "-" + position]);
    }
  }
  await db.query('INSERT INTO "Session" ("userId","tokenDigest") VALUES ($1,$2)', [owners[0], digest]);
  const [own, foreign] = chats;
  const { response, html } = await visit(token, "?chat=" + own);
  assert.match(response.headers.get("cache-control"), /private.*no-store/);
  assert.ok(html.includes("?chat=" + own) && !html.includes(foreign));
  assert.match(html, /synthetic-0-1.*synthetic-0-2/s);
  const blocked = await visit(token, "?chat=" + foreign);
  assert.ok(blocked.html.includes("Chat unavailable") && !blocked.html.includes("synthetic-1"));

  const manifest = JSON.parse(readFileSync(".next/server/server-reference-manifest.json", "utf8"));
  const action = Object.keys(manifest.node).find(id => manifest.node[id].exportedName === "removeChat");
  assert.ok(action);
  async function remove(conversationId, confirmed) {
    const result = await fetch(response.url, {
      method: "POST",
      headers: {
        origin, "x-forwarded-host": new URL(origin).host, "next-action": action,
        cookie: "__Host-careerlift_session=" + token,
      },
      body: JSON.stringify([{ scope: "conversation", conversationId, confirmed }]),
    });
    assert.equal(result.status, 200);
    assert.match(result.headers.get("cache-control"), /no-store/);
    return result.text();
  }
  assert.match(await remove(own, false), /1:false/);
  assert.match(await remove(foreign, true), /1:false/);
  const active = 'SELECT id FROM "Conversation" WHERE id=ANY($1::uuid[]) AND "deletedAt" IS NULL';
  assert.equal((await db.query(active, [chats])).rowCount, 2);
  assert.match(await remove(own, true), /1:true/);
  assert.deepEqual((await db.query(active, [chats])).rows, [{ id: foreign }]);
  const closed = await visit(token, "?chat=" + own);
  assert.ok(closed.html.includes("No saved chats yet.") && !closed.html.includes("synthetic-0"));
});
