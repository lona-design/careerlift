import test from "node:test";
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import nodemailer from "nodemailer";

const hooks = registerHooks({
  resolve(specifier, context, next) {
    if (specifier === "server-only") return { url: "data:text/javascript,", shortCircuit: true };
    return next(specifier, context);
  },
});
const { checkSmtp, sendLoginCode } = await import("../server/smtp.mts");
hooks.deregister();

const recipient = "graduate@example.invalid";
const sample = String(42).padStart(6, "0");

function fixture(t) {
  const original = process.env;
  process.env = {
    SMTP_HOST: "smtp.gmail.com",
    SMTP_PORT: "465",
    SMTP_SECURE: "true",
    SMTP_USER: "account@example.invalid",
    SMTP_FROM: "sender@example.invalid",
    SMTP_APP_PASSWORD: "test only fake pass",
  };
  t.after(() => { process.env = original; });
  const transport = {
    verify: t.mock.fn(async () => true),
    sendMail: t.mock.fn(async () => ({})),
  };
  const create = t.mock.method(nodemailer, "createTransport", () => transport);
  return { create, transport };
}

test("check authenticates using verified TLS and finite timeouts without sending", async t => {
  const { create, transport } = fixture(t);
  assert.equal(await checkSmtp(), "verified");
  assert.equal(transport.verify.mock.callCount(), 1);
  assert.equal(transport.sendMail.mock.callCount(), 0);
  const [options] = create.mock.calls[0].arguments;
  assert.equal(options.host, "smtp.gmail.com");
  assert.equal(options.port, 465);
  assert.equal(options.secure, true);
  assert.equal(options.tls.rejectUnauthorized, true);
  assert.equal(options.tls.servername, options.host);
  assert.equal(options.forceAuth, true);
  assert.equal(options.debug, false);
  assert.equal(options.logger, false);
  assert.ok(options.auth.pass.length === 16);
  for (const name of ["connectionTimeout", "socketTimeout", "dnsTimeout", "greetingTimeout"]) {
    assert.ok(options[name] > 0 && options[name] <= 20_000);
  }
});

test("invalid configuration is rejected before transport creation", async t => {
  const { create } = fixture(t);
  for (const [name, value] of Object.entries({
    SMTP_HOST: "smtp.example.invalid",
    SMTP_PORT: "587",
    SMTP_SECURE: "false",
    SMTP_USER: "invalid",
    SMTP_FROM: "invalid",
    SMTP_APP_PASSWORD: "",
  })) {
    const saved = process.env[name];
    process.env[name] = value;
    assert.equal(await checkSmtp(), "configuration");
    await assert.rejects(sendLoginCode(recipient, sample), /Login email could not be sent/);
    process.env[name] = saved;
  }
  assert.equal(create.mock.callCount(), 0);
});

test("login email contains the full code only in the body and explains expiry", async t => {
  const { transport } = fixture(t);
  await sendLoginCode(" " + recipient.toUpperCase(), sample);
  assert.equal(transport.sendMail.mock.callCount(), 1);
  const [mail] = transport.sendMail.mock.calls[0].arguments;
  assert.equal(mail.from, process.env.SMTP_FROM);
  assert.equal(mail.to, recipient);
  assert.ok(!mail.subject.includes(sample));
  assert.ok(mail.text.includes(sample) && mail.text.includes("5 minutes"));
  assert.ok(!JSON.stringify(mail).includes(process.env.SMTP_APP_PASSWORD));
});

test("invalid recipient or code never reaches the transport", async t => {
  const { create } = fixture(t);
  await assert.rejects(sendLoginCode(recipient + "\r\nBcc: other@example.invalid", sample));
  await assert.rejects(sendLoginCode(recipient, "invalid"));
  assert.equal(create.mock.callCount(), 0);
});

test("provider errors are sanitized for verification and sending", async t => {
  const { transport } = fixture(t);
  const failure = new Error("Synthetic private diagnostic");
  transport.verify.mock.mockImplementation(async () => { throw failure; });
  transport.sendMail.mock.mockImplementation(async () => { throw failure; });
  assert.equal(await checkSmtp(), "failed");
  failure.code = "EAUTH";
  assert.equal(await checkSmtp(), "authentication");
  await assert.rejects(sendLoginCode(recipient, sample), error =>
    error.message === "Login email could not be sent." && !error.cause);
});
