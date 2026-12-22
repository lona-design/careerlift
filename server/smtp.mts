import "server-only";
import nodemailer from "nodemailer";
import { z } from "zod";
import { authSettings, normalizeEmail } from "./auth.mts";

const mailbox = z.email({ pattern: z.regexes.html5Email }).max(254);
const config = z.object({
  SMTP_HOST: z.literal("smtp.gmail.com"),
  SMTP_PORT: z.literal("465"),
  SMTP_SECURE: z.literal("true"),
  SMTP_USER: mailbox,
  SMTP_APP_PASSWORD: z.string().transform(value => value.replaceAll(" ", ""))
    .pipe(z.string().regex(/^[A-Za-z0-9]{16}$/)),
  SMTP_FROM: mailbox,
});

class ConfigurationError extends Error {}

export function smtpConfigured() {
  return config.safeParse(process.env).success;
}

function gmail() {
  const result = config.safeParse(process.env);
  if (!result.success) throw new ConfigurationError();
  const settings = result.data;
  const transport = nodemailer.createTransport({
    host: settings.SMTP_HOST,
    port: Number(settings.SMTP_PORT),
    secure: true,
    tls: { rejectUnauthorized: true, servername: settings.SMTP_HOST, minVersion: "TLSv1.2" },
    auth: { user: settings.SMTP_USER, pass: settings.SMTP_APP_PASSWORD },
    forceAuth: true,
    logger: false,
    debug: false,
    dnsTimeout: 5_000,
    connectionTimeout: 10_000,
    greetingTimeout: 10_000,
    socketTimeout: 20_000,
    disableFileAccess: true,
    disableUrlAccess: true,
  });
  return { transport, from: settings.SMTP_FROM };
}

// Never propagate transport diagnostics, which can include account or message data.
export async function checkSmtp() {
  try {
    const { transport } = gmail();
    if (!await transport.verify()) return "failed";
    return "verified";
  } catch (error) {
    if (error instanceof ConfigurationError) return "configuration";
    if (error instanceof Error && "code" in error && error.code === "EAUTH") return "authentication";
    return "failed";
  }
}

export async function sendLoginCode(email: string, code: string): Promise<void> {
  const recipient = mailbox.safeParse(normalizeEmail(email));
  if (!recipient.success || typeof code !== "string" || !/^\d{6}$/.test(code)) {
    throw new Error("Invalid login email input.");
  }
  const minutes = authSettings.codeLifetimeMs / 60_000;
  try {
    const { transport, from } = gmail();
    await transport.sendMail({
      from,
      to: recipient.data,
      subject: "Your CareerLift sign-in code",
      text: [
        "Your CareerLift sign-in code is " + code + ".",
        "It expires " + minutes + " minutes after it was requested.",
        "Do not share this code. If you did not request it, ignore this email.",
      ].join("\n\n"),
    });
  } catch {
    throw new Error("Login email could not be sent.");
  }
}

export async function sendWelcomeEmail(email: string): Promise<void> {
  const recipient = mailbox.safeParse(normalizeEmail(email));
  if (!recipient.success) throw new Error("Invalid welcome email recipient.");
  try {
    const { transport, from } = gmail();
    await transport.sendMail({
      from,
      to: recipient.data,
      subject: "Welcome to CareerLift",
      text: [
        "Welcome to CareerLift!",
        "A good first CV can start with a class project, an internship or volunteer work.",
        "Think of one project you’re proud of. What did you do, and what changed as a result?",
      ].join("\n\n"),
    });
  } catch {
    throw new Error("Welcome email could not be sent.");
  }
}
