"use client";

import { useEffect, useRef, useState } from "react";
import { authEmail, normalizeEmail } from "../../shared/email.mts";
import styles from "./auth.module.css";

const fields = {
  name: { label: "Full name", autocomplete: "name" },
  email: { label: "Email address", autocomplete: "email" },
  code: { label: "Six-digit email code", autocomplete: "one-time-code" },
};

type Field = keyof typeof fields;

function validate(field: Field, text: string) {
  if (field === "name" && (!text.trim() || /\p{Cc}/u.test(text.trim()))) return "Enter your name.";
  if (field === "email" && !authEmail.safeParse(text).success)
    return "Enter an email address like name@example.com.";
  if (field === "code" && !/^\d{6}$/.test(text)) return "Enter exactly six digits.";
  return "";
}

function AuthField({ field, first, value, update }: {
  field: Field;
  first: boolean;
  value: string;
  update: (value: string) => void;
}) {
  const [touched, setTouched] = useState(false);
  const error = touched || value ? validate(field, value) : "";
  const code = field === "code";

  return (
    <div className={styles.field}>
      <label htmlFor={field}>{fields[field].label}</label>
      <input
        id={field}
        type={field === "email" ? "email" : "text"}
        autoComplete={fields[field].autocomplete}
        autoFocus={first}
        required
        inputMode={code ? "numeric" : undefined}
        maxLength={code ? 6 : undefined}
        pattern={code ? "[0-9]{6}" : undefined}
        value={value}
        onChange={event => update(event.target.value)}
        onBlur={() => {
          setTouched(true);
          if (field === "email") update(normalizeEmail(value));
          if (field === "name") update(value.trim().toLowerCase());
        }}
        aria-invalid={!!error}
        aria-describedby={field + "-error"}
      />
      <div id={field + "-error"} aria-live="polite">{error}</div>
    </div>
  );
}

type Challenge = { challengeId: string; expiresAt: number; resendAt: number };
type Operation = "request-code" | "verify";

function countdown(seconds: number) {
  return Math.floor(seconds / 60) + ":" + String(seconds % 60).padStart(2, "0");
}

