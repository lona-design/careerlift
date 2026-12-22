"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { postMessage, startChat } from "./actions";
import styles from "./dashboard.module.css";

export function NewChat() {
  const [pending, setPending] = useState(false);
  const [failed, setFailed] = useState(false);

  async function create() {
    setPending(true);
    setFailed(false);
    const id = await startChat().catch(() => null);
    if (id) return window.location.assign("/dashboard?chat=" + id);
    setFailed(true);
    setPending(false);
  }

  return (
    <>
      <button className={styles.create} disabled={pending} onClick={create} aria-live="polite">
        {pending ? "Please wait" : "New chat"}
      </button>
      {failed && <p role="alert">Couldn’t create a chat. Check your session and try again.</p>}
    </>
  );
}

type Props = { id?: string; enabled: boolean; children: ReactNode };

export default function Composer({ id, enabled, children }: Props) {
  const router = useRouter();
  const [text, setText] = useState("");
  const [pending, setPending] = useState(false);
  const [failed, setFailed] = useState(false);
  const request = useRef<{ id: string; text: string } | null>(null);
  const field = useRef<HTMLTextAreaElement>(null);
  const busy = useRef(false);
  const disabled = !enabled || !id || pending;

  useEffect(() => {
    if (failed && document.activeElement === document.body) field.current?.focus();
  }, [failed]);

  async function submit() {
    if (disabled || busy.current || !text.trim()) return;
    if (request.current?.text !== text) request.current = { id: crypto.randomUUID(), text };
    busy.current = true;
    setPending(true);
    setFailed(false);
    const ok = await postMessage({
      conversationId: id, requestId: request.current.id, content: text,
    }).catch(() => false);
    if (ok) {
      request.current = null;
      setText("");
      router.refresh();
    } else {
      setFailed(true);
    }
    busy.current = false;
    setPending(false);
  }

  return (
    <>
      <div className={styles.composer}>
        <label htmlFor="message">Message</label>
        <textarea
          ref={field} id="message" rows={3} disabled={disabled} value={text}
          aria-describedby="preview" placeholder="What would you like help with?"
          onChange={event => {
            setText(event.target.value);
            setFailed(false);
          }}
        />
        <div className={styles.actions}>
          {children}
          <button disabled={disabled || !text.trim()} aria-describedby="preview" onClick={submit}>
            {pending ? "Please wait" : failed ? "Retry" : "Send"}
            <svg viewBox="0 0 24 24" aria-hidden="true">
              <path d="M12 21V3m-7 7 7-7 7 7"/>
            </svg>
          </button>
        </div>
        <div role="status">{pending && "Sending message…"}</div>
        {failed && <p role="alert">Couldn’t confirm delivery. Check your session, edit or retry.</p>}
      </div>
      <p id="preview" className={styles.notice}>
        {!enabled ? "Sending is disabled pending privacy and daily limit review. " :
          !id ? "Open or create a chat to send a message. " : "Development only. Use synthetic text. "}
        CV uploads and voice input aren’t available yet.
      </p>
    </>
  );
}
