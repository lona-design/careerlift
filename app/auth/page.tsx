import Brand from "../brand";
import AuthPreview from "./auth-preview";
import styles from "./auth.module.css";

const title = "Sign up or log in | CareerLift";
const description =
  "Preview CareerLift’s sign-up, login and email code screens. Email sign-in is not connected yet.";

export const metadata = {
  title,
  description,
  openGraph: { title, description },
};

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
