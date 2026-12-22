import "server-only";
import { timingSafeEqual } from "node:crypto";
import { isIP } from "node:net";
import { z } from "zod";
import { normalizeEmail } from "./auth.mts";
import { NextResponse } from "next/server.js";

export function trustedOrigin() {
  const development = process.env.NODE_ENV === "development";
  const configured = process.env.APP_ORIGIN ?? (development ? "http://127.0.0.1:3000" : "");
  if (!URL.canParse(configured)) return null;
  const url = new URL(configured);
  if (url.origin !== configured) return null;
  if (url.protocol === "https:") return configured;
  const local = ["127.0.0.1", "localhost", "[::1]"].includes(url.hostname);
  return development && local && url.protocol === "http:" ? configured : null;
}

export function empty(status: number) {
  return new NextResponse(null, { status, headers: { "Cache-Control": "no-store" } });
}

const maxBytes = 4096;

const email = z.email({ pattern: z.regexes.html5Email }).max(254).refine(address => {
  const [local, domain] = address.split("@");
  return local.length <= 64 && !local.startsWith(".") && !local.endsWith(".") &&
    !local.includes("..") && domain?.includes(".");
});

export const authEmail = z.string().transform(normalizeEmail).pipe(email);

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

export async function authInput<T>(request: Request, schema: z.ZodType<T>) {
  const origin = trustedOrigin();
  if (!origin) return 503;
  if (request.headers.get("origin") !== origin) return 403;
  const ip = clientIP(request.headers);
  if (!ip) return 503;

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
    const result = schema.safeParse(JSON.parse(text));
    return result.success ? { data: result.data, ip } : 400;
  } catch {
    return 400;
  } finally {
    reader.releaseLock();
  }
}
