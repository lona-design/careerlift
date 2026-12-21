import { test, after } from "node:test";
import assert from "node:assert/strict";
import crypto, { randomBytes, randomUUID } from "node:crypto";
import { registerHooks } from "node:module";
import { readFileSync } from "node:fs";
import { parseEnv } from "node:util";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "../generated/prisma/client.mts";

// Use only the local database URL. Never use the application's HMAC keys.
const connectionString = parseEnv(readFileSync(".env", "utf8")).DATABASE_URL;
if (!URL.canParse(connectionString)) throw new Error("Local test database configuration required");
const url = new URL(connectionString);
if (!["postgres:", "postgresql:"].includes(url.protocol) ||
    !["localhost", "127.0.0.1", "[::1]"].includes(url.hostname) || url.search ||
    url.pathname !== "/careerlift" || (url.port && url.port !== "5432")) {
  throw new Error("Expected the local CareerLift database");
}
const db = new PrismaClient({ adapter: new PrismaPg({ connectionString, max: 8 }) });
after(() => db.$disconnect());

const hooks = registerHooks({
  resolve(specifier, context, next) {
    if (specifier === "server-only") return { url: "data:text/javascript,", shortCircuit: true };
    return next(specifier, context);
  },
});
const { admitAuthRequest } = await import("../server/auth-rate-limit.mts");
const { issueEmailCode } = await import("../server/auth-challenge.mts");
const { emailIdentifier, ipIdentifier, matchesCode, isExpired } = await import("../server/auth.mts");
hooks.deregister();

const request = "REQUEST_CODE";
const verify = "VERIFY_CODE";
const allowed = { allowed: true, retryAfterSeconds: 0 };
const blocked = seconds => ({ allowed: false, retryAfterSeconds: seconds });
const run = randomUUID();
const email = i => run + "-user" + i + "@example.invalid";
const ip = i => "192.0.2." + i;
const start = Date.UTC(2026, 0, 1);
const windowMs = 900_000;

async function fixture(t, size = 2) {
  process.env.AUTH_CODE_HMAC_KEY = randomBytes(32).toString("hex");
  process.env.AUTH_RATE_LIMIT_HMAC_KEY = randomBytes(32).toString("hex");
  let now = start;
  t.mock.method(Date, "now", () => now);

  const ids = Array.from({ length: size }, (_, i) => i + 1);
  const where = { OR: [
    { scope: "EMAIL", subjectDigest: { in: ids.map(i => emailIdentifier(email(i))) } },
    { scope: "IP", subjectDigest: { in: ids.map(i => ipIdentifier(ip(i))) } },
  ] };
  // A fresh key per case isolates even identical synthetic addresses across runs.
  assert.equal(await db.authRateLimit.count({ where }), 0);
  t.after(async () => {
    await db.authRateLimit.deleteMany({ where });
    assert.equal(await db.authRateLimit.count({ where }), 0);
  });

  return {
    at(offset) { now = start + offset; },
    submit(operation, e = 1, p = 1) {
      assert.ok(ids.includes(e) && ids.includes(p));
      return admitAuthRequest(db, operation, email(e), ip(p));
    },
    async counts(operation) {
      const rows = await db.authRateLimit.findMany({ where: { ...where, operation } });
      const totals = { EMAIL: 0, IP: 0 };
      for (const row of rows) totals[row.scope] += row.admittedAt.length;
      return totals;
    },
  };
}

