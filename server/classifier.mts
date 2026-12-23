import "server-only";
import { z } from "zod";

const labels = z.enum(["QUICK_FIX", "CV_REWRITE", "COVER_LETTER"]);
const deadlineMs = 5_000;
export type ClassifierLabel = z.infer<typeof labels>;

// Only numeric classifier counts may leave this boundary. Never infer totals.
const count = z.int().nonnegative().nullable().catch(null);
const usage = z.object({
  promptTokens: count,
  candidateTokens: count,
  thinkingTokens: count,
  cachedTokens: count,
  totalTokens: count,
});
type ClassifierUsage = z.infer<typeof usage>;

function usageOf(source: unknown): ClassifierUsage | null {
  try {
    if (!source || typeof source !== "object" || !("usage" in source)) return null;
    const parsed = usage.safeParse(source.usage);
    if (parsed.success && Object.values(parsed.data).some(value => value !== null)) {
      return parsed.data;
    }
  } catch {
    // A provider error can itself have unreadable metadata.
  }
  return null;
}

// The caller binds the request. This boundary owns no prompt or model settings.
export type ClassifierProvider = (signal: AbortSignal) => Promise<{
  text: unknown;
  usage?: Partial<ClassifierUsage> | null;
}>;

export interface Classification {
  label: ClassifierLabel;
  reason: "valid" | "invalid_output" | "timeout" | "provider_failure";
  classifierUsage: ClassifierUsage | null;
}

export async function classify(
  provider: ClassifierProvider,
  defaultLabel: ClassifierLabel,
): Promise<Classification> {
  if (!labels.safeParse(defaultLabel).success) throw new Error("Invalid classifier default.");

  const controller = new AbortController();
  const expiresAt = performance.now() + deadlineMs;
  const timeout = Promise.withResolvers<void>();
  const timer = setTimeout(() => {
    controller.abort();
    timeout.resolve();
  }, deadlineMs);

  // A delayed timer callback must not let a late result win the race.
  const expired = () => controller.signal.aborted || performance.now() >= expiresAt;
  function timeOut(): Classification {
    controller.abort();
    return { label: defaultLabel, reason: "timeout", classifierUsage: null };
  }

  try {
    const reply = await Promise.race([provider(controller.signal), timeout.promise]);
    if (expired()) return timeOut();
    const classifierUsage = usageOf(reply);
    const text = reply?.text;
    const label = labels.safeParse(typeof text === "string" ? text.trim() : undefined);
    return label.success
      ? { label: label.data, reason: "valid", classifierUsage }
      : { label: defaultLabel, reason: "invalid_output", classifierUsage };
  } catch (error) {
    if (expired()) return timeOut();
    return { label: defaultLabel, reason: "provider_failure", classifierUsage: usageOf(error) };
  } finally {
    clearTimeout(timer);
  }
}
