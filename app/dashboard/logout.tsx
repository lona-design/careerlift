"use client";

import { useActionState } from "react";
import { logout } from "./actions";

export default function Logout() {
  const [error, submit, pending] = useActionState(logout, null);

  return (
    <form action={submit}>
      <button type="submit" disabled={pending} aria-live="polite">
        {pending ? "Please wait" : "Log out"}
      </button>
      {!pending && error && <p role="alert">{error}</p>}
    </form>
  );
}
