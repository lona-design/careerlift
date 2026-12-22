"use server";

import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { clearSessionCookie, readSessionCookie } from "../../server/auth-cookie.mts";
import { revokeSession } from "../../server/auth-logout.mts";

export async function logout() {
  const store = await cookies();
  const origin = (await headers()).get("origin");
  const status = await revokeSession(origin, readSessionCookie({ cookies: store }));
  if (status !== 204) return "Couldn’t log out. Please try again.";

  clearSessionCookie({ cookies: store });
  redirect("/auth");
}
