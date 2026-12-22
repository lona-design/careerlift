import "server-only";
import { GoogleGenAI, ThinkingLevel, type GenerateContentResponse } from "@google/genai";
import type { AnswerProvider } from "./ai-context.mts";

const model = "gemini-3.5-flash-lite";
const timeoutMs = 20_000;
const blocked = new Set(["SAFETY", "RECITATION", "BLOCKLIST", "PROHIBITED_CONTENT", "SPII"]);

type Failure = "configuration" | "blocked" | "incomplete" | "empty" |
  "quota" | "unavailable" | "timeout" | "provider";

export class GeminiError extends Error {
  readonly code: Failure;

  constructor(code: Failure) {
    super("Gemini generation failed: " + code);
    this.code = code;
  }
}

function normalize(response: GenerateContentResponse) {
  const candidate = response.candidates?.[0];
  const finish = candidate?.finishReason;
  if (response.promptFeedback?.blockReason || blocked.has(finish ?? "") ||
      candidate?.safetyRatings?.some(rating => rating.blocked)) {
    throw new GeminiError("blocked");
  }
  if (!candidate) throw new GeminiError("empty");
  if (finish !== "STOP") throw new GeminiError("incomplete");

  const text = candidate.content?.parts
    ?.filter(part => !part.thought)
    .map(part => part.text ?? "").join("").trim();
  if (!text) throw new GeminiError("empty");

  const usage = response.usageMetadata;
  return {
    text,
    requestedModel: model,
    modelVersion: response.modelVersion ?? null,
    usage: {
      promptTokens: usage?.promptTokenCount ?? null,
      candidateTokens: usage?.candidatesTokenCount ?? null,
      thinkingTokens: usage?.thoughtsTokenCount ?? null,
      cachedTokens: usage?.cachedContentTokenCount ?? null,
      totalTokens: usage?.totalTokenCount ?? null,
    },
  };
}

export const gemini: AnswerProvider<ReturnType<typeof normalize>> = {
  async generate({ systemInstruction, messages }) {
    const apiKey = process.env.GEMINI_API_KEY?.trim();
    if (!apiKey) throw new GeminiError("configuration");

    const signal = AbortSignal.timeout(timeoutMs);
    try {
      const sdk = new GoogleGenAI({
        apiKey,
        vertexai: false,
        httpOptions: {
          baseUrl: "https://generativelanguage.googleapis.com",
          timeout: timeoutMs,
          retryOptions: { attempts: 1 },
        },
      });
      const response = await sdk.models.generateContent({
        model,
        contents: messages.map(({ role, content }) => ({
          role: role === "assistant" ? "model" : "user",
          parts: [{ text: content }],
        })),
        config: {
          systemInstruction,
          abortSignal: signal,
          maxOutputTokens: 1024,
          thinkingConfig: { thinkingLevel: ThinkingLevel.MINIMAL },
        },
      });
      return normalize(response);
    } catch (error) {
      if (error instanceof GeminiError) throw error;
      const status = (error as { status?: number } | null)?.status;
      if (signal.aborted || status === 408 || status === 504 ||
          (error instanceof Error && ["TimeoutError", "AbortError"].includes(error.name))) {
        throw new GeminiError("timeout");
      }
      if (status === 429) throw new GeminiError("quota");
      if (status === 503) throw new GeminiError("unavailable");
      throw new GeminiError("provider");
    }
  },
};