for (const [operation, emailLimit, ipLimit] of [[request, 3, 15], [verify, 10, 50]]) {
  test(operation + " limits normalized email across IPs without charging a blocked IP", async t => {
    const f = await fixture(t);
    for (let i = 0; i < emailLimit; i++) assert.deepEqual(await f.submit(operation), allowed);
    const result = await admitAuthRequest(db, operation, " " + email(1).toUpperCase(), ip(2));
    assert.deepEqual(result, blocked(900));
    assert.deepEqual(await f.counts(operation), { EMAIL: emailLimit, IP: emailLimit });
    assert.deepEqual(await f.submit(operation, 2, 2), allowed);
  });

  test(operation + " enforces IP capacity across concurrent distinct emails", async t => {
    const f = await fixture(t, ipLimit + 3);
    // Settle every transaction before assertions or cleanup, even on failure.
    const results = await Promise.allSettled(Array.from({ length: ipLimit + 3 },
      (_, i) => f.submit(operation, i + 1, 1)));
    assert.equal(results.filter(r => r.status === "rejected").length, 0);
    assert.equal(results.filter(r => r.value.allowed).length, ipLimit);
    assert.equal(results.filter(r => r.value.retryAfterSeconds === 900).length, 3);
    assert.deepEqual(await f.counts(operation), { EMAIL: ipLimit, IP: ipLimit });
  });

  test(operation + " serializes competing first admissions for a shared email", async t => {
    const f = await fixture(t);
    const results = await Promise.allSettled(Array.from({ length: emailLimit + 5 },
      (_, i) => f.submit(operation, 1, 1 + i % 2)));
    assert.equal(results.filter(r => r.status === "rejected").length, 0);
    assert.equal(results.filter(r => r.value.allowed).length, emailLimit);
    assert.deepEqual(await f.counts(operation), { EMAIL: emailLimit, IP: emailLimit });
  });
}

test("requests and verification have separate counters, independent of signup or login", async t => {
  const f = await fixture(t);
  for (let i = 0; i < 3; i++) await f.submit(request);
  assert.deepEqual(await f.submit(request), blocked(900));
  assert.deepEqual(await f.submit(verify), allowed);
});

test("rolling window excludes the exact cutoff, retains newer events and rounds retry up", async t => {
  const f = await fixture(t);
  await f.submit(request);
  f.at(10_001);
  await f.submit(request);
  await f.submit(request);
  f.at(windowMs - 1);
  assert.deepEqual(await f.submit(request), blocked(1));
  f.at(windowMs);
  assert.deepEqual(await f.submit(request), allowed);
  assert.deepEqual(await f.submit(request), blocked(11));
  f.at(windowMs + 10_001);
  assert.deepEqual(await f.submit(request), allowed);
  assert.deepEqual(await f.counts(request), { EMAIL: 2, IP: 2 });
});

test("retry waits for the later opening when both scopes are full", async t => {
  const f = await fixture(t, 16);
  for (let i = 0; i < 3; i++) await f.submit(request, 1, 2);
  f.at(30_000);
  for (let e = 2; e <= 16; e++) await f.submit(request, e, 1);
  f.at(60_000);
  assert.deepEqual(await f.submit(request), blocked(870));
  f.at(windowMs);
  assert.deepEqual(await f.submit(request), blocked(30));
  f.at(windowMs + 30_000);
  assert.deepEqual(await f.submit(request), allowed);
});

async function challengeFixture(t, size) {
  const f = await fixture(t, size);
  const where = { email: email(1) };
  assert.equal(await db.emailCodeChallenge.count({ where }), 0);
  t.after(async () => {
    await db.emailCodeChallenge.deleteMany({ where });
    assert.equal(await db.emailCodeChallenge.count({ where }), 0);
  });
  const codes = [];
  return {
    ...f, codes,
    read: () => db.emailCodeChallenge.findUnique({ where }),
    issue(signup = false, receive = code => { codes.push(code); }) {
      return issueEmailCode(db, signup
        ? { purpose: "SIGNUP", email: " " + email(1).toUpperCase() + " ", name: " Test ", ip: ip(2) }
        : { purpose: "LOGIN", email: email(1), ip: ip(1) }, receive);
    },
  };
}

