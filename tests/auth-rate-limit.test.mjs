import { test, after } from "node:test";
import assert from "node:assert/strict";
import crypto, { randomBytes, randomUUID } from "node:crypto";
import { registerHooks } from "node:module";
import { readFileSync } from "node:fs";
import { parseEnv } from "node:util";

// Use only the local database URL. Never use the application's HMAC keys.
const connectionString = parseEnv(readFileSync(".env", "utf8")).DATABASE_URL;
if (!URL.canParse(connectionString)) throw new Error("Local test database configuration required");
const url = new URL(connectionString);
if (!["postgres:", "postgresql:"].includes(url.protocol) ||
    !["localhost", "127.0.0.1", "[::1]"].includes(url.hostname) || url.search ||
    url.pathname !== "/careerlift" || (url.port && url.port !== "5432")) {
  throw new Error("Expected the local CareerLift database");
}
process.env.DATABASE_URL = connectionString;

// Direct route tests have no Next.js request lifecycle. Hold callbacks until
// the test explicitly finishes the response, without changing production code.
const lifecycle = "data:text/javascript," + encodeURIComponent(`
  import { mock } from "node:test";
  export const after = mock.fn();
`);
const { after: scheduled } = await import(lifecycle);
const hooks = registerHooks({
  resolve(specifier, context, next) {
    if (specifier === "next/server" && context.parentURL?.endsWith("/api/auth/verify/route.ts")) {
      return { url: lifecycle, shortCircuit: true };
    }
    if (specifier === "server-only") return { url: "data:text/javascript,", shortCircuit: true };
    return next(specifier, context);
  },
});
const { database } = await import("../server/db.mts");
const db = database();
after(() => db.$disconnect());
const { admitAuthRequest } = await import("../server/auth-rate-limit.mts");
const { issueEmailCode } = await import("../server/auth-challenge.mts");
const { emailIdentifier, ipIdentifier, matchesCode, isExpired } = await import("../server/auth.mts");
const { verifyEmailCode } = await import("../server/auth-verification.mts");
const { digestSessionToken } = await import("../server/auth.mts");
const { validateSession, logoutSession } = await import("../server/auth-session.mts");
const { NextRequest, NextResponse } = await import("next/server.js");
const { readSessionCookie, setSessionCookie } = await import("../server/auth-cookie.mts");
const { POST } = await import("../app/api/auth/logout/route.ts");
const { POST: verifyPost } = await import("../app/api/auth/verify/route.ts");
const { POST: requestPost } = await import("../app/api/auth/request-code/route.ts");
const { default: nodemailer } = await import("nodemailer");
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

async function verificationFixture(t, size = 2) {
  const f = await challengeFixture(t, size);
  const where = { email: email(1) };
  const sessions = { where: { user: where } };
  assert.equal(await db.user.count({ where }), 0);
  t.after(async () => {
    await db.session.deleteMany(sessions);
    assert.equal(await db.session.count(sessions), 0);
    await db.user.deleteMany({ where });
    assert.equal(await db.user.count({ where }), 0);
  });

  return {
    ...f,
    user: () => db.user.findUnique({ where }),
    sessionCount: () => db.session.count(sessions),
    async begin(signup = true) {
      const issued = await f.issue(signup);
      assert.ok(issued.allowed);
      return {
        email: " " + email(1).toUpperCase() + " ",
        ip: ip(1),
        purpose: signup ? "SIGNUP" : "LOGIN",
        challengeId: issued.challengeId,
        code: f.codes.at(-1),
      };
    },
  };
}

test("wrong guesses commit across devices and the fifth clears the digest", async t => {
  const f = await verificationFixture(t);
  const input = await f.begin();
  const wrong = String((Number(input.code) + 1) % 1_000_000).padStart(6, "0");
  for (let n = 1; n <= 5; n++) {
    const result = await verifyEmailCode(db, { ...input, code: wrong, ip: ip(1 + n % 2) });
    assert.equal(result.status, "invalid");
    const row = await f.read();
    assert.equal(row.failedAttempts, n);
    assert.equal(row.codeDigest === null, n === 5);
    assert.deepEqual(await f.counts(verify), { EMAIL: n, IP: n });
  }
  assert.equal((await verifyEmailCode(db, input)).status, "invalid");
  assert.equal(await f.user(), null);
  assert.deepEqual(await f.counts(verify), { EMAIL: 6, IP: 6 });
});

test("exact expiry rejects a correct code and charges verification", async t => {
  const f = await verificationFixture(t);
  const input = await f.begin();
  f.at(300_000);
  assert.equal((await verifyEmailCode(db, input)).status, "invalid");
  assert.equal(await f.user(), null);
  assert.deepEqual(await f.counts(verify), { EMAIL: 1, IP: 1 });
});

