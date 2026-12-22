"use server";

import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { clearSessionCookie, readSessionCookie } from "../../server/auth-cookie.mts";
import { revokeSession } from "../../server/auth-logout.mts";
import { trustedOrigin } from "../../server/auth-http.mts";
import { submitMessage } from "../../server/dashboard-chat.mts";
import { createConversation, deleteConversation } from "../../server/chat.mts";

export async function logout() {
  const store = await cookies();
  const result = await revokeSession(await headers(), readSessionCookie({ cookies: store }));
  if (typeof result === "number") return "Couldn’t log out. Please try again.";

  clearSessionCookie({ cookies: store });
  redirect("/auth");
}

export async function removeChat(confirmation: unknown) {
  const origin = trustedOrigin();
  if (!origin || (await headers()).get("origin") !== origin) return false;
  try {
    const token = readSessionCookie({ cookies: await cookies() });
    await deleteConversation(token, confirmation);
    return true;
  } catch {
    return false;
  }
}

async function chatToken() {
  const origin = trustedOrigin();
  if (!origin || (await headers()).get("origin") !== origin) return null;
  return readSessionCookie({ cookies: await cookies() });
}

export async function startChat() {
  const token = await chatToken();
  if (!token) return null;
  const chat = await createConversation(token).catch(() => null);
  return chat?.id ?? null;
}

export async function postMessage(input: unknown) {
  const token = await chatToken();
  return token ? submitMessage(token, input) : false;
}
