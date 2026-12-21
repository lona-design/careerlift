import { fork } from "node:child_process";
import { createServer } from "node:http";
import { developmentProxy, host, origin } from "./dev-proxy.mjs";

const port = 3001;
const key = process.env.AUTH_PROXY_KEY;
if (process.env.NODE_ENV === "production" || (process.env.APP_ORIGIN ?? origin) !== origin ||
    !/^[a-f0-9]{64}$/i.test(key ?? "") ||
    key === process.env.AUTH_CODE_HMAC_KEY || key === process.env.AUTH_RATE_LIMIT_HMAC_KEY) {
  throw new Error("Local development requires the loopback origin and an independent AUTH_PROXY_KEY.");
}
process.env.NODE_ENV = "development";
process.env.APP_ORIGIN = origin;

if (process.send) {
  const { default: next } = await import("next");
  const app = next({ dev: true, hostname: host, port });
  const upstream = createServer();
  let closing = false;
  async function close() {
    if (closing) return;
    closing = true;
    upstream.close();
    setTimeout(() => process.exit(0), 3000).unref();
    await app.close();
    process.exit(0);
  }
  for (const event of ["disconnect", "SIGINT", "SIGTERM"]) process.on(event, close);
  await app.prepare();
  upstream.on("request", app.getRequestHandler());
  upstream.listen(port, host, () => process.send("ready"));
} else {
  const proxy = developmentProxy(port, key);
  const child = fork(new URL(import.meta.url));
  let stopping = false;
  function stop(code) {
    if (stopping) return;
    stopping = true;
    process.exitCode = code;
    proxy.stop();
    child.kill("SIGTERM");
    setTimeout(() => child.kill("SIGKILL"), 5000).unref();
  }
  for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, () => stop(0));
  child.on("exit", () => stop(1));
  child.on("error", () => stop(1));
  proxy.on("error", () => {
    console.error("Cannot start local proxy on port 3000.");
    stop(1);
  });
  child.on("message", message => {
    if (!stopping && message === "ready") {
      proxy.listen(3000, host, () => console.log("CareerLift development at " + origin));
    }
  });
}
