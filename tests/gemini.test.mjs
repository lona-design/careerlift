import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import test from "node:test";

// Run the installed SDK with synthetic credentials and a mocked transport only.
process.env.GEMINI_API_KEY = "synthetic-test-key";
delete process.env.GOOGLE_API_KEY;
globalThis.fetch = async () => { throw new Error("Unexpected network attempt"); };
const hooks = registerHooks({
  resolve(specifier, context, next) {
    if (specifier === "server-only") return { url: "data:text/javascript,", shortCircuit: true };
    return next(specifier, context);
  },
});
const { gemini, GeminiError } = await import("../server/gemini.mts");
const { requestAnswer } = await import("../server/ai-context.mts");
hooks.deregister();

const input = { systemInstruction: "Synthetic instruction", messages: [{ role: "user", content: "test" }] };
const success = {
  candidates: [{
    finishReason: "STOP",
    content: { parts: [{ thought: true, text: "internal" }, { text: "  Mock " }, { text: "reply\n" }] },
  }],
};

test("SDK receives separate instructions, ten ordered turns and only the approved model", async t => {
  const transport = t.mock.method(globalThis, "fetch", async () => Response.json({
    ...success, modelVersion: "synthetic-version",
    usageMetadata: { promptTokenCount: 12, candidatesTokenCount: 3, thoughtsTokenCount: 0, totalTokenCount: 15 },
  }));
  const history = Array.from({ length: 12 }, (_, i) => ({
    id: String(i), role: i % 2 ? "assistant" : "user", content: String(i),
  }));
  const current = { id: "current", role: "user", content: "now" };
  const result = await requestAnswer(gemini, { history: [...history, current], current });
  assert.equal(transport.mock.callCount(), 1);
  const [url, options] = transport.mock.calls[0].arguments;
  assert.ok(url.endsWith("/models/gemini-3.5-flash-lite:generateContent"));
  assert.ok(options.signal instanceof AbortSignal);
  const body = JSON.parse(options.body);
  assert.ok(body.systemInstruction.parts[0].text.length > 0);
  assert.deepEqual(body.contents, [...history.slice(-9), current].map(m => ({
    role: m.role === "assistant" ? "model" : "user", parts: [{ text: m.content }],
  })));
  assert.equal(body.generationConfig.maxOutputTokens, 1024);
  assert.equal(body.generationConfig.thinkingConfig.thinkingLevel, "MINIMAL");
  assert.deepEqual(result, {
    text: "Mock reply", requestedModel: "gemini-3.5-flash-lite", modelVersion: "synthetic-version",
    usage: { promptTokens: 12, candidateTokens: 3, thinkingTokens: 0, cachedTokens: null, totalTokens: 15 },
  });
});

test("unreported usage and actual model version remain unknown", async t => {
  t.mock.method(globalThis, "fetch", async () => Response.json(success));
  const result = await gemini.generate(input);
  assert.equal(result.modelVersion, null);
  assert.ok(Object.values(result.usage).every(value => value === null));
});

async function failure(t, code, respond) {
  const transport = t.mock.method(globalThis, "fetch", respond);
  await assert.rejects(gemini.generate(input), error =>
    error instanceof GeminiError && error.code === code && !error.cause &&
    error.message === "Gemini generation failed: " + code);
  assert.equal(transport.mock.callCount(), code === "configuration" ? 0 : 1);
}

test("missing key fails before contacting the SDK transport", async t => {
  const key = process.env.GEMINI_API_KEY;
  t.after(() => { process.env.GEMINI_API_KEY = key; });
  delete process.env.GEMINI_API_KEY;
  await failure(t, "configuration", async () => Response.json(success));
});

for (const [reason, code] of [
  ["MAX_TOKENS", "incomplete"], ["SAFETY", "blocked"], ["RECITATION", "blocked"],
  [undefined, "incomplete"], ["STOP", "empty"],
]) {
  test("handles candidate finish reason " + reason, async t => {
    const text = reason === "STOP" ? "  " : "private partial content";
    await failure(t, code, async () => Response.json({
      candidates: [{ finishReason: reason, content: { parts: [{ text }] } }],
    }));
  });
}

test("handles a blocked prompt with no candidates", async t => {
  await failure(t, "blocked", async () => Response.json({ promptFeedback: { blockReason: "SAFETY" } }));
});

for (const [status, code] of [[429, "quota"], [503, "unavailable"], [504, "timeout"], [403, "provider"]]) {
  test("sanitizes HTTP " + status + " without retries", async t => {
    await failure(t, code, async () => Response.json({
      error: { code: status, message: "synthetic-test-key and private content" },
    }, { status }));
  });
}

test("aborting the bounded SDK request reports a sanitized timeout", async t => {
  const controller = new AbortController();
  const timeout = t.mock.method(AbortSignal, "timeout", () => controller.signal);
  await failure(t, "timeout", async (_, { signal }) => {
    controller.abort();
    signal.throwIfAborted();
  });
  assert.equal(timeout.mock.calls[0].arguments[0], 20_000);
});
