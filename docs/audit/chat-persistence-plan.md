# Phase 4 plan for private chat history

**D15 approved on 22 December 2026.** The owner approved the Conversation and Message models below. The owner successfully applied the [chat migration](../../prisma/migrations/20261222230857_chat_storage/migration.sql). A read-only check through the UTC application client confirmed its completed migration record, both tables and the unique message ordering index.

## Current state and evidence

- The [Prisma schema](../../prisma/schema.prisma) now defines both chat models alongside the four authentication models. The [server service](../../server/chat.mts) supports authenticated creation, active listing, reads and separate user and assistant appends. Usage storage remains pending. [Session validation](../../server/auth-session.mts) already returns the authenticated user ID.
- [Context construction](../../server/ai-context.mts) keeps the system prompt separate and identifies messages by ID. The [Gemini adapter](../../server/gemini.mts) returns complete text, requested model, nullable model version and nullable usage fields. Its errors expose a sanitized category.
- **Owner-reported live adapter check.** One attempt with `gemini-3.5-flash-lite` returned `unavailable`. There was no complete response. Token usage is unknown. Live adapter integration remains unverified. The earlier direct access diagnostic and mocked SDK tests do not establish live adapter success.
- API spending must remain **$0.00**. Use mocks only for this work. DeepSeek and its balance are off limits. `gemini-3.8-flash` remains disabled and unverified. Instructor acceptance of the model substitution is pending.

## Approved requirements

Under [PRD v0.3](../careerlift-prd-v0.3.md), the [AI answers skill](../../.agents/skills/careerlift-ai-answers/skill.md) and the [privacy skill](../../.agents/skills/careerlift-user-data-privacy/skill.md):

- **D05, F04 and F14.** Keep chats until the owner deletes them. Only the authenticated owner may list, reopen, change or delete them. Require confirmation for one chat or all history. Deleted chats and associated CV images must be inaccessible through the app and API.
- **F08.** Restore ordered messages on reload. Include the current request exactly once plus at most nine prior messages. Save roles, labels, actual model information and truthful usage under the agreed accounting convention. Hide model identity in the UI.
- **D07, D08 and F10.** The daily cap is three successful requests per user with a midnight Asia/Kolkata reset. Failures preserve allowance and a backup belongs to the original request. This plan does not implement accounting.

## Implementation status

1. **Schema applied by the owner.** The two D15 tables and ordering index were verified before database tests.
2. **Private server operations implemented.** The server creates and lists active conversations, reads messages and appends individual user or assistant messages through separate functions. D16 adds confirmed logical deletion and protected context reads. The Dashboard lists active chats, opens ordered messages and supports confirmed single deletion through a Server Action. The server now saves successful text exchanges through `sendMessage`. Dashboard sending uses the D18 Server Action. Clear-all controls remain deferred.
3. **Usage storage after Q09.** Review the agreed attribution scheme before adding any dependent columns or migration. Test round trips with mocked metadata. Defer streaming recovery and physical deletion to their respective decisions.

| Approved model (D15) | Fields and safeguards |
|---|---|
| Conversation | Server-generated UUID, required owner ID referencing User, creation time and nullable deletion marker. Index owner, deletion marker, creation time and ID for stable listing. |
| Message | Server-generated UUID, required conversation ID, integer position, user or assistant role, text and creation time. Enforce unique (conversation ID, position). Inherit ownership through the conversation. |

The migration used the schema at the latest authentication migration commit `ef28cec` as its offline baseline. Prisma supplies UUID defaults. Both foreign keys restrict parent deletion and cascade key updates. The nullable `deletedAt` marker sets no retention period. A unique position prevents collisions within a conversation. The server validates the session within each transaction. Lists sort by creation time then UUID, both descending. Appends lock the active conversation and assign positions starting at 1.

### Owner-approved logical deletion (D16)

- `deleteConversation` requires `{ scope: "conversation", conversationId, confirmed: true }`. It locks the active owned row like an append. Missing, foreign and previously deleted IDs give the same unavailable error.
- `clearConversationHistory` requires `{ scope: "history", confirmed: true }`. One update locks and marks only the session owner's active conversations. Repeating it on empty history succeeds without changing prior timestamps. Both operations reject extra fields.
- After commit, active lists exclude marked chats. Reads, context retrieval and both append paths reject them. An append that obtains the lock first can finish before deletion. Its message then becomes inaccessible along with earlier messages. Rows remain stored. Q06 still governs physical erasure, retention, backups and automatic cleanup.
- `readConversationContext` returns up to nine prior messages in chronological order before the current request is appended. Future generation must use this protected read and recheck access when saving.