test("wrong email, purpose and replaced ID leave current attempts intact", async t => {
  const f = await verificationFixture(t);
  const old = await f.begin();
  f.at(60_000);
  const current = await f.begin();
  for (const input of [
    old,
    { ...current, email: email(2) },
    { ...current, purpose: "LOGIN" },
    { ...current, challengeId: old.challengeId },
  ]) {
    assert.equal((await verifyEmailCode(db, input)).status, "invalid");
  }
  assert.equal((await f.read()).failedAttempts, 0);
  assert.deepEqual(await f.counts(verify), { EMAIL: 4, IP: 4 });
  assert.equal((await verifyEmailCode(db, current)).status, "verified");
});

test("signup and login use one account, store token digests and reject replay", async t => {
  const f = await verificationFixture(t);
  const signup = await f.begin();
  f.at(299_999);
  const result = await verifyEmailCode(db, signup);
  assert.equal(result.status, "verified");
  const user = await f.user();
  assert.equal(user.name, "test");
  const session = await db.session.findUnique({
    where: { tokenDigest: digestSessionToken(result.token) },
  });
  assert.equal(session.userId, user.id);
  assert.equal(session.issuedAt.getTime(), start + 299_999);
  assert.equal(session.lastActiveAt.getTime(), session.issuedAt.getTime());
  assert.ok((await f.read()).codeDigest === null);
  assert.equal((await verifyEmailCode(db, signup)).status, "invalid");
  assert.equal(await f.sessionCount(), 1);

  const login = await f.begin(false);
  assert.equal((await verifyEmailCode(db, login)).status, "verified");
  assert.equal((await f.user()).id, user.id);
  assert.equal(await f.sessionCount(), 2);
  f.at(360_000);
  const duplicate = await f.begin();
  assert.equal((await verifyEmailCode(db, duplicate)).status, "invalid");
  assert.equal(await f.sessionCount(), 2);
});

test("login cannot create a missing user", async t => {
  const f = await verificationFixture(t);
  const login = await f.begin(false);
  assert.equal((await verifyEmailCode(db, login)).status, "invalid");
  assert.equal(await f.user(), null);
});

test("simultaneous submissions produce one signup session and charge all submissions", async t => {
  const f = await verificationFixture(t);
  const input = await f.begin();
  const requests = Array.from({ length: 8 }, (_, i) =>
    verifyEmailCode(db, { ...input, ip: ip(1 + i % 2) }));
  const results = await Promise.allSettled(requests);
  assert.ok(results.every(r => r.status === "fulfilled"));
  assert.equal(results.filter(r => r.value.status === "verified").length, 1);
  assert.equal(results.filter(r => r.value.status === "invalid").length, 7);
  assert.equal(await f.sessionCount(), 1);
  assert.deepEqual(await f.counts(verify), { EMAIL: 8, IP: 8 });
});

test("both verification scopes throttle before consuming a valid code", async t => {
  const f = await verificationFixture(t, 6);
  const input = await f.begin();
  for (let i = 0; i < 10; i++) {
    for (let e = 2; e <= 6; e++) await f.submit(verify, e);
  }
  const byIP = await verifyEmailCode(db, input);
  assert.equal(byIP.status, "throttled");
  assert.equal(byIP.retryAfterSeconds, 900);

  const other = { ...input, ip: ip(2) };
  for (let i = 0; i < 10; i++) {
    const result = await verifyEmailCode(db, { ...other, purpose: "LOGIN" });
    assert.equal(result.status, "invalid");
  }
  const byEmail = await verifyEmailCode(db, other);
  assert.equal(byEmail.status, "throttled");
  assert.equal(byEmail.retryAfterSeconds, 900);
  assert.deepEqual(await f.counts(verify), { EMAIL: 60, IP: 60 });
  assert.ok((await f.read()).codeDigest);
  assert.equal(await f.user(), null);
});

test("failure after session insertion rolls back signup and leaves the code usable", async t => {
  const f = await verificationFixture(t);
  const input = await f.begin();
  const failing = db.$extends({
    query: {
      session: {
        async create({ args, query }) {
          await query(args);
          throw new Error("Synthetic failure after insert");
        },
      },
    },
  });
  await assert.rejects(verifyEmailCode(failing, input), /Synthetic failure after insert/);
  assert.equal(await f.sessionCount(), 0);
  assert.equal(await f.user(), null);
  assert.deepEqual(await f.counts(verify), { EMAIL: 0, IP: 0 });
  assert.equal((await verifyEmailCode(db, input)).status, "verified");
  assert.equal(await f.sessionCount(), 1);
});

