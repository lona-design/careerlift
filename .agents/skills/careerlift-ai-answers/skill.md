---
name: careerlift-ai-answers
description: Implement or review CareerLift AI answers, classification, model routing, streaming, fallback, chat context and daily request limits.
---

# CareerLift AI Answers

## PRD justification
Source: docs/careerlift-prd-v0.3.md, F07.
Exact excerpt: "invalid output or a response taking longer than five seconds uses the documented default"

## Load when
Working on AI prompts, classification, routing, streaming, fallback, token recording or daily limits.

## Skip when
Editing static content or styling that does not affect AI behaviour.

## Steps
1. Read root agent.md and PRD requirements F05–F10.
2. Keep Phase 1 work limited to documentation.
3. Keep total API spending at $0.00 (₹0). Do not activate billing or make chargeable calls.
4. Verify usable free access before live API tests. A model listing alone does not prove availability.
5. Use only `gemini-3.5-flash-lite` in the Gemini adapter and `liquid/lfm-3-1.7b:free` through Liquid alone in the D17 OpenRouter adapter. DeepSeek and its balance remain disabled. Never silently switch models.
6. Obtain the owner's recruiter system prompt and classifier prompt.
7. Obtain the owner's route settings, default route and explanation.
8. Review these against the PRD without writing the owner's assignment explanations or expected test labels.
9. Resolve relevant questions Q02–Q05 and Q09 before implementing dependent behaviour.
10. Keep all classification and generation calls on the server.
11. Accept exactly QUICK_FIX, CV_REWRITE or COVER_LETTER from the classifier.
12. Use the agreed default route for invalid output or a classifier timeout exceeding five seconds.
13. Apply the configured model, temperature and output-token limit for each route.
14. Give both answer models the same owner-written system prompt.
15. Include the current request exactly once, with at most nine preceding conversation messages.
16. Keep the system prompt separate from that conversation-message limit.
17. Never invent qualifications, employment, skills, grades or missing conversation facts.
18. Refuse requests to fabricate experience and explain why in plain English.
19. Stream answers and keep model identity hidden in the product UI.
20. D19 local live chat must fail closed if free access is unavailable. No fallback, paid credits, billing changes or top-ups.
21. Mark incomplete answers clearly. Never silently join unfinished primary output with backup output.
22. Save messages, classifier labels, actual model identity and truthful token usage.
23. Link provider usage to each generation attempt under its request ID. Preserve nulls and explicit zeros. Never add reasoning tokens to reported output or store reasoning content.
24. Enforce three successful assistance requests per user per IST calendar day.
25. Reset the allowance at midnight Asia/Kolkata and show the reset time when blocked.
26. Reserve atomically across devices and chats before generation. Count committed exchanges against the reservation day, including completed clarifications and conversational refusals.
27. Uncommitted or failed attempts count zero. Recover lost acknowledgements without regenerating or charging again.
28. Apply D19 to local text generation. OCR, transcription and classifier accounting remain open.
29. Test default routing, backup failure, missing CV, dishonesty requests, context boundaries and daily limits.
30. Label mock tests clearly. Do not present them as real integration evidence.
31. Restore temporary failure-test changes after testing and report actual results.

## Done checklist
- [ ] Owner-written prompts and routing choices are present.
- [ ] Relevant open decisions are resolved.
- [x] A direct diagnostic verified free-tier access to `gemini-3.5-flash-lite` (HTTP 200 with text).
- [ ] Verify the Gemini adapter and any additional model separately within the $0.00 budget.
- [ ] Classification, timeout and fallback checks pass.
- [ ] Streaming and truthful usage recording work.
- [ ] Daily limits, reset and concurrent-request checks pass.
- [ ] UI hides model identity while stored evidence records it.
- [ ] No test results, labels or token counts are fabricated.

## Short example
Make the classifier return banana in a controlled test. Verify that the configured default route is used, record the observed result and remove the test override.

## Provider status
- The owner approved `@google/genai`, pinned to `3.12.0`. Adapter tests used a mocked transport. Live adapter integration remains unverified.
- `gemini-3.8-flash` remains disabled and unverified after two HTTP 503 responses.
- The owner approved replacing DeepSeek with another free model. Instructor acceptance of the substitution remains pending.
- The owner reported a complete $0.00 Liquid diagnostic with 689 output tokens including 680 reasoning tokens. A separate owner-reported live adapter check succeeded at $0.00 with 520 output tokens including 512 reasoning tokens. Automated orchestration tests use mocks. Broader coaching quality remains unverified.
- Keep D17 price caps at zero, preserve privacy settings and disable automatic retries and fallbacks. D19 permits synthetic text only, including history. Exclude real CVs, personal identifiers and confidential material.
- Owner-executed full suite: `node --env-file=.env --test --test-concurrency=1 tests/*.test.mjs` passed 109 tests with zero failures, cancellations or skips.

## Pending decisions
First-draft CV routing remains a proposal. D19 resolves clarification and refusal counting.
The owner must supply prompts, route choices and the default-route rationale.
