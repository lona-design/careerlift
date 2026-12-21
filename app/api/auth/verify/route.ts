import "server-only";
import { timingSafeEqual } from "node:crypto";
import { isIP } from "node:net";
import { z } from "zod";
import { normalizeEmail } from "../../../../server/auth.mts";
import { setSessionCookie } from "../../../../server/auth-cookie.mts";
import { empty, trustedOrigin } from "../../../../server/auth-http.mts";
import { verifyEmailCode } from "../../../../server/auth-verification.mts";
import { database } from "../../../../server/db.mts";

const maxBytes = 4096;

const email = z.email({ pattern: z.regexes.html5Email }).max(254).refine(address => {
  const [local, domain] = address.split("@");
  return local.length <= 64 && !local.startsWith(".") && !local.endsWith(".") &&
    !local.includes("..") && domain?.includes(".");
});

const verification = z.strictObject({
  email: z.string().transform(normalizeEmail).pipe(email),
  challengeId: z.uuidv4().toLowerCase(),
  purpose: z.enum(["SIGNUP", "LOGIN"]),
  code: z.string().regex(/^\d{6}$/),
});

// Only a proxy that overwrites both headers may assert the socket peer IP.
function clientIP(headers: Headers) {
  const key = process.env.AUTH_PROXY_KEY;
  const supplied = headers.get("x-careerlift-proxy-key");
  const ip = headers.get("x-careerlift-client-ip");
  if (!key || !supplied || !ip || !isIP(ip) || ip.includes("%")) return null;
  if (!/^[0-9a-f]{64}$/i.test(key) || !/^[0-9a-f]{64}$/i.test(supplied)) return null;
  if (key === process.env.AUTH_CODE_HMAC_KEY || key === process.env.AUTH_RATE_LIMIT_HMAC_KEY) {
    return null;
  }
  return timingSafeEqual(Buffer.from(key), Buffer.from(supplied)) ? ip : null;
}

async function parse(request: Request) {
  const type = request.headers.get("content-type") ?? "";
  if (!/^application\/json(?:\s*;\s*charset=utf-8)?$/i.test(type)) return 415;
  if (Number(request.headers.get("content-length")) > maxBytes) return 413;
  if (!request.body) return 400;

  const reader = request.body.getReader();
  const bytes = new Uint8Array(maxBytes);
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (size + value.length > maxBytes) {
        void reader.cancel().catch(() => {});
        return 413;
      }
      bytes.set(value, size);
      size += value.length;
    }
    const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes.subarray(0, size));
    const result = verification.safeParse(JSON.parse(text));
    return result.success ? result.data : 400;
  } catch {
    return 400;
  } finally {
    reader.releaseLock();
  }
}

export async function POST(request: Request) {
  try {
    const origin = trustedOrigin();
    if (!origin) return empty(503);
    if (request.headers.get("origin") !== origin) return empty(403);
    const ip = clientIP(request.headers);
    if (!ip) return empty(503);
    const input = await parse(request);
    if (typeof input === "number") return empty(input);

    // Origin checks enforce HTTPS for secure cookies. The service validates
    // both HMAC keys during admission, before any challenge can be consumed.
    const result = await verifyEmailCode(database(), { ...input, ip });
    if (result.status === "invalid") return empty(401);
    if (result.status === "throttled") {
      const response = empty(429);
      response.headers.set("Retry-After", String(result.retryAfterSeconds));
      return response;
    }
    const response = empty(204);
    setSessionCookie(response, result);
    return response;
  } catch {
    return empty(503);
  }
}
