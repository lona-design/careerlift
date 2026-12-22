import Brand from "../brand";
import AuthForm from "./auth-preview";
import styles from "./auth.module.css";

const title = "Sign up or log in | CareerLift";
const description =
  "Sign up or log in to CareerLift with a six-digit email code.";

export const metadata = {
  title,
  description,
  openGraph: { title, description },
};

// Next.js copies the redirect target’s cache headers onto the logout action response.
export const dynamic = "force-dynamic";

export default function AuthPage() {
  return (
    <>
      <header className={styles.header}>
        <Brand />
        <a href="/">Back to Home</a>
      </header>
      <main className={styles.auth}>
        <small>CareerLift account</small>
        <AuthForm />
      </main>
    </>
  );
}
