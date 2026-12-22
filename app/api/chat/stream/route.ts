import type { NextRequest } from "next/server";
import { readSessionCookie } from "../../../../server/auth-cookie.mts";
import { boundedJson, trustedOrigin } from "../../../../server/auth-http.mts";
import { validateSession } from "../../../../server/auth-session.mts";
import { developmentChat, streamMessage } from "../../../../server/chat.mts";
import { submission } from "../../../../server/dashboard-chat.mts";
import { database } from "../../../../server/db.mts";

const headers = {
  "Cache-Control": "private, no-store, no-transform",
  "Content-Type": "application/x-ndjson; charset=utf-8",
  "X-Content-Type-Options": "nosniff",
};

export async function POST(request: NextRequest) {
  const reject = (status: number) => new Response(null, { status, headers });
  const origin = trustedOrigin();
  if (!developmentChat.enabled() || !origin || request.headers.get("origin") !== origin) return reject(403);
  const token = readSessionCookie(request);
  if (!token) return reject(401);
  const parsed = await boundedJson(request, submission, 64 * 1024);
  if (typeof parsed === "number") return reject(parsed);
  try {
    if (!await validateSession(database(), token)) return reject(401);
  } catch {
    return reject(503);
  }

  const { requestId, ...draft } = parsed.data;
  const channel = new TransformStream<Uint8Array, Uint8Array>();
  const writer = channel.writable.getWriter();
  const disconnected = new AbortController();
  const signal = AbortSignal.any([request.signal, disconnected.signal]);
  void writer.closed.catch(() => disconnected.abort());
  const encoder = new TextEncoder();
  const write = (event: unknown) => writer.write(encoder.encode(JSON.stringify(event) + "\n"));

  async function respond() {
    const result = await streamMessage(token, draft, requestId, { signal, emit: write });
    if (!signal.aborted) await write(result);
    await writer.close();
  }
  void respond().catch(() => writer.abort().catch(() => {}));
  return new Response(channel.readable, { headers });
}
