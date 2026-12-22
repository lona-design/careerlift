"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import type { chatAllowance } from "../../server/chat.mts";
import { hasContactDetails } from "../../shared/synthetic.mts";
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

type Props = {
  id?: string;
  enabled: boolean;
  reviewed: boolean;
  lastId: string | null;
  allowance: Awaited<ReturnType<typeof chatAllowance>> | null;
  children: ReactNode;
};

export default function Composer({ id, enabled, reviewed, lastId, allowance, children }: Props) {
  const router = useRouter();
  const [reviewedThrough, setReviewedThrough] = useState<string | null>();
  const acknowledged = reviewedThrough === lastId;
  const [text, setText] = useState("");
  const [pending, setPending] = useState(false);
  const [failed, setFailed] = useState(false);
  const request = useRef<{ id: string; text: string } | null>(null);
  const field = useRef<HTMLTextAreaElement>(null);
  const busy = useRef(false);
  const disabled = !enabled || !id || !reviewed || pending;
  const contact = hasContactDetails(text);
  // An unchanged retry can recover a committed pair even after the final slot was used.
  const canSend = !disabled && acknowledged && !contact && text.trim() && allowance &&
    (allowance.available > 0 || failed);

  useEffect(() => {
    const refresh = () => router.refresh();
    window.addEventListener("focus", refresh);
    const timer = allowance && window.setTimeout(refresh, allowance.refreshIn + 100);
    return () => {
      window.removeEventListener("focus", refresh);
      if (timer) window.clearTimeout(timer);
    };
  }, [router, allowance]);

  useEffect(() => {
    if (failed && document.activeElement === document.body) field.current?.focus();
  }, [failed]);

  async function submit() {
    if (!canSend || busy.current) return;
    if (request.current?.text !== text) request.current = { id: crypto.randomUUID(), text };
    busy.current = true;
    setPending(true);
    setFailed(false);
    const ok = await postMessage({
      conversationId: id, requestId: request.current.id, content: text, acknowledged, reviewedThrough,
    }).catch(() => false);
    if (ok) {
      setReviewedThrough(undefined);
      request.current = null;
      setText("");
    } else {
      setFailed(true);
    }
    router.refresh();
    busy.current = false;
    setPending(false);
  }

  return (
    <>
      <div className={styles.composer}>
        <div className={styles.safety}>
          <strong>Development chat · Synthetic data only</strong>
          <p id="preview">
            OpenRouter and Liquid may retain your message and up to nine prior messages
            and use them for training. No real CVs, personal identifiers or confidential details.
            Uploads and voice are disabled.
          </p>
          <div role="status" id="allowance">
            {allowance ? <>
              <strong>{pending ? "Checking allowance…" : `${allowance.available} available now`}</strong>
              {" · "}{allowance.used} of 3 used
              {" · "}{allowance.reserved} temporarily reserved.{" "}
              {allowance.used === 3 ? "Daily limit reached. " :
                allowance.available === 0 && "Wait for an active request to finish. "}
              Resets at 00:00 on {allowance.resetDate} (Asia/Kolkata).
            </> : "Allowance unavailable. Reload to check before sending."}
          </div>
          {!enabled ? "Sending is disabled." : !id ? "Open or create a chat." :
            !reviewed ? "This history can’t be sent. Start a new chat." :
            <label>
              <input type="checkbox" checked={acknowledged} disabled={pending}
                aria-describedby="preview" onChange={e => setReviewedThrough(e.target.checked ? lastId : undefined)} />
              I understand the risks and confirm my message and this chat history are synthetic.
            </label>}
        </div>
        <label htmlFor="message">Message</label>
        <textarea
          ref={field} id="message" rows={3} disabled={disabled} value={text}
          aria-describedby="preview allowance" placeholder="Use a fictional example"
          onChange={event => {
            setText(event.target.value);
            setFailed(false);
          }}
        />
        {contact && <p role="alert">Remove contact details and links before sending.</p>}
        <div className={styles.actions}>
          {children}
          <button disabled={!canSend} aria-describedby="preview allowance" onClick={submit}>
            {pending ? "Please wait" : failed ? "Retry" : "Send"}
            <svg viewBox="0 0 24 24" aria-hidden="true">
              <path d="M12 21V3m-7 7 7-7 7 7"/>
            </svg>
          </button>
        </div>
        <div role="status">{pending && "Sending message…"}</div>
        {failed && <p role="alert">Couldn’t confirm delivery. Check your session, edit or retry.</p>}
      </div>
    </>
  );
}
