import "server-only";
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
