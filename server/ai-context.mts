import "server-only";
import fs from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod";

const nonBlank = z.string().refine(value => value.trim().length > 0);
const message = z.strictObject({
  id: nonBlank,
  role: z.enum(["user", "assistant"]),
  content: nonBlank,
});
const conversation = z.strictObject({
  history: z.array(message),
  current: message.extend({ role: z.literal("user") }),
});

type Conversation = z.infer<typeof conversation>;
type ProviderMessage = Pick<z.infer<typeof message>, "role" | "content">;

export interface AnswerProvider<Result = string> {
  generate(input: {
    systemInstruction: string;
    messages: readonly ProviderMessage[];
  }): Promise<Result>;
}

async function loadRecruiterPrompt() {
  try {
    const path = join(process.cwd(), "docs", "prompts", "recruiter-system-prompt.txt");
    const prompt = await fs.readFile(path, "utf8");
    if (prompt.trim()) return prompt;
  } catch {
    // Keep filesystem paths and operating system errors out of the caller's error.
  }
  throw new Error("Recruiter prompt is not configured.");
}

// F08 counts the current request as the tenth message at most. The caller
// supplies chronological history and stable IDs, including on a repeated read.
// The system instruction is separate and never consumes a conversation slot.
function conversationMessages(input: Conversation): ProviderMessage[] {
  const parsed = conversation.safeParse(input);
  if (!parsed.success) throw new Error("Invalid conversation.");
  const { history, current } = parsed.data;

  // Check every role before truncation. Identical text can be a distinct turn.
  const previous = history.filter(entry => {
    if (entry.id !== current.id) return true;
    if (entry.role !== current.role || entry.content !== current.content) {
      throw new Error("Conflicting current request.");
    }
    return false;
  });
  return [...previous.slice(-9), current].map(({ role, content }) => ({ role, content }));
}

export async function requestAnswer<Result>(provider: AnswerProvider<Result>, input: Conversation) {
  const messages = conversationMessages(input);
  const systemInstruction = await loadRecruiterPrompt();
  return provider.generate({ systemInstruction, messages });
}
