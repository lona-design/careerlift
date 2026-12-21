"use client";

import { useState } from "react";
import styles from "./auth.module.css";

const fields = {
  name: { label: "Full name", autocomplete: "name" },
  email: { label: "Email address", autocomplete: "email" },
  code: { label: "Six-digit email code", autocomplete: "one-time-code" },
};

type Field = keyof typeof fields;

function validate(field: Field, text: string) {
  if (field === "name" && !text.trim()) return "Enter your name.";
  if (field === "email" && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(text.trim()))
    return "Enter an email address like name@example.com.";
  if (field === "code" && !/^\d{6}$/.test(text)) return "Enter exactly six digits.";
  return "";
}

function PreviewField({ field, first, value, update }: {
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
          if (!code) update(value.trim().toLowerCase());
        }}
        aria-invalid={!!error}
        aria-describedby={field + "-error"}
      />
      <div id={field + "-error"} aria-live="polite">{error}</div>
    </div>
  );
}

export default function AuthPreview() {
  const [signup, setSignup] = useState(true);
  const [preview, setPreview] = useState(false);
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const action = signup ? "Sign up" : "Log in";

  return (
    <>
      <h1>{preview ? <>Enter your <em>code.</em></> : signup
        ? <>Create an <em>account.</em></> : <>Welcome <em>back.</em></>}</h1>
      <p id="notice">Email sign-in isn’t connected yet. {preview
        ? "No code was sent. This preview only checks the format."
        : "You can try the fields, but no email will be sent."}</p>
      <section key={preview ? "code" : action} aria-label={preview ? "Code preview" : action}>
        {preview ? (
          <PreviewField field="code" first value={code} update={setCode} />
        ) : (
          <>
            {signup && <PreviewField field="name" first value={name} update={setName} />}
            <PreviewField field="email" first={!signup} value={email} update={setEmail} />
          </>
        )}
        <button type="button" disabled aria-describedby="notice">
          {preview ? "Verify code" : "Request email code"}
        </button>
      </section>
      {preview ? (
        <button onClick={() => { setCode(""); setPreview(false); }}>
          Back to {action.toLowerCase()}
        </button>
      ) : (
        <>
          <div>
            {signup ? "Already have an account?" : "New to CareerLift?"}
            <button onClick={() => setSignup(!signup)}>{signup ? "Log in" : "Sign up"}</button>
          </div>
          <button className={styles.preview} onClick={() => setPreview(true)}>
            Preview code entry
          </button>
        </>
      )}
    </>
  );
}