export default function AuthForm() {
  const [signup, setSignup] = useState(true);
  const [challenge, setChallenge] = useState<Challenge | null>(null);
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [error, setError] = useState("");
  const [pending, setPending] = useState<Operation | null>(null);
  const [retry, setRetry] = useState({ "request-code": 0, verify: 0 });
  const [throttled, setThrottled] = useState<Operation | null>(null);
  const [now, setNow] = useState(0);
  const form = useRef<HTMLFormElement>(null);
  const active = useRef<AbortController | null>(null);
  const action = signup ? "Sign up" : "Log in";

  useEffect(() => () => active.current?.abort(), []);
  useEffect(() => {
    if (!pending && (error || throttled)) {
      form.current?.querySelector("input")?.focus();
    }
  }, [pending, error, throttled]);

  const ticking = !!challenge || Math.max(retry.verify, retry["request-code"]) > now;
  useEffect(() => {
    if (!ticking) return;
    const timer = window.setInterval(() => setNow(Date.now()), 500);
    return () => clearInterval(timer);
  }, [ticking]);

  const remaining = (until: number) => Math.max(0, Math.ceil((until - now) / 1000));
  const expires = remaining(challenge?.expiresAt ?? 0);
  const resend = remaining(Math.max(challenge?.resendAt ?? 0, retry["request-code"]));
  const wait = challenge ? remaining(retry.verify) : resend;
  const retrying = throttled && remaining(retry[throttled]) > 0;
  const invalid = challenge ? validate("code", code)
    : validate("email", email) || (signup && validate("name", name));
  const blocked = !!pending || !!invalid || !!wait || (!!challenge && !expires);

  function changeView() {
    active.current?.abort();
    active.current = null;
    setPending(null);
    setError("");
    setThrottled(null);
    setCode("");
    if (challenge) setChallenge(null);
    else setSignup(!signup);
  }

  async function submit(operation: Operation) {
    const verifying = operation === "verify";
    if (active.current || (challenge && !verifying ? resend : blocked)) return;
    const controller = new AbortController();
    active.current = controller;
    setPending(operation);
    setError("");
    setThrottled(null);
    const identity = { email: normalizeEmail(email), purpose: signup ? "SIGNUP" : "LOGIN" };
    const body = verifying
      ? { ...identity, code, challengeId: challenge?.challengeId }
      : { ...identity, name: signup ? name.trim().toLowerCase() : undefined };

    let navigating = false;
    try {
      const response = await fetch("/api/auth/" + operation, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
        signal: controller.signal,
      });
      if (controller.signal.aborted) return;
      const time = Date.now();
      setNow(time);
      if (response.status === 429) {
        const seconds = Number(response.headers.get("Retry-After"));
        const delay = Number.isFinite(seconds) && seconds > 0 ? seconds : 1;
        setRetry(previous => ({ ...previous, [operation]: time + delay * 1000 }));
        setThrottled(operation);
      } else if (response.status === 401) {
        setError("This code is invalid or expired. Check the digits or request another code.");
      } else if (response.status === 400 || response.status === 413) {
        setError("Check your details and try again.");
      } else if (verifying && response.status === 204) {
        window.location.replace("/dashboard");
        navigating = true;
        return;
      } else if (!verifying && response.status === 200) {
        const data = await response.json();
        if (controller.signal.aborted) return;
        const expiresAt = Date.parse(data.expiresAt);
        const resendAt = Date.parse(data.resendAt);
        if (!data.challengeId || !Number.isFinite(expiresAt) || !Number.isFinite(resendAt)) {
          setError("Unable to read the code details. Please try again.");
          return;
        }
        setCode("");
        setChallenge({ challengeId: data.challengeId, expiresAt, resendAt });
      } else {
        setError("Sign-in is unavailable right now. Please try again later.");
      }
    } catch {
      if (!controller.signal.aborted) setError("Couldn’t connect. Check your network and try again.");
    } finally {
      if (!navigating && active.current === controller) {
        active.current = null;
        setPending(null);
      }
    }
  }

  return (
    <>
      <h1>{challenge ? <>Enter your <em>code.</em></> : signup
        ? <>Create an <em>account.</em></> : <>Welcome <em>back.</em></>}</h1>
      <p>{challenge ? <>Check <strong>{email}</strong> for your six-digit code.</>
        : "We’ll email you a six-digit code to confirm your address."}</p>
      <form ref={form} key={challenge?.challengeId ?? action} aria-label={challenge ? "Enter code" : action}
        noValidate onSubmit={event => {
          event.preventDefault();
          void submit(challenge ? "verify" : "request-code");
        }}>
        <fieldset disabled={!!pending}>
          {challenge ? (
            <AuthField field="code" first value={code} update={setCode} />
          ) : (
            <>
              {signup && <AuthField field="name" first value={name} update={setName} />}
              <AuthField field="email" first={!signup} value={email} update={setEmail} />
            </>
          )}
        </fieldset>
        {challenge && expires > 0 && <p>Code expires in {countdown(expires)}</p>}
        <button type="submit" disabled={blocked}>
          {pending ? "Please wait" : challenge ? "Verify code" : "Request email code"}
        </button>
        {!!wait && (!challenge || !!expires) && <p>Try again in {countdown(wait)}</p>}
      </form>
      <div role="status" className={styles.status}>
        {pending ? "Please wait" : retrying ? "Too many attempts. Wait for the timer." : error}
      </div>
      {challenge && !expires && <p role="status">Code expired. Request a new one.</p>}
      {challenge ? (
        <>
          <button disabled={!!pending || !!resend} onClick={() => submit("request-code")}>
            {resend ? "Resend in " + countdown(resend) : "Resend code"}
          </button>
          <button onClick={changeView}>Back to {action.toLowerCase()}</button>
        </>
      ) : (
        <div>
          {signup ? "Already have an account?" : "New to CareerLift?"}
          <button onClick={changeView}>{signup ? "Log in" : "Sign up"}</button>
        </div>
      )}
    </>
  );
}
