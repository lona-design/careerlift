// Run after npm run build. Only the synthetic user created below is modified.
import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { randomBytes, randomUUID, createHash } from "node:crypto";
import { once } from "node:events";
import { readFileSync } from "node:fs";
import { parseEnv } from "node:util";
import pg from "pg";

const connectionString = parseEnv(readFileSync(".env", "utf8")).DATABASE_URL;
if (!URL.canParse(connectionString)) throw new Error("Local test database required");
const url = new URL(connectionString);
if (!["postgres:", "postgresql:"].includes(url.protocol) || url.search ||
    !["localhost", "127.0.0.1", "[::1]"].includes(url.hostname) ||
    (url.port && url.port !== "5432") || url.pathname !== "/careerlift") {
  throw new Error("Expected the local CareerLift database");
}

async function dashboard(t, databaseUrl) {
  const child = spawn(process.execPath, [
    "node_modules/next/dist/bin/next", "start", "-H", "127.0.0.1", "-p", "0",
  ], {
    env: { ...process.env, DATABASE_URL: databaseUrl, NEXT_TELEMETRY_DISABLED: "1" },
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
  return async token => {
    const response = await fetch(address + "/dashboard", {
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
