import { registerHooks } from "node:module";

// Resolve the Next.js server-only marker in this standalone Node process.
const hooks = registerHooks({
  resolve(specifier, context, next) {
    if (specifier === "server-only") return { url: "data:text/javascript,", shortCircuit: true };
    return next(specifier, context);
  },
});

const { checkSmtp } = await import("../server/smtp.mts");
hooks.deregister();

const status = await checkSmtp();
if (status === "verified") {
  console.log("SMTP connection and authentication verified. No email sent.");
} else {
  const failures = {
    configuration: "Invalid SMTP configuration.",
    authentication: "SMTP authentication rejected.",
    failed: "SMTP connection or verification failed.",
  };
  console.error(failures[status]);
  process.exitCode = 1;
}