test("concurrent wrong guesses stop at five without losing verification charges", async t => {
  const f = await verificationFixture(t);
  const input = await f.begin();
  const wrong = String((Number(input.code) + 1) % 1_000_000).padStart(6, "0");
  const requests = Array.from({ length: 8 }, (_, i) =>
    verifyEmailCode(db, { ...input, code: wrong, ip: ip(1 + i % 2) }));
  const results = await Promise.allSettled(requests);
  assert.ok(results.every(r => r.status === "fulfilled" && r.value.status === "invalid"));
  const row = await f.read();
  assert.equal(row.failedAttempts, 5);
  assert.ok(row.codeDigest === null);
  assert.deepEqual(await f.counts(verify), { EMAIL: 8, IP: 8 });
  assert.equal(await f.user(), null);
});

const minute = 60_000;
const idle = 30 * minute;
const absolute = 8 * 60 * minute;

async function sessionFixture(t) {
  const f = await verificationFixture(t);
  const result = await verifyEmailCode(db, await f.begin());
  assert.equal(result.status, "verified");
  const { token } = result;
  const where = { tokenDigest: digestSessionToken(token) };
  const identity = { userId: (await f.user()).id };

  return {
    ...f,
    token,
    identity,
    validate: () => validateSession(db, token),
    logout: () => logoutSession(db, token),
    async checkActivity(offset) {
      const row = await db.session.findUniqueOrThrow({ where });
      assert.equal(row.issuedAt.getTime(), start);
      assert.equal(row.lastActiveAt.getTime(), start + offset);
    },
  };
}

test("valid sessions return only user ID and refresh activity without moving backwards", async t => {
  const f = await sessionFixture(t);
  f.at(idle - 1);
  assert.deepEqual(await f.validate(), f.identity);
  await f.checkActivity(idle - 1);

  f.at(minute);
  assert.deepEqual(await f.validate(), f.identity);
  await f.checkActivity(idle - 1);

  f.at(idle + minute);
  assert.deepEqual(await f.validate(), f.identity);
  await f.checkActivity(idle + minute);
});

test("missing, malformed and unknown tokens cannot refresh or log out a session", async t => {
  const f = await sessionFixture(t);
  f.at(minute);
  const unknown = randomBytes(32).toString("base64url");
  const malformed = [
    undefined, null, false, {}, "", f.token.slice(1), f.token + "=", " " + f.token,
    "!".repeat(43), "A".repeat(42) + "B",
  ];
  for (const token of [...malformed, unknown]) {
    assert.equal(await validateSession(db, token), null);
    await logoutSession(db, token);
  }
  await f.checkActivity(0);
  assert.deepEqual(await f.validate(), f.identity);
});

test("idle expiry is inclusive from the latest activity and leaves the row unchanged", async t => {
  const f = await sessionFixture(t);
  f.at(minute);
  assert.deepEqual(await f.validate(), f.identity);
  f.at(minute + idle);
  assert.equal(await f.validate(), null);
  f.at(minute + idle + 1);
  assert.equal(await f.validate(), null);
  await f.checkActivity(minute);
});

test("regular activity cannot extend the exact eight-hour deadline", async t => {
  const f = await sessionFixture(t);
  for (let elapsed = 20 * minute; elapsed < absolute; elapsed += 20 * minute) {
    f.at(elapsed);
    assert.deepEqual(await f.validate(), f.identity);
  }
  f.at(absolute - 1);
  assert.deepEqual(await f.validate(), f.identity);
  f.at(absolute);
  assert.equal(await f.validate(), null);
  f.at(absolute + 1);
  assert.equal(await f.validate(), null);
  await f.checkActivity(absolute - 1);
});

test("logout immediately invalidates only the selected session and is repeatable", async t => {
  const f = await sessionFixture(t);
  f.at(minute);
  const second = await verifyEmailCode(db, await f.begin(false));
  assert.equal(second.status, "verified");
  assert.equal(await f.sessionCount(), 2);

  await f.logout();
  assert.equal(await f.validate(), null);
  await f.logout();
  assert.equal(await f.sessionCount(), 1);
  assert.deepEqual(await validateSession(db, second.token), f.identity);
});

test("concurrent validation and logout never recreate the session", async t => {
  const f = await sessionFixture(t);
  f.at(minute);
  const results = await Promise.allSettled([
    f.validate(), f.logout(), f.validate(), f.logout(), f.validate(), f.validate(),
  ]);
  assert.ok(results.every(result => result.status === "fulfilled"));
  for (const { value } of results) {
    if (value != null) assert.deepEqual(value, f.identity);
  }
  assert.equal(await f.sessionCount(), 0);
  assert.equal(await f.validate(), null);
  assert.equal(await f.sessionCount(), 0);
});

const productionOrigin = "https://careerlift.example.invalid";
const localOrigin = "http://127.0.0.1:3000";
const productionName = "__Host-careerlift_session";