test("issuance commits a digest before handoff and expires at exactly five minutes", async t => {
  const f = await challengeFixture(t);
  const result = await f.issue(true, async code => {
    const row = await f.read();
    assert.ok(/^\d{6}$/.test(code));
    assert.equal(row.codeDigest.length, 32);
    assert.ok(matchesCode(row, code, row.codeDigest));
    f.codes.push(code);
  });
  assert.equal(f.codes.length, 1);
  const row = await f.read();
  assert.equal(row.purpose, "SIGNUP");
  assert.equal(row.pendingName, "test");
  assert.equal(row.issuedAt.getTime(), start);
  assert.equal(row.expiresAt.getTime(), start + 300_000);
  assert.equal(isExpired(row.expiresAt, new Date(start + 299_999)), false);
  assert.equal(isExpired(row.expiresAt, new Date(start + 300_000)), true);
  assert.deepEqual(Object.keys(result).sort(), ["allowed", "challengeId", "expiresAt", "retryAfterSeconds"]);
  assert.deepEqual(result, { ...allowed, challengeId: row.challengeId, expiresAt: row.expiresAt });
});

test("normalized signup and login share cooldown across IPs and replace at 60 seconds", async t => {
  const f = await challengeFixture(t);
  const first = await f.issue(true);
  assert.deepEqual(await f.issue(), blocked(60));
  f.at(59_999);
  assert.deepEqual(await f.issue(), blocked(1));
  assert.equal((await f.read()).challengeId, first.challengeId);
  assert.equal(f.codes.length, 1);
  assert.deepEqual(await f.counts(request), { EMAIL: 1, IP: 1 });
  f.at(60_000);
  assert.ok((await f.issue()).allowed);
  const row = await f.read();
  assert.notEqual(row.challengeId, first.challengeId);
  assert.equal(row.purpose, "LOGIN");
  assert.equal(row.pendingName, null);
  assert.equal(row.failedAttempts, 0);
  assert.equal(row.expiresAt.getTime(), start + 360_000);
  assert.ok(!matchesCode(row, f.codes[0], row.codeDigest));
  assert.ok(matchesCode(row, f.codes[1], row.codeDigest));
  assert.deepEqual(await f.counts(request), { EMAIL: 2, IP: 2 });
});

test("resends preserve email history and wait for both rolling limit and cooldown", async t => {
  const f = await challengeFixture(t);
  await f.issue();
  f.at(60_000);
  await f.issue(true);
  f.at(120_000);
  const third = await f.issue();
  assert.deepEqual(await f.issue(true), blocked(780));
  assert.equal((await f.read()).challengeId, third.challengeId);
  assert.equal(f.codes.length, 3);
  f.at(windowMs);
  assert.ok((await f.issue()).allowed);
  assert.deepEqual(await f.counts(request), { EMAIL: 3, IP: 3 });
});

test("a full IP scope blocks issuance without creating a challenge", async t => {
  const f = await challengeFixture(t, 16);
  for (let i = 2; i <= 16; i++) await f.submit(request, i);
  assert.deepEqual(await f.issue(), blocked(900));
  assert.equal(await f.read(), null);
  assert.equal(f.codes.length, 0);
  assert.deepEqual(await f.counts(request), { EMAIL: 15, IP: 15 });
});

test("concurrent signup and login admit one first issue and one replacement", async t => {
  const f = await challengeFixture(t);
  for (const n of [1, 2]) {
    f.at((n - 1) * 60_000);
    const results = await Promise.allSettled(Array.from({ length: 8 }, (_, i) => f.issue(i % 2)));
    assert.ok(results.every(r => r.status === "fulfilled"));
    assert.equal(results.filter(r => r.value.allowed).length, 1);
    assert.equal(results.filter(r => r.value.retryAfterSeconds === 60).length, 7);
    const row = await f.read();
    assert.equal(f.codes.length, n);
    assert.ok(matchesCode(row, f.codes[n - 1], row.codeDigest));
    assert.deepEqual(await f.counts(request), { EMAIL: n, IP: n });
  }
});

test("a repeated code generation failure rolls back replacement and both charges", async t => {
  const f = await challengeFixture(t);
  t.mock.method(crypto, "randomInt", () => 0);
  const first = await f.issue();
  f.at(60_000);
  await assert.rejects(f.issue(), /distinct code/);
  assert.equal((await f.read()).challengeId, first.challengeId);
  assert.equal(f.codes.length, 1);
  assert.deepEqual(await f.counts(request), { EMAIL: 1, IP: 1 });
});
