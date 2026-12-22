"use client";

import { useRef, useState } from "react";
import { removeChat } from "./actions";
import { NewChat } from "./composer";
import styles from "./dashboard.module.css";

type Props = { items?: { id: string; label: string }[]; active?: string };

export default function History({ items, active }: Props) {
  const [open, setOpen] = useState(false);

  return (
    <aside className={styles.sidebar} aria-label="Chat history">
      <button
        className={styles.toggle}
        aria-expanded={open}
        aria-controls="history"
        onClick={() => setOpen(!open)}
      >
        Chat history
        <span aria-hidden="true">{open ? "−" : "+"}</span>
      </button>
      <div id="history" className={styles.history}>
        <h2>Chat history</h2>
        <NewChat />
        {!items ? <p>History unavailable.</p> : !items.length && <p>No saved chats yet.</p>}
        {items?.map(({ id, label }) => (
          <a key={id} href={`/dashboard?chat=${id}`} aria-current={active === id ? "page" : undefined}>
            {label}
          </a>
        ))}
      </div>
    </aside>
  );
}

export function DeleteChat({ id }: { id: string }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [pending, setPending] = useState(false);
  const [failed, setFailed] = useState(false);

  async function confirmDeletion() {
    window.dispatchEvent(new Event("careerlift:leave"));
    setPending(true);
    setFailed(false);
    const ok = await removeChat({
      scope: "conversation", conversationId: id, confirmed: true,
    }).catch(() => false);
    if (ok) {
      window.location.replace("/dashboard");
      return;
    }
    setPending(false);
    setFailed(true);
  }

  return (
    <div className={styles.deletion}>
      <button onClick={() => dialog.current?.showModal()}>Delete chat</button>
      <dialog ref={dialog} aria-labelledby="question" onClose={() => setFailed(false)}
        onCancel={event => { if (pending) event.preventDefault(); }}>
        <h2 id="question">Delete this chat?</h2>
        <p>You’ll lose access to this conversation and its messages.</p>
        <button disabled={pending} onClick={() => dialog.current?.close()}>Cancel</button>
        <button disabled={pending} onClick={confirmDeletion}>
          {pending ? "Please wait" : "Confirm deletion"}
        </button>
        {failed && <p role="alert">Couldn’t confirm deletion. Reload history to check.</p>}
      </dialog>
    </div>
  );
}
