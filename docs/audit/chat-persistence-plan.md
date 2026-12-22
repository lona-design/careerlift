# Phase 4 plan for private chat history

**D15 approved on 22 December 2026.** The owner approved the Conversation and Message models below. The [SQL draft](../../prisma/migrations/20261222230857_chat_storage/migration.sql) is unapplied. The owner reviews and applies it. Verify ownership and ordering with synthetic data before connecting a chat route or enabling the Dashboard.

## Current state and evidence

- The [Prisma schema](../../prisma/schema.prisma) now defines both chat models alongside the four authentication models. Runtime access checks and usage storage remain pending. [Session validation](../../server/auth-session.mts) already returns the authenticated user ID.
- [Context construction](../../server/ai-context.mts) keeps the system prompt separate and identifies messages by ID. The [Gemini adapter](../../server/gemini.mts) returns complete text, requested model, nullable model version and nullable usage fields. Its errors expose a sanitized category.
- **Owner-reported live adapter check.** One attempt with `gemini-3.5-flash-lite` returned `unavailable`. There was no complete response. Token usage is unknown. Live adapter integration remains unverified. The earlier direct access diagnostic and mocked SDK tests do not establish live adapter success.
- API spending must remain **$0.00**. Use mocks only for this work. DeepSeek and its balance are off limits. `gemini-3.8-flash` remains disabled and unverified. Instructor acceptance of the model substitution is pending.

## Approved requirements

Under [PRD v0.3](../careerlift-prd-v0.3.md), the [AI answers skill](../../.agents/skills/careerlift-ai-answers/skill.md) and the [privacy skill](../../.agents/skills/careerlift-user-data-privacy/skill.md):

- **D05, F04 and F14.** Keep chats until the owner deletes them. Only the authenticated owner may list, reopen, change or delete them. Require confirmation for one chat or all history. Deleted chats and associated CV images must be inaccessible through the app and API.
- **F08.** Restore ordered messages on reload. Include the current request exactly once plus at most nine prior messages. Save roles, labels, actual model information and truthful usage under the agreed accounting convention. Hide model identity in the UI.
- **D07, D08 and F10.** The daily cap is three successful requests per user with a midnight Asia/Kolkata reset. Failures preserve allowance and a backup belongs to the original request. This plan does not implement accounting.

## Proposed implementation sequence

Keep each step within the 300-line limit. The first step is the smallest independent batch.

1. **Schema and offline draft only.** Add the relations below. Format and validate Prisma, generate the client and inspect the SQL diff. Preserve existing authentication records and constraints. The owner reviews and applies the migration. Verify its presence before database tests.
2. **Private server operations and tests.** After migration, implement owner-scoped create, list, read, append and confirmed access removal for text chats. Exercise completed exchanges with a mock provider. Keep routes, UI, media, live generation and usage writes outside this step.
3. **Usage storage after Q09.** Review the agreed attribution scheme before adding any dependent columns or migration. Test round trips with mocked metadata. Defer streaming recovery and physical deletion to their respective decisions.

| Approved model (D15) | Fields and safeguards |
|---|---|
| Conversation | Server-generated UUID, required owner ID referencing User, creation time and nullable deletion marker. Index owner, deletion marker, creation time and ID for stable listing. |
| Message | Server-generated UUID, required conversation ID, integer position, user or assistant role, text and creation time. Enforce unique (conversation ID, position). Inherit ownership through the conversation. |

The draft uses the schema at the latest authentication migration commit `ef28cec` as its offline baseline. Prisma supplies UUID defaults. Both foreign keys restrict parent deletion and cascade key updates. The nullable `deletedAt` marker sets no retention period. A unique position prevents collisions within a conversation. The server must still allocate positions and authorize each operation.

### Proposed server access and ordering

- Validate the session on every operation and derive the owner ID exclusively from it. Validate inputs with Zod. Reject client-supplied identity, role, ordering and provider metadata. Fail closed on invalid sessions or database errors.
- Scope every query, including direct message lookups and context reads, to the active conversation and session owner. Give missing, foreign and deleted IDs the same unavailable result. Exclude private content from logs and shared caches.
- Assign a stable current-message UUID before context construction. Read the latest nine preceding messages by descending position, then reverse them. Pass chronological history and the current request to `requestAnswer`. Preserve distinct IDs for repeated text. Never persist the system prompt as a chat turn.
- Check ownership before generation. Hold no database lock during the mock call. Before saving, revalidate the session and lock the active owner-scoped conversation in a short transaction. Check the last position against the context snapshot. Reject stale writes. Allocate consecutive positions and insert the completed pair atomically. A repeated ID must never duplicate a turn.
- Require explicit confirmation for the selected deletion scope. Mark only the authenticated owner's selected active row or all their active rows as deleted. Check affected rows and prevent later reads or appends, including late provider results. This marker controls access only. Physical erasure remains open under Q06.

### Proposed metadata handling after Q09

Preserve the actual classifier label when supplied. Keep `requestedModel` distinct from provider-reported `modelVersion`. Keep an absent version unknown. Store reported `promptTokens`, `candidateTokens`, `thinkingTokens`, `cachedTokens` and `totalTokens` as nullable nonnegative integers. Preserve explicit zero and store missing counts as null. Never infer totals or duplicate the same usage on multiple rows. Q09 determines where these records belong.

## Planned checks, not executed

- Use two synthetic users and sessions, isolated UUIDs and a mocked provider. Verify owner reload and listing isolation. Attempt foreign reads, context generation, appends, single deletion and bulk deletion. Reject logged-out and expired sessions. Assert no provider invocation on denied reads.
- Check empty, nine-message and longer histories, equal timestamps, repeated text, duplicate IDs, concurrent appends and transaction rollback. Verify no injected role or duplicated current request reaches the mock.
- Check cancellation, confirmed single and all-history deletion, cross-owner isolation and deletion during generation. Verify later reads and writes fail. Add associated-image retrieval checks when media storage exists.
- After Q09, verify complete, partial and absent usage metadata, explicit zeros and differing requested and reported model IDs. Never use real CVs or credentials in test output.
- Clean up only test-owned rows in dependency order even on failure. Verify no synthetic rows remain. Run relevant regressions, typecheck, production build and Git whitespace checks.

## Decisions still open

- **Q02–Q03.** Model choices, routing, first drafts, classifier settings, default and backup choices.
- **Q04 and Q09.** Allowance treatment of preprocessing, clarifications and refusals, and token attribution across messages, classifier calls and failed attempts.
- **Q05.** Interrupted streams, recovery, fallback and failed-message persistence.
- **Q06.** Physical deletion, media, log and backup retention and cleanup. No retention period or provider erasure guarantee is assumed.
