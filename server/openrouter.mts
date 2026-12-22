import "server-only";
import { z } from "zod";
import type { AnswerProvider } from "./ai-context.mts";

const model = "liquid/lfm-3-1.7b:free";
const endpoint = "https://openrouter.ai/api/v1/chat/completions";
const count = z.int().nonnegative().nullish();
const usageSchema = z.object({
  prompt_tokens: count,
  completion_tokens: count,
  total_tokens: count,
  prompt_tokens_details: z.object({ cached_tokens: count }).nullish(),
  completion_tokens_details: z.object({ reasoning_tokens: count }).nullish(),
  cost: z.number().nonnegative().nullish(),
}).nullish();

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
  "unavailable" | "malformed" | "incomplete" | "empty" | "provider";

export class OpenRouterError extends Error {
  readonly code: Failure;
  readonly usage: ReturnType<typeof usageOf>;

  constructor(code: Failure, usage = usageOf(null)) {
    super("OpenRouter generation failed: " + code);
    this.code = code;
    this.usage = usage;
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

function normalize(raw: unknown) {
  const error = z.object({ error: z.object({ code: z.number() }) }).safeParse(raw);
  if (error.success) throw new OpenRouterError(failure(error.data.error.code));
  const parsed = payload.safeParse(raw);
  if (!parsed.success) throw new OpenRouterError("malformed");
  const { choices, provider, model: returnedModel } = parsed.data;
  const usage = usageOf(parsed.data.usage);
  if (usage.cost !== null && usage.cost !== 0) throw new OpenRouterError("provider", usage);
  if (usage.thinkingTokens !== null && usage.completionTokens !== null &&
      usage.thinkingTokens > usage.completionTokens) {
    throw new OpenRouterError("malformed", usage);
  }
  const choice = choices[0];
  if (choice.finish_reason !== "stop") throw new OpenRouterError("incomplete", usage);
  const text = choice.message.content?.trim();
  if (!text) throw new OpenRouterError("empty", usage);
  // Reject leaked reasoning markup instead of returning a partial answer.
  if (/<\/?(?:think|reasoning|analysis)/i.test(text)) throw new OpenRouterError("malformed", usage);
  return { text, requestedModel: model, returnedModel, provider, usage };
}

export const openrouter: AnswerProvider<ReturnType<typeof normalize>> = {
  async generate({ systemInstruction, messages }) {
    const key = process.env.OPENROUTER_API_KEY?.trim();
    if (!key || /\s/.test(key)) throw new OpenRouterError("configuration");
    const signal = AbortSignal.timeout(20_000);
    try {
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
          stream: false,
          provider: {
            only: ["liquid"],
            order: ["liquid"],
            allow_fallbacks: false,
            max_price: { prompt: 0, completion: 0, request: 0 },
          },
        }),
      });
      if (!response.ok) throw new OpenRouterError(failure(response.status));
      return normalize(await response.json());
    } catch (error) {
      if (error instanceof OpenRouterError) throw error;
      if (signal.aborted || (error instanceof Error && ["AbortError", "TimeoutError"].includes(error.name))) {
        throw new OpenRouterError("timeout");
      }
      throw new OpenRouterError(error instanceof SyntaxError ? "malformed" : "unavailable");
    }
  },
};
