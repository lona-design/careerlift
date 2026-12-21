import test from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { createServer, request } from "node:http";
import { once } from "node:events";
import { developmentProxy, host, origin } from "../scripts/dev-proxy.mjs";

async function fixture(t) {
  const key = randomBytes(32).toString("hex");
  const upstream = createServer();
  upstream.listen(0, host);
  await once(upstream, "listening");
  const proxy = developmentProxy(upstream.address().port, key);
  proxy.listen(0, host);
  await once(proxy, "listening");
  t.after(() => {
    proxy.stop();
    upstream.close();
  });

  function send(path, headers = {}) {
    const options = {
      host, port: proxy.address().port, path, method: "POST",
      headers: { host: new URL(origin).host, origin, ...headers },
    };
    const req = request(options);
    const result = once(req, "response");
    req.write("first");
    req.end(" second");
    return result.then(([response]) => response);
  }
  return { key, upstream, send, proxy };
}

test("only the socket and proxy determine authentication identity", async t => {
  const { key, upstream, send } = await fixture(t);
  let observed;
  upstream.on("request", async (req, res) => {
    let body = "";
    for await (const chunk of req) body += chunk;
    observed = { body, path: req.url, headers: req.headers, method: req.method };
    res.writeHead(429, {
      "Set-Cookie": ["one=; Max-Age=0", "two=; Max-Age=0"],
      "Retry-After": "60",
      "Cache-Control": "no-store",
    });
    res.end("retry");
  });
  const response = await send("/api/auth/verify?test=1", {
    "X-CareerLift-Proxy-Key": "spoof",
    "X-CareerLift-Client-IP": "192.0.2.1",
    "X-Real-IP": "192.0.2.2",
    "X-Forwarded-For": "192.0.2.3",
    "X-Forwarded-Host": "other.invalid",
    Forwarded: "for=192.0.2.4",
  });
  const { headers } = observed;
  assert.ok(headers["x-careerlift-proxy-key"] === key);
  assert.equal(headers["x-careerlift-client-ip"], host);
  for (const name of ["forwarded", "x-forwarded-for", "x-forwarded-host", "x-real-ip"]) {
    assert.ok(!(name in headers));
  }
  assert.equal(headers.origin, origin);
  assert.equal(observed.path, "/api/auth/verify?test=1");
  assert.equal(observed.method, "POST");
  assert.equal(observed.body, "first second");
  assert.equal(response.statusCode, 429);
  assert.equal(response.headers["retry-after"], "60");
  assert.equal(response.headers["cache-control"], "no-store");
  assert.deepEqual(response.headers["set-cookie"], ["one=; Max-Age=0", "two=; Max-Age=0"]);
  let body = "";
  for await (const chunk of response) body += chunk;
  assert.equal(body, "retry");
});

test("ordinary pages never receive proxy credentials", async t => {
  const { upstream, send } = await fixture(t);
  upstream.on("request", (req, res) => {
    assert.ok(!("x-careerlift-proxy-key" in req.headers));
    res.end();
  });
  const response = await send("/", { "X-CareerLift-Proxy-Key": "spoof" });
  assert.equal(response.statusCode, 200);
  response.resume();
});

test("unavailable upstream gives a non-cacheable 502", async t => {
  const { upstream, send } = await fixture(t);
  upstream.close();
  await once(upstream, "close");
  const response = await send("/api/auth/verify");
  assert.equal(response.statusCode, 502);
  assert.equal(response.headers["cache-control"], "no-store");
  response.resume();
});
