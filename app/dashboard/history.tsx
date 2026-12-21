"use client";

import { useState } from "react";
import styles from "./dashboard.module.css";

export default function History() {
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
        <p>No saved chats yet.</p>
      </div>
    </aside>
  );
}