function routeFixture(t, development = false) {
  const original = process.env;
  process.env = { ...original, DATABASE_URL: connectionString };
  process.env.AUTH_PROXY_KEY = randomBytes(32).toString("hex");
  process.env.NODE_ENV = development ? "development" : "production";
  if (development) delete process.env.APP_ORIGIN;
  else process.env.APP_ORIGIN = productionOrigin;
  globalThis.careerLiftDb = db;
  t.after(() => {
    delete globalThis.careerLiftDb;
    process.env = original;
  });
}

function logoutRequest(token, origin = productionOrigin, extra = {}) {
  const headers = new Headers({
    "X-CareerLift-Proxy-Key": process.env.AUTH_PROXY_KEY,
    "X-CareerLift-Client-IP": ip(1),
    ...extra,
  });
  if (origin) headers.set("Origin", origin);
  const name = process.env.NODE_ENV === "development" ? "careerlift_session" : productionName;
  if (token) headers.set("Cookie", name + "=" + token);
  const base = process.env.NODE_ENV === "development" ? localOrigin : productionOrigin;
  return new NextRequest(base + "/api/auth/logout", { method: "POST", headers });
}

function checkResponse(response, status) {
  assert.equal(response.status, status);
  assert.equal(response.body, null);
  assert.equal(response.headers.get("cache-control"), "no-store");
  assert.equal(response.headers.has("access-control-allow-origin"), false);
  assert.equal(response.headers.has("set-cookie"), status === 204);
}

function checkAttributes(response, secure) {
  const header = response.headers.get("set-cookie");
  assert.ok(header.includes("; HttpOnly"));
  assert.ok(header.toLowerCase().includes("; samesite=lax"));
  assert.ok(header.includes("; Path=/"));
  assert.equal(header.includes("; Secure"), secure);
  assert.ok(!header.toLowerCase().includes("domain="));
}

for (const development of [true, false]) {
  const mode = development ? "development" : "production";
  test(mode + " cookie uses original issuance for expiry and matching logout attributes", async t => {
    routeFixture(t, development);
    const f = await verificationFixture(t);
    f.at(123);
    const verified = await verifyEmailCode(db, await f.begin());
    assert.equal(verified.status, "verified");
    const stored = await db.session.findUniqueOrThrow({
      where: { tokenDigest: digestSessionToken(verified.token) },
    });

    f.at(10 * minute);
    const response = new NextResponse(null);
    setSessionCookie(response, verified);
    checkAttributes(response, !development);
    const name = development ? "careerlift_session" : productionName;
    const cookie = response.cookies.get(name);
    assert.ok(cookie.value === verified.token);
    assert.equal(cookie.maxAge, undefined);
    const deadline = stored.issuedAt.getTime() + absolute;
    const header = response.headers.get("set-cookie");
    assert.ok(header.includes("Expires=" + new Date(deadline).toUTCString()));

    const request = logoutRequest(cookie.value, development ? localOrigin : productionOrigin);
    assert.ok(readSessionCookie(request) === verified.token);
    const result = await POST(request);
    checkResponse(result, 204);
    checkAttributes(result, !development);
    const cleared = result.cookies.get(name);
    assert.ok(cleared.value === "");
    assert.equal(cleared.maxAge, 0);
    assert.equal(await f.sessionCount(), 0);
    checkResponse(await POST(request), 204);
  });
}

test("logout safely clears missing, malformed and unknown cookies", async t => {
  routeFixture(t);
  const f = await sessionFixture(t);
  for (const token of [undefined, "malformed", randomBytes(32).toString("base64url")]) {
    checkResponse(await POST(logoutRequest(token)), 204);
  }
  assert.equal(await f.sessionCount(), 1);
});

test("logout fails closed without authenticated socket identity", async t => {
  routeFixture(t);
  const f = await sessionFixture(t);
  checkResponse(await POST(logoutRequest(f.token, productionOrigin, {
    "X-CareerLift-Proxy-Key": randomBytes(32).toString("hex"),
    "X-Forwarded-For": ip(2),
  })), 503);
  assert.equal(await f.sessionCount(), 1);
  assert.deepEqual(await f.counts("LOGOUT"), { EMAIL: 0, IP: 0 });
});

