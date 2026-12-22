import "server-only";
import { z } from "zod";
import type { AnswerProvider } from "./ai-context.mts";

export const model = "liquid/lfm-3-1.7b:free";
const endpoint = "https://openrouter.ai/api/v1/chat/completions";
const count = z.int().nonnegative().max(2147483647).nullish();
const usageSchema = z.object({
  prompt_tokens: count,
  completion_tokens: count,
  total_tokens: count,
  prompt_tokens_details: z.object({ cached_tokens: count }).nullish(),
  completion_tokens_details: z.object({ reasoning_tokens: count }).nullish(),
  cost: z.number().nonnegative().nullish(),
}).refine(u =>
  (u.completion_tokens_details?.reasoning_tokens ?? 0) <= (u.completion_tokens ?? Infinity) &&
  (u.prompt_tokens_details?.cached_tokens ?? 0) <= (u.prompt_tokens ?? Infinity)
).nullish();

function usageOf(data: z.infer<typeof usageSchema>) {
  return {
    promptTokens: data?.prompt_tokens ?? null,
    // OpenRouter already includes thinkingTokens in completionTokens.
    completionTokens: data?.completion_tokens ?? null,
    thinkingTokens: data?.completion_tokens_details?.reasoning_tokens ?? null,
    cachedTokens: data?.prompt_tokens_details?.cached_tokens ?? null,
    totalTokens: data?.total_tokens ?? null,
    cost: data?.cost ?? null,
  };
}

type Failure = "configuration" | "authentication" | "quota" | "timeout" |
  "truncated" | "cancelled" |
  "unavailable" | "malformed" | "incomplete" | "empty" | "provider";

export class OpenRouterError extends Error {
  readonly code: Failure;
  readonly usage: ReturnType<typeof usageOf>;

  readonly returnedModel: string | null;
  readonly provider: string | null;

  constructor(code: Failure, usage = usageOf(null), source?: { model?: string; provider?: string }) {
    super("OpenRouter generation failed: " + code);
    this.code = code;
    this.usage = usage;
    this.returnedModel = source?.model ?? null;
    this.provider = source?.provider ?? null;
  }
}

function failure(status: number): Failure {
  if (status === 401 || status === 403) return "authentication";
  if (status === 429) return "quota";
  if (status === 408 || status === 504) return "timeout";
  if (status === 404 || status >= 500) return "unavailable";
  return "provider";
}

const payload = z.object({
  error: z.null().optional(),
  model: z.literal(model),
  provider: z.literal("Liquid"),
  usage: usageSchema,
  choices: z.array(z.object({
    error: z.null().optional(),
    finish_reason: z.string().nullable(),
    message: z.object({
      role: z.literal("assistant"),
      content: z.string().nullable(),
    }),
  })).length(1),
});

function normalize(raw: unknown, status: number) {
  const error = z.object({ error: z.object({ code: z.number() }) }).safeParse(raw);
  if (error.success || status >= 400) {
    const metadata = payload.omit({ choices: true, error: true }).partial().safeParse(raw).data;
    const code = failure(error.success && status < 400 ? error.data.error.code : status);
    throw new OpenRouterError(code, usageOf(metadata?.usage), metadata);
  }
  const parsed = payload.safeParse(raw);
  if (!parsed.success) throw new OpenRouterError("malformed");
  const { choices, provider, model: returnedModel } = parsed.data;
  const usage = usageOf(parsed.data.usage);
  if (usage.cost !== null && usage.cost !== 0) throw new OpenRouterError("provider", usage, parsed.data);
  const choice = choices[0];
  if (choice.finish_reason !== "stop") throw new OpenRouterError("incomplete", usage, parsed.data);
  const text = choice.message.content?.trim();
  if (!text) throw new OpenRouterError("empty", usage, parsed.data);
  // Reject leaked reasoning markup instead of returning a partial answer.
  if (/<\/?(?:think|reasoning|analysis)/i.test(text)) throw new OpenRouterError("malformed", usage, parsed.data);
  return { text, requestedModel: model, returnedModel, provider, usage };
}

export type Preview = (fragment: { status: "incomplete"; text: string }, signal: AbortSignal) => void | Promise<void>;
type Provider = AnswerProvider<ReturnType<typeof normalize>>;

// SSE lines may end in LF, CR or CRLF. Network boundaries have no framing meaning.
async function* events(reader: ReadableStreamDefaultReader<Uint8Array>) {
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let line = "";
  let cr = false;
  const data: string[] = [];
  let size = 0;
  while (true) {
    const { value, done } = await reader.read();
    if (done) return;
    let decoded;
    try {
      decoded = decoder.decode(value, { stream: true });
    } catch {
      throw new SyntaxError();
    }
    for (const char of decoded) {
      const skip = cr && char === "\n";
      cr = char === "\r";
      if (skip) continue;
      if (++size > 262144) throw new SyntaxError();
      if (!cr && char !== "\n") {
        line += char;
        continue;
      }
      if (!line) {
        if (data.length) yield data.join("\n");
        data.length = 0;
        size = 0;
      } else if (/^data(:|$)/.test(line)) {
        data.push(line.replace(/^data:? ?/, ""));
      } else if (!/^(:|event:|id:|retry:)/.test(line)) throw new SyntaxError();
      line = "";
    }
  }
}

const streamMetadata = payload.omit({ choices: true, error: true }).partial();
const chunk = z.object({
  error: z.object({ code: z.number().optional() }).nullish(),
  choices: z.array(z.object({
    index: z.literal(0).optional(),
    error: z.object({}).nullish(),
    finish_reason: z.string().nullish(),
    delta: z.object({ role: z.literal("assistant").optional(), content: z.string().nullish() }).optional(),
  })).max(1).optional(),
});

