import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { registerHooks } from "node:module";
import test from "node:test";

process.env.OPENROUTER_API_KEY = "synthetic-key";
globalThis.fetch = async () => { throw new Error("Unexpected network attempt"); };
const hooks = registerHooks({
  resolve(specifier, context, next) {
    if (specifier === "server-only") return { url: "data:text/javascript,", shortCircuit: true };
    return next(specifier, context);
  },
});
const { openrouter, streamingOpenRouter, OpenRouterError } = await import("../server/openrouter.mts");
const { requestAnswer } = await import("../server/ai-context.mts");
hooks.deregister();

const model = "liquid/lfm-3-1.7b:free";
const input = { systemInstruction: "private", messages: [{ role: "user", content: "test" }] };
const message = {
  role: "assistant", content: "  Visible answer  ", reasoning: "private",
  reasoning_details: [{ text: "private" }],
};
const choice = { finish_reason: "stop", message };
const success = { model, provider: "Liquid", choices: [choice] };
const usage = {
  prompt_tokens: 301, completion_tokens: 689, total_tokens: 990, cost: 0,
  completion_tokens_details: { reasoning_tokens: 680 },
  prompt_tokens_details: { cached_tokens: 0 },
};

test("one Liquid-only request uses the saved system prompt and ten ordered turns", async t => {
  const transport = t.mock.method(globalThis, "fetch", async () => Response.json({ ...success, usage }));
  const timeout = t.mock.method(AbortSignal, "timeout");
  const history = Array.from({ length: 12 }, (_, i) => ({
    id: String(i), role: i % 2 ? "assistant" : "user", content: String(i),
  }));
  const current = { id: "current", role: "user", content: "now" };
  const result = await requestAnswer(openrouter, { history: [...history, current], current });
  assert.equal(transport.mock.callCount(), 1);
  const [url, init] = transport.mock.calls[0].arguments;
  assert.equal(url, "https://openrouter.ai/api/v1/chat/completions");
  assert.equal(init.method, "POST");
  assert.equal(init.redirect, "error");
  assert.equal(init.cache, "no-store");
  assert.equal(init.headers.Authorization, "Bearer synthetic-key");
  assert.equal(timeout.mock.calls[0].arguments[0], 20_000);
  assert.equal(init.signal, timeout.mock.calls[0].result);
  const body = JSON.parse(init.body);
  const prompt = readFileSync("docs/prompts/recruiter-system-prompt.txt", "utf8");
  assert.ok(body.messages[0].content === prompt);
  assert.equal(body.messages[0].role, "system");
  assert.deepEqual(body.messages.slice(1), [...history.slice(-9), current].map(({ role, content }) =>
    ({ role, content })));
  delete body.messages;
  assert.deepEqual(body, {
    model, max_tokens: 1024, stream: false,
    provider: {
      only: ["liquid"], order: ["liquid"], allow_fallbacks: false,
      max_price: { prompt: 0, completion: 0, request: 0 },
    },
  });
  assert.deepEqual(result, {
    text: "Visible answer", requestedModel: model, returnedModel: model, provider: "Liquid",
    usage: { promptTokens: 301, completionTokens: 689, thinkingTokens: 680,
      cachedTokens: 0, totalTokens: 990, cost: 0 },
  });
});

test("missing usage stays unknown and partial usage preserves explicit zero", async t => {
  for (const usage of [undefined, { completion_tokens: 0 }]) {
    const mock = t.mock.method(globalThis, "fetch", async () => Response.json({ ...success, usage }));
    const result = await openrouter.generate(input);
    assert.deepEqual(result.usage, {
      promptTokens: null, completionTokens: usage ? 0 : null, thinkingTokens: null,
      cachedTokens: null, totalTokens: null, cost: null,
    });
    mock.mock.restore();
  }
});

async function failure(t, code, respond) {
  const transport = t.mock.method(globalThis, "fetch", respond);
  await assert.rejects(openrouter.generate(input), error => {
    assert.ok(error instanceof OpenRouterError && !error.cause);
    assert.equal(error.message, "OpenRouter generation failed: " + code);
    assert.ok(!JSON.stringify(error).includes("private"));
    if (code === "incomplete") assert.equal(error.usage.completionTokens, 689);
    return error.code === code;
  });
  assert.equal(transport.mock.callCount(), code === "configuration" ? 0 : 1);
}

