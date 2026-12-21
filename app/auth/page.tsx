import Brand from "../brand";
import AuthPreview from "./auth-preview";
import styles from "./auth.module.css";

export const metadata = { title: "Sign up or log in | CareerLift" };

export default function AuthPage() {
  return (
    <>
      <header className={styles.header}>
        <Brand />
        <a href="/">Back to Home</a>
      </header>
      <main className={styles.auth}>
        <small>Account preview</small>
        <AuthPreview />
      </main>
    </>
  );
}
