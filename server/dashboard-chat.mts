import "server-only";
import { z } from "zod";
import { readMessages, sendMessage } from "./chat.mts";

export const developmentChat = {
  enabled() {
    return process.env.NODE_ENV === "development" && process.env.CAREERLIFT_DEV_CHAT === "enabled";
  },
};

const submission = z.strictObject({
  acknowledged: z.literal(true),
  reviewedThrough: z.uuid().nullable(),
  requestId: z.uuid().toLowerCase(),
  conversationId: z.uuid(),
  content: z.string().refine(text => text.trim().length > 0),
});

// Return only an acknowledgement. The Dashboard reads committed rows afresh.
export async function submitMessage(token: unknown, input: unknown) {
  if (!developmentChat.enabled()) return false;
  const parsed = submission.safeParse(input);
  if (!parsed.success) return false;
  const { requestId, ...draft } = parsed.data;
  try {
    await sendMessage(token, draft, requestId);
    return true;
  } catch (error) {
    // A lost HTTP response may have followed a successful commit.
    if (!(error instanceof Error) || error.message !== "Duplicate message.") return false;
    const rows = await readMessages(token, draft.conversationId).catch(() => []);
    const index = rows.findIndex(row => row.id === requestId);
    return index >= 0 && rows[index].role === "user" && rows[index].content === draft.content &&
      rows[index + 1]?.role === "assistant";
  }
}