test("missing key fails before fetch", async t => {
  delete process.env.OPENROUTER_API_KEY;
  t.after(() => { process.env.OPENROUTER_API_KEY = "synthetic-key"; });
  await failure(t, "configuration", async () => Response.json(success));
});

for (const [status, code] of [
  [401, "authentication"], [403, "authentication"], [429, "quota"],
  [503, "unavailable"], [504, "timeout"], [400, "provider"],
]) {
  test("sanitizes HTTP " + status, t => failure(t, code, async () => new Response("private", { status })));
}

for (const [name, code, data] of [
  ["embedded error", "quota", { error: { code: 429, message: "private" } }],
  ["no choices", "malformed", { choices: [] }],
  ["wrong provider", "malformed", { provider: "other" }],
  ["wrong model", "malformed", { model: "other" }],
  ["invalid usage", "malformed", { usage: { total_tokens: -1 } }],
  ["unexpected cost", "provider", { usage: { cost: 1 } }],
  ["inconsistent counts", "malformed", { usage: { ...usage, completion_tokens: 1 } }],
  ["truncation", "incomplete", { usage, choices: [{ ...choice, finish_reason: "length" }] }],
  ["blank", "empty", { choices: [{ ...choice, message: { ...message, content: "  " } }] }],
  ["reasoning only", "empty", { choices: [{ ...choice, message: { ...message, content: null } }] }],
  ["inline trace", "malformed", { choices: [{ ...choice, message: { ...message, content: "<think>private" } }] }],
]) {
  test(name, t => failure(t, code, async () => Response.json({ ...success, ...data })));
}

test("bad JSON", t => failure(t, "malformed", async () => new Response("private")));
test("timeout", t => failure(t, "timeout", async () => { throw new DOMException("private", "TimeoutError"); }));
test("network failure", t => failure(t, "unavailable", async () => { throw new Error("private"); }));

const done = "data: [DONE]\n\n";
function frame(delta, finish_reason = null, extra = {}) {
  const choices = [{ index: 0, delta, finish_reason }];
  return "data: " + JSON.stringify({ model, provider: "Liquid", choices, ...extra }) + "\r\n\r\n";
}
const visible = frame({ content: "CV ✍🏽" });
const stop = frame({}, "stop");

function mockStream(t, source, hold = false) {
  const cancel = t.mock.fn();
  let controller;
  const body = new ReadableStream({
    start(stream) {
      controller = stream;
      for (const byte of new TextEncoder().encode(source)) stream.enqueue(Uint8Array.of(byte));
      if (!hold) stream.close();
    },
    cancel,
  });
  const transport = t.mock.method(globalThis, "fetch", async () => new Response(body));
  return { body, cancel, transport, controller };
}

test("stream splits Unicode and SSE, ignores reasoning and keeps the final usage once", async t => {
  const hidden = frame({ role: "assistant", content: null, reasoning: "private", reasoning_details: ["private"] });
  const trailer = frame({}, "stop", { usage }).replace(',"choices"', ',\r\ndata: "choices"');
  const source = ": OPENROUTER PROCESSING\r\n\r\n" + hidden + visible + frame({ content: "!" }) + stop + trailer + done;
  const { transport, body, cancel } = mockStream(t, source, true);
  const timeout = t.mock.method(AbortSignal, "timeout");
  const parts = [];
  const result = await streamingOpenRouter(part => parts.push(part)).generate(input);
  assert.deepEqual(parts, [{ status: "incomplete", text: "CV ✍🏽" }, { status: "incomplete", text: "!" }]);
  assert.deepEqual(result, {
    text: "CV ✍🏽!", requestedModel: model, returnedModel: model, provider: "Liquid",
    usage: { promptTokens: 301, completionTokens: 689, thinkingTokens: 680,
      cachedTokens: 0, totalTokens: 990, cost: 0 },
  });
  const request = JSON.parse(transport.mock.calls[0].arguments[1].body);
  assert.deepEqual(request, {
    model, stream: true, max_tokens: 1024,
    messages: [{ role: "system", content: input.systemInstruction }, ...input.messages],
    provider: { only: ["liquid"], order: ["liquid"], allow_fallbacks: false,
      max_price: { prompt: 0, completion: 0, request: 0 } },
  });
  assert.equal(timeout.mock.calls[0].arguments[0], 20_000);
  assert.equal(body.locked, false);
  assert.equal(cancel.mock.callCount(), 1);
});

