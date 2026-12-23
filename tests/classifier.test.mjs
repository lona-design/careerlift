import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import test from "node:test";

const hooks = registerHooks({
  resolve(specifier, context, next) {
    if (specifier === "server-only") return { url: "data:text/javascript,", shortCircuit: true };
    return next(specifier, context);
  },
});
const { classify } = await import("../server/classifier.mts");
hooks.deregister();

test("accepts exactly the three labels, including surrounding whitespace", async () => {
  for (const label of ["QUICK_FIX", "CV_REWRITE", "COVER_LETTER"]) {
    for (const text of [label, " \n\t" + label + "\r\n "]) {
      const result = await classify(async () => ({ text }), "CV_REWRITE");
      assert.deepEqual(result, { label, reason: "valid", classifierUsage: null });
    }
  }
});

test("rejects malformed, ambiguous, explanatory and empty output", async () => {
  for (const text of [
    "", " \n", "banana", "quick_fix", "CV REWRITE", "COVER_LETTER.",
    "QUICK_FIX\nCV_REWRITE", "CV_REWRITE CV_REWRITE", "Label: QUICK_FIX",
    "QUICK_FIX because ...", "**QUICK_FIX**", '"QUICK_FIX"', "QUICK_FIX\0",
    null, undefined, 1, ["QUICK_FIX"], { label: "QUICK_FIX" },
  ]) {
    const result = await classify(async () => ({ text }), "COVER_LETTER");
    assert.deepEqual(result, {
      label: "COVER_LETTER", reason: "invalid_output", classifierUsage: null,
    });
  }
});

test("requires a valid injected default before calling the provider", async t => {
  const provider = t.mock.fn(async () => ({ text: "QUICK_FIX" }));
  for (const invalid of [undefined, "secret", "QUICK_FIX CV_REWRITE"]) {
    await assert.rejects(classify(provider, invalid), { message: "Invalid classifier default." });
  }
  assert.equal(provider.mock.callCount(), 0);
});

test("keeps only reported counts, including zero, even for invalid output", async () => {
  const usage = {
    promptTokens: 12, candidateTokens: 1, thinkingTokens: 0,
    cachedTokens: -1, totalTokens: "private", reasoning: "private",
  };
  for (const text of ["CV_REWRITE", "private"]) {
    const result = await classify(async () => ({ text, usage, reasoning: "private" }), "QUICK_FIX");
    assert.deepEqual(result, {
      label: text === "private" ? "QUICK_FIX" : "CV_REWRITE",
      reason: text === "private" ? "invalid_output" : "valid",
      classifierUsage: {
        promptTokens: 12, candidateTokens: 1, thinkingTokens: 0,
        cachedTokens: null, totalTokens: null,
      },
    });
  }
});

test("sanitizes synchronous throws and rejected promises without retrying", async t => {
  const failure = { label: "CV_REWRITE", reason: "provider_failure", classifierUsage: null };
  const provider = t.mock.fn(() => { throw new Error("private"); });
  assert.deepEqual(await classify(provider, "CV_REWRITE"), failure);
  assert.equal(provider.mock.callCount(), 1);

  const error = Object.assign(new Error("private"), {
    usage: { totalTokens: 9, reasoning: "private" },
  });
  assert.deepEqual(await classify(async () => { throw error; }, "CV_REWRITE"), {
    ...failure,
    classifierUsage: {
      promptTokens: null, candidateTokens: null, thinkingTokens: null,
      cachedTokens: null, totalTokens: 9,
    },
  });
});

function controlledProvider(t) {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let elapsed = 0;
  t.mock.method(performance, "now", () => elapsed);
  const pending = Promise.withResolvers();
  const provider = t.mock.fn(() => pending.promise);
  const result = classify(provider, "QUICK_FIX");
  const [signal] = provider.mock.calls[0].arguments;
  return {
    pending, result, signal,
    advance(ms, runTimers = true) {
      elapsed += ms;
      if (runTimers) t.mock.timers.tick(ms);
    },
  };
}

const timedOut = { label: "QUICK_FIX", reason: "timeout", classifierUsage: null };

test("accepts completion at 4,999 ms and clears the timer", async t => {
  const { advance, pending, result, signal } = controlledProvider(t);
  advance(4_999);
  pending.resolve({ text: "COVER_LETTER" });
  assert.deepEqual(await result, {
    label: "COVER_LETTER", reason: "valid", classifierUsage: null,
  });
  advance(1);
  assert.equal(signal.aborted, false);
});

test("aborts at 5,000 ms even when cancellation rejects the provider promise", async t => {
  const { advance, pending, result, signal } = controlledProvider(t);
  signal.addEventListener("abort", () => pending.reject(new Error("private")));
  advance(4_999);
  assert.equal(signal.aborted, false);
  advance(1);
  assert.equal(signal.aborted, true);
  assert.deepEqual(await result, timedOut);
});

for (const outcome of ["resolve", "reject"]) {
  test("returns on time when provider ignores abort and later calls " + outcome, async t => {
    const { advance, pending, result, signal } = controlledProvider(t);
    advance(5_000);
    const received = await result;
    assert.equal(signal.aborted, true);
    assert.deepEqual(received, timedOut);
    advance(1_000);
    if (outcome === "resolve") pending.resolve({ text: "CV_REWRITE", usage: { totalTokens: 2 } });
    else pending.reject(new Error("private"));
    await Promise.resolve();
    assert.deepEqual(received, timedOut);
  });
}

test("rejects a result at the deadline even if the timer callback is delayed", async t => {
  const { advance, pending, result, signal } = controlledProvider(t);
  advance(5_000, false);
  pending.resolve({ text: "CV_REWRITE" });
  assert.deepEqual(await result, timedOut);
  assert.equal(signal.aborted, true);
});