test("concurrent logout counts only 30 per IP and still revokes over limit", async t => {
  routeFixture(t);
  const f = await sessionFixture(t);
  const before = await Promise.all([f.counts(request), f.counts(verify)]);
  const results = await Promise.all(Array.from({ length: 33 }, () => POST(logoutRequest())));
  assert.equal(results.filter(r => r.status === 204).length, 30);
  assert.equal(results.filter(r => r.status === 429).length, 3);
  assert.deepEqual(await f.counts("LOGOUT"), { EMAIL: 0, IP: 30 });
  checkResponse(await POST(logoutRequest(undefined, productionOrigin, {
    "X-CareerLift-Client-IP": ip(2),
  })), 204);

  f.at(windowMs - 1001);
  const result = await POST(logoutRequest(f.token));
  assert.equal(result.status, 429);
  assert.equal(result.headers.get("retry-after"), "2");
  assert.equal(result.headers.get("cache-control"), "no-store");
  assert.equal(result.cookies.get(productionName).maxAge, 0);
  assert.equal(await f.sessionCount(), 0);
  assert.equal(await f.validate(), null);
  f.at(windowMs - 1);
  assert.equal((await POST(logoutRequest())).headers.get("retry-after"), "1");
  f.at(windowMs);
  checkResponse(await POST(logoutRequest()), 204);
  assert.deepEqual(await f.counts("LOGOUT"), { EMAIL: 0, IP: 2 });
  assert.deepEqual(await Promise.all([f.counts(request), f.counts(verify)]), before);
});

test("logout rejects missing and foreign origins despite spoofed proxy headers", async t => {
  routeFixture(t);
  const f = await sessionFixture(t);
  const foreign = "https://other.example.invalid";
  for (const origin of [null, "null", foreign, productionOrigin + ".invalid", localOrigin]) {
    const request = logoutRequest(f.token, origin, {
      Host: "other.example.invalid",
      "X-Forwarded-Host": "other.example.invalid",
      "X-Forwarded-Proto": "https",
    });
    checkResponse(await POST(request), 403);
  }
  assert.equal(await f.sessionCount(), 1);
});

test("production requires an explicit trusted HTTPS origin", async t => {
  routeFixture(t);
  delete process.env.APP_ORIGIN;
  checkResponse(await POST(logoutRequest()), 503);
  for (const origin of [localOrigin, "null", productionOrigin + "/path"]) {
    process.env.APP_ORIGIN = origin;
    checkResponse(await POST(logoutRequest(undefined, origin)), 503);
  }
});

test("failed session deletion returns 503 without clearing the cookie and allows retry", async t => {
  routeFixture(t);
  const f = await sessionFixture(t);
  globalThis.careerLiftDb = db.$extends({
    query: {
      session: {
        async deleteMany() {
          throw new Error("Synthetic deletion failure");
        },
      },
    },
  });
  const request = logoutRequest(f.token);
  checkResponse(await POST(request), 503);
  assert.deepEqual(await f.counts("LOGOUT"), { EMAIL: 0, IP: 0 });
  assert.equal(await f.sessionCount(), 1);
  globalThis.careerLiftDb = db;
  checkResponse(await POST(request), 204);
  assert.equal(await f.sessionCount(), 0);
});

async function verifyRouteFixture(t, handler = verifyPost) {
  routeFixture(t);
  const f = await verificationFixture(t);
  const key = randomBytes(32).toString("hex");
  process.env.AUTH_PROXY_KEY = key;
  scheduled.mock.resetCalls();
  t.after(() => scheduled.mock.resetCalls());
  const sendMail = mockMail(t);
  const verifying = handler === verifyPost;
  const path = verifying ? "/api/auth/verify" : "/api/auth/request-code";
  const { ip: peer, ...input } = verifying ? await f.begin() : {
    ip: ip(1), email: " " + email(1).toUpperCase() + " ", purpose: "SIGNUP", name: " Test ",
  };
  function send(body = input, headers = {}) {
    return handler(new Request(productionOrigin + path, {
      method: "POST",
      headers: {
        Origin: productionOrigin,
        "Content-Type": "application/json",
        "X-CareerLift-Proxy-Key": key,
        "X-CareerLift-Client-IP": peer,
        ...headers,
      },
      body: typeof body === "string" ? body : JSON.stringify(body),
    }));
  }
  return { ...f, input, send, sendMail };
}

test("verify preserves leading zeros and issues a committed session cookie only once", async t => {
  t.mock.method(crypto, "randomInt", () => 42);
  const f = await verifyRouteFixture(t);
  assert.ok(/^0\d{5}$/.test(f.input.code));
  const response = await f.send({ ...f.input, challengeId: f.input.challengeId.toUpperCase() });
  checkResponse(response, 204);
  checkAttributes(response, true);
  const token = response.cookies.get(productionName).value;
  assert.deepEqual(await validateSession(db, token), { userId: (await f.user()).id });
  checkResponse(await f.send(), 401);
  assert.equal(await f.sessionCount(), 1);
});

