// Owner-tested synthetic third reply. Keep the two spaces before soft line breaks.
export const observedReply = [
  "Here is a cleaner way to phrase that line while keeping the same facts:",
  "",
  "**Revised sentence:**  ",
  "I assisted in organising a college event.",
  "",
  "**Why this works better**",
  "",
  "- “Assisted in” makes the contribution explicit instead of leaving it vague.  ",
  "- “Organising” uses the British spelling you already have.  ",
  "- The rest of the sentence stays exactly as you wrote it – no new details are added.",
  "",
  "If you would like to give a bit more context (such as your role at the event or whether you were a volunteer), let me know and I can tailor it further.",
].join("\n");

export const expectedReply = observedReply
  .replace("**Revised sentence:**", "Revised sentence:")
  .replace("**Why this works better**", "Why this works better");
