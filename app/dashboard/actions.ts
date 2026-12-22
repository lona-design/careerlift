"use server";

import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { clearSessionCookie, readSessionCookie } from "../../server/auth-cookie.mts";
import { revokeSession } from "../../server/auth-logout.mts";
import { trustedOrigin } from "../../server/auth-http.mts";
import { deleteConversation } from "../../server/chat.mts";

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