test("verify rejects malformed, oversized and non-JSON input before admission", async t => {
  const f = await verifyRouteFixture(t);
  for (const name of Object.keys(f.input)) {
    checkResponse(await f.send({ ...f.input, [name]: undefined }), 400);
    checkResponse(await f.send({ ...f.input, [name]: [] }), 400);
  }
  for (const patch of [
    { email: "invalid" }, { email: "a..b@example.invalid" }, { email: "@example.invalid" },
    { email: "grad@" }, { purpose: "OTHER" },
    { challengeId: "invalid" }, { code: 123456 }, { code: "12345" },
    { code: "12345a" }, { code: " 012345 " }, { ip: ip(2) },
  ]) {
    checkResponse(await f.send({ ...f.input, ...patch }), 400);
  }
  checkResponse(await f.send("{"), 400);
  checkResponse(await f.send('{"email":'), 400);
  checkResponse(await f.send([]), 400);
  checkResponse(await f.send("null"), 400);
  checkResponse(await f.send(undefined, { "Content-Type": "text/plain" }), 415);
  checkResponse(await f.send(" ".repeat(4097)), 413);
  checkResponse(await f.send(undefined, { "Content-Length": "5000" }), 413);
  assert.deepEqual(await f.counts(verify), { EMAIL: 0, IP: 0 });
});

test("verify requires trusted origin and authenticated peer IP despite forwarded headers", async t => {
  const f = await verifyRouteFixture(t);
  checkResponse(await f.send(undefined, { Origin: localOrigin }), 403);
  for (const headers of [
    { "X-CareerLift-Proxy-Key": "" },
    { "X-CareerLift-Proxy-Key": randomBytes(32).toString("hex") },
    { "X-CareerLift-Client-IP": "" },
    { "X-CareerLift-Client-IP": ip(1) + ", " + ip(2) },
  ]) {
    checkResponse(await f.send(undefined, { ...headers, "X-Forwarded-For": ip(2) }), 503);
  }
  delete process.env.AUTH_PROXY_KEY;
  checkResponse(await f.send(), 503);
  assert.deepEqual(await f.counts(verify), { EMAIL: 0, IP: 0 });
  assert.equal(await f.sessionCount(), 0);
});

test("verify rejects wrong, missing and expired challenges identically", async t => {
  const f = await verifyRouteFixture(t);
  const wrong = String((Number(f.input.code) + 1) % 1_000_000).padStart(6, "0");
  checkResponse(await f.send({ ...f.input, code: wrong }), 401);
  assert.equal((await f.read()).failedAttempts, 1);
  checkResponse(await f.send({ ...f.input, email: email(2) }), 401);
  f.at(300_000);
  checkResponse(await f.send(), 401);
  assert.equal(await f.sessionCount(), 0);
});

test("verify returns Retry-After without consuming the challenge", async t => {
  const f = await verifyRouteFixture(t);
  for (let i = 0; i < 10; i++) await f.submit(verify);
  f.at(1001);
  const response = await f.send();
  checkResponse(response, 429);
  assert.equal(response.headers.get("retry-after"), "899");
  assert.ok((await f.read()).codeDigest);
  assert.equal(await f.sessionCount(), 0);
});

test("verify fails before consumption on invalid server or cookie configuration", async t => {
  const f = await verifyRouteFixture(t);
  for (const name of ["APP_ORIGIN", "DATABASE_URL", "AUTH_CODE_HMAC_KEY", "AUTH_RATE_LIMIT_HMAC_KEY"]) {
    const saved = process.env[name];
    delete process.env[name];
    checkResponse(await f.send(), 503);
    process.env[name] = saved;
  }
  process.env.APP_ORIGIN = localOrigin;
  checkResponse(await f.send(undefined, { Origin: localOrigin }), 503);
  assert.ok((await f.read()).codeDigest);
  assert.deepEqual(await f.counts(verify), { EMAIL: 0, IP: 0 });
});

test("verify suppresses database errors and rolls back before cookie issuance", async t => {
  const f = await verifyRouteFixture(t);
  globalThis.careerLiftDb = db.$extends({
    query: {
      session: {
        async create() {
          throw new Error("Synthetic insert failure");
        },
      },
    },
  });
  checkResponse(await f.send(), 503);
  assert.equal(await f.sessionCount(), 0);
  assert.equal(await f.user(), null);
  assert.equal(scheduled.mock.callCount(), 0);
  globalThis.careerLiftDb = db;
  checkResponse(await f.send(), 204);
  assert.equal(scheduled.mock.callCount(), 1);
});

function mockMail(t) {
  Object.assign(process.env, {
    SMTP_HOST: "smtp.gmail.com", SMTP_PORT: "465", SMTP_SECURE: "true",
    SMTP_USER: email(2), SMTP_FROM: email(2), SMTP_APP_PASSWORD: "testonlyfakepass",
  });
  const sendMail = t.mock.fn(async () => ({}));
  t.mock.method(nodemailer, "createTransport", () => ({ sendMail }));
  return sendMail;
}

