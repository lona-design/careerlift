import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { registerHooks } from "node:module";
import { authEmail } from "../shared/email.mts";

test("shared email schema normalizes before checking valid addresses", () => {
  assert.equal(authEmail.parse(" \tGrad.Name+CV@Example.ORG  "), "grad.name+cv@example.org");
  assert.equal(authEmail.parse("A@careers.example.in"), "a@careers.example.in");
  const longestLocal = "a".repeat(64) + "@example.org";
  assert.equal(authEmail.parse(longestLocal), longestLocal);
  assert.equal(authEmail.safeParse("a" + longestLocal).success, false);
});

test("shared email schema rejects missing parts, invalid dots and internal spaces", () => {
  for (const value of [
    "", "  ", "@example.org", "grad@", "grad.example.org", "grad@example",
    "a..b@example.org", ".grad@example.org", "grad.@example.org",
    "grad@example..org", "first last@example.org",
  ]) {
    assert.equal(authEmail.safeParse(value).success, false, value);
  }
});

// The Node test runner has no Next.js resolver. Only the framework marker
// needs a stand-in here. The helper code and Node crypto run unchanged.
const hooks = registerHooks({
  resolve(specifier, context, next) {
    if (specifier === "server-only") return { url: "data:text/javascript,", shortCircuit: true };
    return next(specifier, context);
  },
});
const auth = await import("../server/auth.mts");
hooks.deregister();

// Never load .env or use inherited application keys in this isolated test process.
const testKey = () => crypto.randomBytes(32).toString("hex");
process.env.AUTH_CODE_HMAC_KEY = testKey();
process.env.AUTH_RATE_LIMIT_HMAC_KEY = testKey();

const challenge = { email: "test@example.com", challengeId: crypto.randomUUID(), purpose: "LOGIN" };
const sample = String(42).padStart(6, "0");
const issued = new Date("2026-01-01T00:00:00Z");
const at = ms => new Date(issued.getTime() + ms);

test("approved D12 and D14 limits and timing", () => {
  assert.deepEqual(auth.authSettings, {
    codeLifetimeMs: 300_000, resendDelayMs: 60_000, maxIncorrectAttempts: 5,
    logout: { ip: 30 },
    rollingWindowMs: 900_000, requestCode: { email: 3, ip: 15 },
    verifyCode: { email: 10, ip: 50 }, sessionIdleMs: 1_800_000, sessionAbsoluteMs: 28_800_000,
  });
});

test("randomInt uses the full six-digit range and pads leading zeros", t => {
  const random = t.mock.method(crypto, "randomInt", max => {
    assert.equal(max, 1_000_000);
    return 42;
  });
  assert.ok(auth.generateCode() === sample);
  random.mock.mockImplementation(() => 0);
  assert.ok(auth.generateCode() === "0".repeat(6));
  random.mock.mockImplementation(() => 999_999);
  assert.ok(auth.generateCode() === "9".repeat(6));
  random.mock.restore();
  assert.ok(/^\d{6}$/.test(auth.generateCode()));
});

test("digest matches only the correct code, email, challenge and purpose", () => {
  const digest = auth.digestCode(challenge, sample);
  assert.equal(digest.length, 32);
  assert.ok(auth.matchesCode({ ...challenge, email: " TEST@Example.com " }, sample, digest));
  for (const change of [{ email: "other@example.com" }, { challengeId: crypto.randomUUID() }, { purpose: "SIGNUP" }]) {
    assert.ok(!auth.matchesCode({ ...challenge, ...change }, sample, digest));
  }
  assert.ok(!auth.matchesCode(challenge, "1".repeat(6), digest));
});

test("malformed input and cleared or truncated digests never match", () => {
  const digest = auth.digestCode(challenge, sample);
  for (const bad of ["", "42", sample + "0", "abcdef"]) {
    assert.ok(!auth.matchesCode(challenge, bad, digest));
    assert.throws(() => auth.digestCode(challenge, bad));
  }
  assert.ok(!auth.matchesCode(challenge, sample, null));
  assert.ok(!auth.matchesCode(challenge, sample, digest.subarray(1)));
});