### Server access and exchange ordering

The caller supplies a stable UUID separately from the strict conversation ID and content payload. Reuse the UUID for the same submission. A dedicated PostgreSQL connection holds a session advisory lock for this UUID until completion. No transaction or row lock spans the provider call. The user message uses this UUID as its primary key. A duplicate or stale submission cannot commit another pair. This arrangement requires a direct or session-pooled database connection.

- Validate the session on every operation and derive the owner ID exclusively from it. Validate inputs with Zod. Reject client-supplied identity, role, ordering and provider metadata. Fail closed on invalid sessions or database errors.
- Scope every query, including direct message lookups and context reads, to the active conversation and session owner. Give missing, foreign and deleted IDs the same unavailable result. Exclude private content from logs and shared caches.
- Assign a stable current-message UUID before context construction. Read the latest nine preceding messages by descending position, then reverse them. Pass chronological history and the current request to `requestAnswer`. Preserve distinct IDs for repeated text. Never persist the system prompt as a chat turn.
- Check ownership before generation. Release the session and conversation row locks before calling the D17 adapter. Before saving, revalidate the session and lock the active owner-scoped conversation in a short transaction. Check the last position against the context snapshot. Reject stale writes. Allocate consecutive positions and insert the completed pair atomically. A repeated ID must never duplicate a turn.

### Proposed metadata handling after Q09

Preserve the actual classifier label when supplied. Keep `requestedModel` distinct from provider-reported `modelVersion`. Keep an absent version unknown. Store reported `promptTokens`, `candidateTokens`, `thinkingTokens`, `cachedTokens` and `totalTokens` as nullable nonnegative integers. Preserve explicit zero and store missing counts as null. Never infer totals or duplicate the same usage on multiple rows. Q09 determines where these records belong.

## Verification scope

[Database tests](../../tests/chat.test.mjs) cover isolated users, session rejection, stable ordering, role injection, duplicate IDs, concurrent appends and verified fixture cleanup. D16 tests cover scoped confirmation, owner isolation, retained rows, repeated operations, blocked context reads and both deletion scopes racing independent writers.

**Automated orchestration checks** use synthetic database fixtures and mocked OpenRouter transport. They cover completed pairs, stale or repeated submissions, rejected sessions, provider failure and deletion during generation. The [owner-reported live Liquid adapter result](../careerlift-prd-v0.3.md) is separate from these tests.

**D18, owner-approved Q05 submission recovery.** Keep a failed draft in the current composer, show an error and allow editing or manual retry. An unchanged retry reuses the UUID. After a lost response the server checks for a matching committed exchange before acknowledging a duplicate. Refresh from owned history on success. Navigation discards unsent local drafts.

Sending defaults off. Only the server in development with `CAREERLIFT_DEV_CHAT=enabled` accepts submissions. Keep live generation disabled pending provider privacy and daily-limit decisions. Test with mocked generation only.

### Broader checks for later batches

- Use two synthetic users and sessions, isolated UUIDs and a mocked provider. Verify owner reload and listing isolation. Attempt foreign reads, context generation, appends, single deletion and bulk deletion. Reject logged-out and expired sessions. Assert no provider invocation on denied reads.
- Check empty, nine-message and longer histories, equal timestamps, repeated text, duplicate IDs, concurrent appends and transaction rollback. Verify no injected role or duplicated current request reaches the mock.
- Check cancellation, confirmed single and all-history deletion, cross-owner isolation and deletion during generation. Verify later reads and writes fail. Add associated-image retrieval checks when media storage exists.
- After Q09, verify complete, partial and absent usage metadata, explicit zeros and differing requested and reported model IDs. Never use real CVs or credentials in test output.
- Clean up only test-owned rows in dependency order even on failure. Verify no synthetic rows remain. Run relevant regressions, typecheck, production build and Git whitespace checks.

## Decisions still open

- **Q02–Q03.** Model choices, routing, first drafts, classifier settings, default and backup choices.
- **Q04 and Q09.** Allowance treatment of preprocessing, clarifications and refusals, and token attribution across messages, classifier calls and failed attempts.
- **Streaming.** Interrupted streams and fallback recovery remain unresolved.
- **Q06.** Physical deletion, media, log and backup retention and cleanup. No retention period or provider erasure guarantee is assumed.