async function requestFixture(t) {
  const f = await verifyRouteFixture(t, requestPost);
  return { ...f, login: { email: email(1), purpose: "LOGIN" } };
}

test("request-code validates JSON, identity and configuration before issuance", async t => {
  const f = await requestFixture(t);
  for (const email of [" A..B@example.invalid ", "grad@", "@example.invalid", "grad@example"]) {
    for (const identity of [f.input, f.login]) {
      checkResponse(await f.send({ ...identity, email }), 400);
    }
  }
  for (const patch of [{ name: " " }, { name: undefined }, { email: "bad" }, { purpose: "OTHER" }]) {
    checkResponse(await f.send({ ...f.input, ...patch }), 400);
  }
  checkResponse(await f.send("{"), 400);
  checkResponse(await f.send(" ".repeat(4097)), 413);
  checkResponse(await f.send(undefined, { Origin: localOrigin }), 403);
  checkResponse(await f.send(undefined, { "X-CareerLift-Proxy-Key": "" }), 503);
  delete process.env.SMTP_APP_PASSWORD;
  checkResponse(await f.send(), 503);
  assert.equal(await f.read(), null);
  assert.deepEqual(await f.counts(request), { EMAIL: 0, IP: 0 });
  assert.equal(f.sendMail.mock.callCount(), 0);
});

test("request-code hands off a committed code and shares cooldown and rolling limits", async t => {
  const f = await requestFixture(t);
  let committed = false;
  f.sendMail.mock.mockImplementation(async mail => {
    const row = await f.read();
    const [code] = mail.text.match(/\b\d{6}\b/);
    committed = mail.to === email(1) && matchesCode(row, code, row.codeDigest);
  });
  const response = await f.send();
  assert.ok(committed);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("cache-control"), "no-store");
  assert.equal(response.headers.has("set-cookie"), false);
  const row = await f.read();
  assert.equal(row.pendingName, "test");
  const data = await response.json();
  assert.deepEqual(Object.keys(data).sort(), ["challengeId", "expiresAt", "resendAt"]);
  assert.equal(data.challengeId, row.challengeId);
  assert.equal(Date.parse(data.expiresAt), start + 300_000);
  assert.equal(Date.parse(data.resendAt), start + 60_000);
  const early = await f.send(f.login);
  checkResponse(early, 429);
  assert.equal(early.headers.get("retry-after"), "60");
  f.at(60_000);
  assert.equal((await f.send(f.login)).status, 200);
  f.at(120_000);
  assert.equal((await f.send()).status, 200);
  const limited = await f.send();
  checkResponse(limited, 429);
  assert.equal(limited.headers.get("retry-after"), "780");
  assert.equal(f.sendMail.mock.callCount(), 3);
});

test("unknown login and duplicate signup keep their purpose and return identical fields", async t => {
  const f = await requestFixture(t);
  const login = await f.send(f.login);
  assert.equal((await f.read()).purpose, "LOGIN");
  await db.user.create({ data: { email: email(1), name: "existing" } });
  f.at(60_000);
  const signup = await f.send();
  assert.equal((await f.read()).purpose, "SIGNUP");
  assert.equal(login.status, 200);
  assert.equal(signup.status, 200);
  assert.deepEqual(Object.keys(await login.json()), Object.keys(await signup.json()));
  assert.equal((await f.user()).name, "existing");
});

for (const replace of [false, true]) {
  test("SMTP failure preserves counters and protects replacement=" + replace, async t => {
    const f = await requestFixture(t);
    f.sendMail.mock.mockImplementation(async () => {
      if (replace) {
        f.at(60_000);
        await f.issue();
      }
      throw new Error("Synthetic SMTP timeout");
    });
    checkResponse(await f.send(), 503);
    assert.equal(f.sendMail.mock.callCount(), 1);
    const row = await f.read();
    if (replace) assert.ok(matchesCode(row, f.codes[0], row.codeDigest));
    else assert.ok(row.codeDigest === null);
    const n = replace ? 2 : 1;
    assert.deepEqual(await f.counts(request), { EMAIL: n, IP: n });
    checkResponse(await f.send(), 429);
  });
}

