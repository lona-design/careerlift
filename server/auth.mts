import "server-only";
import crypto from "node:crypto";
import { isIP } from "node:net";
import { normalizeEmail } from "../shared/email.mts";

export { normalizeEmail };

const minute = 60_000;

// D12 code limits span signup and login. D14 logout shares only the window duration.
export const authSettings = {
  codeLifetimeMs: 5 * minute,
  resendDelayMs: minute,
  maxIncorrectAttempts: 5,
  rollingWindowMs: 15 * minute,
  requestCode: { email: 3, ip: 15 },
  verifyCode: { email: 10, ip: 50 },
  logout: { ip: 30 },
  sessionIdleMs: 30 * minute,
  sessionAbsoluteMs: 8 * 60 * minute,
} as const;

type Challenge = {
  email: string;
  challengeId: string;
  purpose: "SIGNUP" | "LOGIN";
};

// Read lazily so unrelated pages and builds don't need local authentication keys.
function hmacKey(kind: "code" | "rate") {
  const code = process.env.AUTH_CODE_HMAC_KEY;
  const rate = process.env.AUTH_RATE_LIMIT_HMAC_KEY;
  if (!code || !rate || code === rate || [code, rate].some(key =>
    key.trim() !== key || Buffer.byteLength(key) < 32
  )) {
    throw new Error("Configure two distinct server authentication keys of at least 32 bytes each.");
  }
  return kind === "code" ? code : rate;
}

export function generateCode(): string {
  return crypto.randomInt(1_000_000).toString().padStart(6, "0");
}

export function digestCode({ challengeId, purpose, email }: Challenge, code: string) {
  if (!/^\d{6}$/.test(code)) throw new Error("Expected a six-digit code.");
  // A JSON tuple preserves field boundaries even when an email contains punctuation.
  const message = JSON.stringify([challengeId, purpose, normalizeEmail(email), code]);
  return crypto.createHmac("sha256", hmacKey("code")).update(message).digest();
}

// Only compares the digest. The verification transaction must also check expiry,
// count attempts and consume the challenge under a row lock.
export function matchesCode(challenge: Challenge, code: string, stored: Uint8Array | null) {
  if (stored?.byteLength !== 32 || !/^\d{6}$/.test(code)) return false;
  return crypto.timingSafeEqual(digestCode(challenge, code), stored);
}

export function generateSessionToken(): string {
  return crypto.randomBytes(32).toString("base64url");
}

export function digestSessionToken(token: string) {
  return crypto.createHash("sha256").update(token).digest();
}

function rateIdentifier(scope: "IP" | "EMAIL", value: string) {
  return crypto.createHmac("sha256", hmacKey("rate"))
    .update(JSON.stringify([scope, value])).digest();
}

export function ipIdentifier(address: string) {
  const version = isIP(address);
  if (!version || address.includes("%")) throw new Error("Invalid IP address.");
  if (version === 4) return rateIdentifier("IP", address);
  // Collapse IPv6 spellings and the IPv4-mapped form used by dual-stack sockets.
  const canonical = new URL("http://[" + address + "]").hostname.slice(1, -1);
  if (canonical.startsWith("::ffff:") && canonical.split(":").length === 5) {
    const [high, low] = canonical.split(":").slice(-2).map(word => parseInt(word, 16));
    return rateIdentifier("IP", [high >> 8, high & 255, low >> 8, low & 255].join("."));
  }
  return rateIdentifier("IP", canonical);
}

export function emailIdentifier(email: string) {
  return rateIdentifier("EMAIL", normalizeEmail(email));
}

export function codeExpiresAt(issuedAt: Date) {
  return new Date(issuedAt.getTime() + authSettings.codeLifetimeMs);
}

export function sessionExpiresAt(issuedAt: Date, lastActiveAt: Date) {
  return new Date(Math.min(
    issuedAt.getTime() + authSettings.sessionAbsoluteMs,
    lastActiveAt.getTime() + authSettings.sessionIdleMs,
  ));
}

// Check before updating lastActiveAt. Invalid dates fail closed.
export function isExpired(expiresAt: Date, now: Date) {
  return !(now.getTime() < expiresAt.getTime());
}
