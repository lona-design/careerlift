import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { readSessionCookie } from "../../server/auth-cookie.mts";
import { validateSession } from "../../server/auth-session.mts";
import { database } from "../../server/db.mts";
import { developmentChat } from "../../server/dashboard-chat.mts";
import Composer from "./composer";
import Logout from "./logout";
import Brand from "../brand";
import { Suspense } from "react";
import { chatAllowance, listConversations, readMessages, syntheticHistory } from "../../server/chat.mts";
import History, { DeleteChat } from "./history";
import styles from "./dashboard.module.css";

const title = "Dashboard | CareerLift";
const description =
  "Review saved conversations and manage your CareerLift chat history.";

export const metadata = {
  title,
  description,
  openGraph: { title, description },
};

export const dynamic = "force-dynamic";

type Query = Promise<{ chat?: string | string[] }>;

export default async function DashboardPage({ searchParams }: { searchParams: Query }) {
  const token = readSessionCookie({ cookies: await cookies() });
  if (!token) redirect("/auth");

  let session;
  try {
    session = await validateSession(database(), token);
  } catch {
    return (
      <main className={styles.chat}>
        <h1>We couldn’t check your session.</h1>
        <a href="/dashboard">Try again</a>
      </main>
    );
  }
  if (!session) redirect("/auth");

  return (
    <>
      <header className={styles.header}>
        <Brand />
        <div className={styles.links}>
          <a href="/">Back to Home</a>
          <Logout />
        </div>
      </header>
      <Suspense fallback={<p role="status">Loading chat history…</p>}>
        <Workspace token={token} selected={(await searchParams).chat} />
      </Suspense>
    </>
  );
}

const date = new Intl.DateTimeFormat("en-IN", {
  dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Kolkata",
});

async function Workspace({ token, selected }: { token: string; selected?: string | string[] }) {
  const chats = await listConversations(token).catch(() => null);
  const items = chats?.map(({ id, createdAt }, index) => ({
    id, label: `Chat ${chats.length - index} · ${date.format(createdAt)} IST`,
  }));
  const active = items?.find(item => item.id === selected);
  const messages = active ? await readMessages(token, active.id).catch(() => null) : null;
  const allowance = await chatAllowance(token).catch(() => null);

  return (
      <div className={styles.workspace}>
        <History items={items} active={active?.id} />
        <main className={styles.chat}>
          {!items || (selected !== undefined && !messages) ? (
            <>
              <h1>{items ? "Chat unavailable" : "Couldn’t load history"}</h1>
              <p role="alert">Please <a href="/dashboard">reload your history</a> and try again.</p>
            </>
          ) : active && messages ? (
            <>
              <h1>{active.label}</h1>
              <DeleteChat id={active.id} />
              {!messages.length && <p>No messages yet.</p>}
              <ol className={styles.messages} aria-label="Messages">
                {messages.map(message => (
                  <li key={message.id}>
                    <strong>{message.role === "user" ? "You" : "CareerLift"}</strong>
                    <p>{message.content}</p>
                  </li>
                ))}
              </ol>
            </>
          ) : (
            <>
              <small>For Indian fresh graduates</small>
              <h1>Welcome to <em>CareerLift.</em></h1>
              <p>Turn your projects and skills into a first CV, polish a draft or write a cover letter for a job you want.</p>
            </>
          )}
          <Composer key={active?.id} id={messages ? active?.id : undefined}
            enabled={developmentChat.enabled()} allowance={allowance}
            lastId={messages?.at(-1)?.id ?? null}
            reviewed={!!active && !!messages && syntheticHistory(active.id, messages)}>
              <button disabled aria-describedby="preview">
                <svg viewBox="0 0 24 24" aria-hidden="true">
                  <path d="M20 12 11 21A6 6 0 0 1 2.5 12.5L13 2a4 4 0 0 1 5.7 5.7L8.5 18a2 2 0 0 1-2.8-2.8L15 6"/>
                </svg>
                Upload CV
              </button>
              <button disabled aria-label="Microphone" aria-describedby="preview">
                <svg viewBox="0 0 24 24" aria-hidden="true">
                  <rect x="9" y="2" width="6" height="13" rx="3" />
                  <path d="M5 11a7 7 0 0 0 14 0M12 18v4M9 22h6"/>
                </svg>
              </button>
          </Composer>
        </main>
      </div>
  );
}