test("application client preserves auth instants across the Kolkata date boundary", async t => {
  const f = await verificationFixture(t);
  const issued = Date.parse("2026-01-01T18:29:59.876Z");
  const verified = issued + 250;
  f.at(issued - start);
  const input = await f.begin();
  f.at(verified - start);
  const result = await verifyEmailCode(db, input);
  assert.equal(result.status, "verified");

  // Compare absolute database instants too. A symmetric write/read offset
  // could otherwise pass every JavaScript Date round-trip assertion.
  const [row] = await db.$queryRaw`
    SELECT current_setting('TimeZone') AS zone,
      (extract(epoch FROM c."issuedAt") * 1000)::bigint AS issued,
      (extract(epoch FROM c."expiresAt") * 1000)::bigint AS expires,
      (extract(epoch FROM s."issuedAt") * 1000)::bigint AS verified,
      (extract(epoch FROM r."admittedAt"[1]) * 1000)::bigint AS admitted,
      s."lastActiveAt", r."admittedAt"
    FROM "EmailCodeChallenge" c
    JOIN "User" u ON u.email = c.email
    JOIN "Session" s ON s."userId" = u.id
    JOIN "AuthRateLimit" r ON r."subjectDigest" = ${emailIdentifier(email(1))}
    WHERE c.email = ${email(1)} AND r.operation = 'REQUEST_CODE' AND r.scope = 'EMAIL'`;
  assert.equal(row.zone, "UTC");
  assert.equal(row.issued, BigInt(issued));
  assert.equal(row.expires, BigInt(issued + 300_000));
  assert.equal(row.verified, BigInt(verified));
  assert.equal(row.admitted, BigInt(issued));
  assert.equal(row.lastActiveAt.getTime(), verified);
  assert.equal(row.admittedAt[0].getTime(), issued);
  assert.equal((await f.read()).issuedAt.getTime(), issued);
});

test("new signup commits and returns the cookie before one welcome email", async t => {
  const f = await verifyRouteFixture(t);
  const response = await f.send();
  checkResponse(response, 204);
  checkAttributes(response, true);
  assert.ok(await f.user());
  assert.equal(await f.sessionCount(), 1);
  assert.equal(scheduled.mock.callCount(), 1);
  assert.equal(f.sendMail.mock.callCount(), 0);

  const [finish] = scheduled.mock.calls[0].arguments;
  await finish();
  assert.equal(f.sendMail.mock.callCount(), 1);
  const [message] = f.sendMail.mock.calls[0].arguments;
  assert.ok(message.to === email(1));
  const content = message.subject + message.text;
  assert.ok(content.includes("Welcome to CareerLift"));
  const token = response.cookies.get(productionName).value;
  for (const privateValue of [token, f.input.code, f.input.challengeId, email(1), process.env.SMTP_APP_PASSWORD]) {
    assert.ok(!content.includes(privateValue));
  }

  checkResponse(await f.send(), 401);
  assert.equal(scheduled.mock.callCount(), 1);
});

test("login and duplicate signup never schedule a welcome email", async t => {
  const f = await verifyRouteFixture(t);
  await db.user.create({ data: { email: email(1), name: "existing" } });
  checkResponse(await f.send(), 401);
  f.at(60_000);
  const { ip: peer, ...login } = await f.begin(false);
  checkResponse(await f.send(login, { "X-CareerLift-Client-IP": peer }), 204);
  assert.equal(scheduled.mock.callCount(), 0);
  assert.equal(f.sendMail.mock.callCount(), 0);
});

test("incorrect and expired signup codes never schedule a welcome email", async t => {
  const f = await verifyRouteFixture(t);
  const wrong = String((Number(f.input.code) + 1) % 1_000_000).padStart(6, "0");
  checkResponse(await f.send({ ...f.input, code: wrong }), 401);
  f.at(300_000);
  checkResponse(await f.send(), 401);
  assert.equal(scheduled.mock.callCount(), 0);
  assert.equal(f.sendMail.mock.callCount(), 0);
});

test("welcome SMTP failure is sanitized, never retried and leaves the session valid", async t => {
  const f = await verifyRouteFixture(t);
  const warning = t.mock.method(console, "warn", () => {});
  f.sendMail.mock.mockImplementation(async () => { throw new Error("Private SMTP diagnostic"); });
  const response = await f.send();
  checkResponse(response, 204);
  assert.equal(f.sendMail.mock.callCount(), 0);
  const [finish] = scheduled.mock.calls[0].arguments;
  await finish();
  assert.equal(f.sendMail.mock.callCount(), 1);
  assert.equal(scheduled.mock.callCount(), 1);
  assert.equal(warning.mock.callCount(), 1);
  assert.ok(warning.mock.calls[0].arguments.join("") === "Welcome email could not be sent.");
  const token = response.cookies.get(productionName).value;
  assert.deepEqual(await validateSession(db, token), { userId: (await f.user()).id });
});

test("post-response registration failure cannot change the signup response", async t => {
  const f = await verifyRouteFixture(t);
  t.mock.method(console, "warn", () => {});
  scheduled.mock.mockImplementationOnce(() => { throw new Error("Scheduler unavailable"); });
  const response = await f.send();
  checkResponse(response, 204);
  assert.equal(f.sendMail.mock.callCount(), 0);
  const token = response.cookies.get(productionName).value;
  assert.deepEqual(await validateSession(db, token), { userId: (await f.user()).id });
});