test("session tokens encode 32 random bytes and hash to a stable SHA-256 digest", () => {
  const token = auth.generateSessionToken();
  assert.ok(/^[A-Za-z0-9_-]{43}$/.test(token));
  assert.equal(Buffer.from(token, "base64url").length, 32);
  const digest = auth.digestSessionToken(token);
  assert.ok(digest.equals(crypto.createHash("sha256").update(token).digest()));
  assert.ok(!digest.equals(auth.digestSessionToken(auth.generateSessionToken())));
});

test("rate identifiers normalize addresses and distinguish scopes", () => {
  const ip = auth.ipIdentifier("2001:db8::1");
  assert.equal(ip.length, 32);
  assert.ok(ip.equals(auth.ipIdentifier("2001:0db8:0:0:0:0:0:1")));
  assert.ok(!ip.equals(auth.ipIdentifier("2001:db8::2")));
  assert.ok(!auth.ipIdentifier("192.0.2.1").equals(auth.emailIdentifier("192.0.2.1")));
  assert.ok(auth.emailIdentifier(" TEST@example.com ").equals(auth.emailIdentifier(challenge.email)));
  assert.throws(() => auth.ipIdentifier("invalid"));
});

test("IPv4 and IPv4-mapped IPv6 share one rate identifier", () => {
  const ip = auth.ipIdentifier("192.0.2.1");
  assert.ok(ip.equals(auth.ipIdentifier("::ffff:192.0.2.1")));
  assert.ok(ip.equals(auth.ipIdentifier("::ffff:c000:201")));
  assert.ok(!ip.equals(auth.ipIdentifier("::ffff:1:c000:201")));
});

test("changing the rate key affects IP identifiers independently of code digests", () => {
  const ip = auth.ipIdentifier("192.0.2.1");
  const digest = auth.digestCode(challenge, sample);
  process.env.AUTH_RATE_LIMIT_HMAC_KEY = testKey();
  assert.ok(!ip.equals(auth.ipIdentifier("192.0.2.1")));
  assert.ok(auth.matchesCode(challenge, sample, digest));
  process.env.AUTH_CODE_HMAC_KEY = testKey();
  assert.ok(!auth.matchesCode(challenge, sample, digest));
});

test("missing, short or reused secrets fail closed", () => {
  try {
    delete process.env.AUTH_CODE_HMAC_KEY;
    assert.throws(() => auth.digestCode(challenge, sample));
    process.env.AUTH_CODE_HMAC_KEY = "short";
    assert.throws(() => auth.digestCode(challenge, sample));
    process.env.AUTH_CODE_HMAC_KEY = process.env.AUTH_RATE_LIMIT_HMAC_KEY;
    assert.throws(() => auth.ipIdentifier("192.0.2.1"));
  } finally {
    process.env.AUTH_CODE_HMAC_KEY = testKey();
  }
});

function checkBoundary(deadline, ms) {
  assert.equal(deadline.getTime(), at(ms).getTime());
  assert.equal(auth.isExpired(deadline, at(ms - 1)), false);
  assert.equal(auth.isExpired(deadline, at(ms)), true);
  assert.equal(auth.isExpired(deadline, at(ms + 1)), true);
}

test("codes expire exactly five minutes after issuance", () => {
  checkBoundary(auth.codeExpiresAt(issued), 300_000);
  assert.ok(auth.isExpired(new Date(NaN), issued));
});

test("session idle expiry advances with activity", () => {
  checkBoundary(auth.sessionExpiresAt(issued, issued), 1_800_000);
  checkBoundary(auth.sessionExpiresAt(issued, at(60_000)), 1_860_000);
});

test("recent activity cannot extend the absolute eight-hour deadline", () => {
  checkBoundary(auth.sessionExpiresAt(issued, at(28_740_000)), 28_800_000);
});
