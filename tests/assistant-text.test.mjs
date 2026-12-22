import assert from "node:assert/strict";
import test from "node:test";
import { plainAssistantText } from "../server/assistant-text.mts";
import { observedReply, expectedReply } from "./fixtures/college-event.mjs";

test("the third synthetic reply loses only the two pairs of heading delimiters", () => {
  const actual = plainAssistantText(observedReply);
  assert.equal(actual, expectedReply);
  assert.equal(actual.length, observedReply.length - 8);
  assert.equal(plainAssistantText(actual), actual);
});

test("emphasis removal keeps spelling, punctuation, line breaks and ordering", () => {
  const input = "**First:**  \r\n*Helped* _organise_ a __college__ event.\r\n\r\n***Second***: **a _team_**.";
  assert.equal(plainAssistantText(input), "First:  \r\nHelped organise a college event.\r\n\r\nSecond: a team.");
});

test("literal symbols, code, list markers and unpaired delimiters remain intact", () => {
  for (const text of [
    "2 * 3 = 6, 2*3*4, 2**3, A*, data_set_id and data__field__name",
    "* One\n* Two\n\n***\n\nUnmatched **bold",
    "**Separate\n\nparagraphs**",
    "Keep `**code**`, \\*escaped\\* and `a_b_c`.",
    "Already plain — unchanged even if the author made a mistake.",
  ]) assert.equal(plainAssistantText(text), text);
});