async function readStream(response: Response, emit: Preview, signal: AbortSignal, timeout: AbortSignal) {
  const reader = response.body?.getReader();
  if (!reader) throw new OpenRouterError("incomplete");
  const interrupted = Promise.withResolvers<void>();
  const cancel = () => {
    interrupted.resolve();
    void reader.cancel().catch(() => {});
  };
  // Backpressure from a disconnected consumer must not outlive the provider timeout.
  async function deliver(text: string) {
    signal.throwIfAborted();
    await Promise.race([emit({ status: "incomplete", text }, signal), interrupted.promise]);
    signal.throwIfAborted();
  }
  signal.addEventListener("abort", cancel, { once: true });
  let usage = usageOf(null);
  let returnedModel: typeof model | undefined;
  let provider: "Liquid" | undefined;
  let finish: string | undefined;
  let text = "";
  let pending = "";
  const fail = (code: Failure) => new OpenRouterError(code, usage, { model: returnedModel, provider });
  try {
    signal.throwIfAborted();
    for await (const data of events(reader)) {
      signal.throwIfAborted();
      if (data === "[DONE]") {
        if (finish !== "stop") break;
        if (!returnedModel || !provider) throw fail("malformed");
        if (!text.trim()) throw fail("empty");
        if (pending) await deliver(pending);
        return { text: text.trim(), requestedModel: model, returnedModel, provider, usage };
      }
      // Preserve valid accounting even if the accompanying choice is malformed.
      const raw: unknown = JSON.parse(data);
      const meta = streamMetadata.safeParse(raw);
      if (!meta.success) throw fail("malformed");
      returnedModel ??= meta.data.model;
      provider ??= meta.data.provider;
      if (meta.data.usage) usage = usageOf(meta.data.usage);
      const event = chunk.safeParse(raw);
      if (!event.success) throw fail("malformed");
      const part = event.data;
      const choice = part.choices?.[0];
      if (part.error || choice?.error || choice?.finish_reason === "error") {
        throw fail(failure(part.error?.code ?? 0));
      }
      if (usage.cost !== null && usage.cost !== 0) throw fail("provider");
      if (!choice && meta.data.usage) continue;
      if (!choice || (!choice.delta && !choice.finish_reason)) throw fail("malformed");
      const content = choice.delta?.content ?? "";
      // The final usage frame can repeat the finish reason with an empty delta.
      if (finish && (content || choice.finish_reason !== finish)) throw fail("malformed");
      finish = choice.finish_reason ?? finish;
      if (finish && finish !== "stop" && finish !== "length") throw fail("provider");
      if (!content) continue;
      if (!returnedModel || !provider) throw fail("malformed");
      if (text.length + content.length > 65536) throw fail("malformed");
      // Hold a potential inline reasoning tag across deltas before exposing any of it.
      pending += content;
      if (/<\s*(?:\/\s*)?(?:think|reasoning|analysis)/i.test(pending)) throw fail("malformed");
      text += content;
      const hold = pending.lastIndexOf("<");
      const end = hold >= 0 && hold > pending.lastIndexOf(">") ? hold : pending.length;
      if (end) await deliver(pending.slice(0, end));
      pending = pending.slice(end);
    }
  } catch (error) {
    if (error instanceof OpenRouterError) throw error;
    if (error instanceof SyntaxError) throw fail("malformed");
    if (error instanceof Error && error.name === "TimeoutError") throw fail("timeout");
  } finally {
    signal.removeEventListener("abort", cancel);
    cancel();
    reader.releaseLock();
  }
  if (signal.aborted) throw fail(timeout.aborted ? "timeout" : "cancelled");
  throw fail(finish === "length" ? "truncated" : "incomplete");
}

const adapter = (stream?: { emit: Preview; signal?: AbortSignal }): Provider => ({
  async generate({ systemInstruction, messages }) {
    const key = process.env.OPENROUTER_API_KEY?.trim();
    if (!key || /\s/.test(key)) throw new OpenRouterError("configuration");
    const timeout = AbortSignal.timeout(20_000);
    const signal = stream?.signal ? AbortSignal.any([stream.signal, timeout]) : timeout;
    try {
      signal.throwIfAborted();
      const response = await fetch(endpoint, {
        method: "POST",
        signal,
        redirect: "error",
        cache: "no-store",
        headers: { Authorization: "Bearer " + key, "Content-Type": "application/json" },
        body: JSON.stringify({
          model,
          messages: [{ role: "system", content: systemInstruction }, ...messages],
          max_tokens: 1024,
          stream: !!stream,
          provider: {
            only: ["liquid"],
            order: ["liquid"],
            allow_fallbacks: false,
            max_price: { prompt: 0, completion: 0, request: 0 },
          },
        }),
      });
      if (stream && response.ok) return await readStream(response, stream.emit, signal, timeout);
      const raw = response.ok ? await response.json() : await response.json().catch(() => null);
      return normalize(raw, response.status);
    } catch (error) {
      if (error instanceof OpenRouterError) throw error;
      if (signal.aborted && !timeout.aborted) throw new OpenRouterError("cancelled");
      if (signal.aborted || (error instanceof Error && ["AbortError", "TimeoutError"].includes(error.name))) {
        throw new OpenRouterError("timeout");
      }
      throw new OpenRouterError(error instanceof SyntaxError ? "malformed" : "unavailable");
    }
  },
});

export const openrouter = adapter();
export const streamingOpenRouter = (emit: Preview, signal?: AbortSignal) => adapter({ emit, signal });