test("multiple events in one chunk complete with unknown usage", async t => {
  t.mock.method(globalThis, "fetch", async () => new Response(visible + stop + done));
  const result = await streamingOpenRouter(() => {}).generate(input);
  assert.equal(result.text, "CV ✍🏽");
  assert.ok(Object.values(result.usage).every(value => value === null));
});

const lastUsage = 'data: {"choices":[],"usage":{"completion_tokens":7}}\n\n';
for (const [name, source, code, reported] of [
  ["truncation", visible + frame({}, "length") + lastUsage + done, "truncated", 7],
  ["provider outage", visible + frame({}, "error", { error: { code: 502, message: "private" }, usage }), "unavailable", 689],
  ["provider error", visible + frame({}, "error"), "provider"],
  ["quota", 'data: {"error":{"code":429}}\n\n', "quota"],
  ["bad JSON", visible + "data: {private}\n\n", "malformed"],
  ["invalid content", frame({ content: 4 }, null, { usage }), "malformed", 689],
  ["unexpected late content", visible + stop + frame({ content: "private" }) + done, "malformed"],
  ["wrong model", frame({ content: "private" }, null, { model: "other" }), "malformed"],
  ["wrong provider", frame({ content: "private" }, null, { provider: "other" }), "malformed"],
  ["paid", frame({ content: "private" }, null, { usage: { cost: 1 } }), "provider"],
  ["inline trace", frame({ content: "<th" }) + frame({ content: "ink>private" }), "malformed"],
  ["reasoning alone", frame({ reasoning: "private" }) + stop + done, "empty"],
  ["unfinished", visible + done, "incomplete"],
  ["missing sentinel", visible + stop, "incomplete"],
  ["EOF", visible + "data: {", "incomplete"],
]) {
  test("stream rejects " + name, async t => {
    const { body, transport } = mockStream(t, source);
    const parts = [];
    await assert.rejects(streamingOpenRouter(p => parts.push(p)).generate(input), error => {
      assert.ok(error instanceof OpenRouterError);
      assert.equal(error.code, code);
      assert.equal(error.usage.completionTokens, reported ?? null);
      assert.ok(!JSON.stringify(error).includes("private"));
      return true;
    });
    assert.deepEqual(parts.map(p => p.text), source.startsWith(visible) ? ["CV ✍🏽"] : []);
    assert.equal(transport.mock.callCount(), 1);
    assert.equal(body.locked, false);
  });
}

for (const code of ["timeout", "cancelled", "incomplete"]) {
  test("stream releases a pending reader on " + code, async t => {
    const { body, controller, cancel } = mockStream(t, frame({ content: "draft" }, null, { usage }), true);
    const abort = new AbortController();
    if (code === "timeout") t.mock.method(AbortSignal, "timeout", () => abort.signal);
    const started = Promise.withResolvers();
    const stream = streamingOpenRouter(started.resolve, code === "cancelled" ? abort.signal : undefined);
    const result = stream.generate(input);
    assert.equal((await started.promise).text, "draft");
    if (code === "incomplete") controller.error(Error("private"));
    else abort.abort();
    await assert.rejects(result, error => error.code === code && error.usage.completionTokens === 689);
    assert.equal(body.locked, false);
    if (code !== "incomplete") assert.equal(cancel.mock.callCount(), 1);
  });
}

test("already cancelled streams never start a request", async t => {
  const transport = t.mock.method(globalThis, "fetch");
  const stream = streamingOpenRouter(() => {}, AbortSignal.abort());
  await assert.rejects(stream.generate(input), { code: "cancelled" });
  assert.equal(transport.mock.callCount(), 0);
});
