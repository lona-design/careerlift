# Phase 4 plan for private chat history

**D15 approved on 22 December 2026.** The owner approved the Conversation and Message models below. The owner successfully applied the [chat migration](../../prisma/migrations/20261222230857_chat_storage/migration.sql). A read-only check through the UTC application client confirmed its completed migration record, both tables and the unique message ordering index.

## Current state and evidence

- The [Prisma schema](../../prisma/schema.prisma) now defines both chat models alongside the four authentication models. The [server service](../../server/chat.mts) supports authenticated creation, active listing, reads and separate user and assistant appends. The D19 tables hold requests and per-attempt usage. [Session validation](../../server/auth-session.mts) already returns the authenticated user ID.
- [Context construction](../../server/ai-context.mts) keeps the system prompt separate and identifies messages by ID. The [Gemini adapter](../../server/gemini.mts) returns complete text, requested model, nullable model version and nullable usage fields. Its errors expose a sanitized category.
- **Owner-reported live adapter check.** One attempt with `gemini-3.5-flash-lite` returned `unavailable`. There was no complete response. Token usage is unknown. Live adapter integration remains unverified. The earlier direct access diagnostic and mocked SDK tests do not establish live adapter success.
- API spending must remain **$0.00**. Use mocks only for this work. DeepSeek and its balance are off limits. `gemini-3.8-flash` remains disabled and unverified. Instructor acceptance of the model substitution is pending.

## Approved requirements

Under [PRD v0.3](../careerlift-prd-v0.3.md), the [AI answers skill](../../.agents/skills/careerlift-ai-answers/skill.md) and the [privacy skill](../../.agents/skills/careerlift-user-data-privacy/skill.md):

- **D05, F04 and F14.** Keep chats until the owner deletes them. Only the authenticated owner may list, reopen, change or delete them. Require confirmation for one chat or all history. Deleted chats and associated CV images must be inaccessible through the app and API.
- **F08.** Restore ordered messages on reload. Include the current request exactly once plus at most nine prior messages. Save roles, labels, actual model information and truthful usage under the agreed accounting convention. Hide model identity in the UI.
- **D07, D08 and F10.** The daily cap is three successful requests per user with a midnight Asia/Kolkata reset. Failures preserve allowance and a backup belongs to the original request. The server enforces D19 for text exchanges.

## Implementation status

1. **Schema applied by the owner.** The two D15 tables and ordering index were verified before database tests.
2. **Private server operations implemented.** The server creates and lists active conversations, reads messages and appends individual user or assistant messages through separate functions. D16 adds confirmed logical deletion and protected context reads. The Dashboard lists active chats, opens ordered messages and supports confirmed single deletion through a Server Action. Dashboard sending uses the D20 streaming route. Clear-all controls remain deferred.
3. **D19 migration applied by the owner.** A read-only check confirmed the completed migration, both tables, both slot and request uniqueness indexes and four attempt check constraints.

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

The caller supplies a stable UUID separately from the strict conversation ID and content payload. Reuse the UUID for the same submission. An occupied attempt prevents duplicate generation across sessions. No transaction or row lock spans the provider call. The user message uses this UUID as its primary key. A duplicate or stale submission cannot commit another pair.

- Validate the session on every operation and derive the owner ID exclusively from it. Validate inputs with Zod. Reject client-supplied identity, role, ordering and provider metadata. Fail closed on invalid sessions or database errors.
- Scope every query, including direct message lookups and context reads, to the active conversation and session owner. Give missing, foreign and deleted IDs the same unavailable result. Exclude private content from logs and shared caches.
- Assign a stable current-message UUID before context construction. Read the latest nine preceding messages by descending position, then reverse them. Pass chronological history and the current request to `requestAnswer`. Preserve distinct IDs for repeated text. Never persist the system prompt as a chat turn.
- Check ownership before generation. Release the session and conversation row locks before calling the D17 adapter. Before saving, revalidate the session and lock the active owner-scoped conversation in a short transaction. Check the last position against the context snapshot. Reject stale writes. Allocate consecutive positions and insert the completed pair atomically. A repeated ID must never duplicate a turn.

### D19 reservations and usage

**Approved policy.** See [D19](../careerlift-prd-v0.3.md#approved-local-text-chat-rules-d19). Count only committed exchanges, including completed clarifications and conversational refusals. Reserve across all devices and conversations for the authenticated user. D17 remains Liquid-only with $0.00 ceilings and no fallback. Exclude real CVs, identifiers and confidential information from both new input and history.

**Applied storage.** The [migration](../../prisma/migrations/20261223120000_chat_allowance/migration.sql) compares the existing schema at `7f3830d` with the D19 schema offline. It adds two tables without backfilling old chats. Composite foreign keys bind attempts to requests and requests to the same conversation owner. The additional Conversation index supports that ownership check.

- `ChatRequest.id` is the stable D18 request UUID and eventual user Message ID. Preserve it on unchanged retry. Reject reuse for a different owner or conversation. No draft text goes into accounting.
- Each reservation gets a new `GenerationAttempt.id`. This ID identifies the only attempt allowed to finish that reservation. The SQL partial unique index permits at most one occupied attempt per request across days.
- Count COMMITTED rows by owner and reservation date, including logically deleted chats. RESERVED rows temporarily occupy capacity. Slots 1–3 are unique per owner and IST day. FAILED and EXPIRED rows have null slots and retain any reported usage. No separate mutable counter is needed.
- Record the requested model and nullable actual model, provider, input, output, reasoning, cached and total tokens and USD cost per attempt. Preserve zero and leave unavailable values null, including on failure. Never add reasoning to output, duplicate usage on messages or store reasoning content. Keep provider usage separate from allowance consumption.

**Server allowance enforcement**

1. Authenticate and verify the active owned conversation. Serialize admission on the user row in a short transaction with consistent lock ordering. Before quota checks, recover an existing matching completed exchange by request UUID, conversation and original text, even if full or past midnight. Reject mismatches. Check for outstanding reservations during admission.
2. Use a single database clock reading at millisecond precision for reservation time and its Asia/Kolkata date. Reclaim overdue reservations for this owner, including prior days, and reject a still-pending duplicate without generating again. Atomically allocate a free slot or decline before generation. The service distinguishes the midnight IST reset from temporary occupancy. The Dashboard still needs specific limit feedback before activation. Commit before contacting Liquid.
3. **Owner-approved expiry of 60 seconds** from reservation. Reject completion at the exact deadline. On failure release the slot conditionally by attempt ID. On crash recover lazily at the next admission, marking overdue RESERVED rows EXPIRED and clearing their slots. Never automatically retry.
4. Before completion, revalidate session, ownership, active chat and unchanged message tail. In one transaction insert the message pair and conditionally finalize the exact attempt, keeping its original day and slot. After locking, use fresh database wall time for `finishedAt`. Require RESERVED state, the exact attempt ID bound to this request and time strictly before expiry. Roll back both inserts on zero matches or any failure. SQL also rejects a COMMITTED timestamp at or beyond expiry.
5. A late result cannot claim a replacement attempt. Record any late usage only against its original attempt without changing its terminal state or restoring a slot. After ambiguous commit failure reconcile committed state before releasing anything. Expiry frees capacity only. Q06 retention, erasure, backups and cleanup remain separate.

## Verification scope

[Database tests](../../tests/chat.test.mjs) cover isolated users, session rejection, stable ordering, role injection, duplicate IDs, concurrent appends and verified fixture cleanup. D16 tests cover scoped confirmation, owner isolation, retained rows, repeated operations, blocked context reads and both deletion scopes racing independent writers.

**Automated orchestration checks** use synthetic database fixtures and mocked OpenRouter transport. They cover completed pairs, stale or repeated submissions, rejected sessions, provider failure and deletion during generation. The [owner-reported live Liquid adapter result](../careerlift-prd-v0.3.md) is separate from these tests.

**D18, owner-approved Q05 submission recovery.** Keep a failed draft in the current composer, show an error and allow editing or manual retry. An unchanged retry reuses the UUID. After a lost response the server checks for a matching committed exchange before acknowledging a duplicate. Refresh from owned history on success. Navigation discards unsent local drafts.

### Local synthetic chat safeguards (D19)

Sending defaults off and is unavailable in production. Only after separate owner authorisation and verification of free access, run `CAREERLIFT_DEV_CHAT=enabled npm run dev` for one local session. Stop it and restart normally to disable. Uploads and voice stay off.

Start empty. Before sending, review the draft and recent history and acknowledge that both are fictional. OpenRouter and Liquid may retain the submitted text and use it for training. Never include real CVs, identifying details or confidential material.

The server checks the acknowledged last message under the conversation lock. For nonempty history it requires an exact fingerprint of the outgoing nine-message window from acknowledged exchanges committed by this worker. A restart, cache eviction (256 chats) or unknown history blocks reuse. Start a new chat instead. Review again after each new reply.

Acknowledgement relies on the tester. Checks for @ signs, HTTP links and long number patterns cover the draft and outgoing history, including assistant text. They can flag harmless text and miss names, secrets or disguised identifiers. They cannot prove that text is synthetic.

The Dashboard shows a database snapshot on load, return to the tab, submission and scheduled expiry or midnight refresh. Other devices can change availability between reads. Only a server reservation admits a new request. Unchanged retries can still recover a saved pair after exhaustion.

### Synthetic Dashboard response review

**Owner-reported live result.** Two sends succeeded. The Dashboard showed two requests used and one remaining. Persistence after a browser refresh was not verified in this review.

**Response quality.** The owner reported literal `**`, a needless correction of the valid spelling “organise”, an explanation claiming an article had been removed when it had not, and alternatives implying planning or coordination beyond the supplied facts. These are model-compliance failures. Removing formatting markers would leave factual errors intact.

**Application check.** The [Dashboard prompt regression](../../tests/dashboard-prompt.test.mjs) exercises the streaming route through the OpenRouter adapter with in-memory storage and mocked HTTP. It checks the first request and a follow-up against the [saved recruiter prompt](../prompts/recruiter-system-prompt.txt). The prompt is the first and only system message, with unchanged text. This verifies request construction, without establishing live model quality or how the provider processed the earlier requests.

**Owner-approved, AI-assisted prompt revision.** The owner approved the following AI-assisted addition. It was appended to the saved recruiter prompt with all existing instructions preserved.

> Use plain text only. Do not use Markdown or asterisks. Preserve valid British and Indian English spellings such as ‘organise’. Keep the same level of responsibility in every alternative. If someone helped, do not imply they planned, coordinated or led the work unless they said so. Before explaining an edit, compare the original and revision. Describe only changes you actually made. If the original is correct, say so and label any stylistic suggestion as optional.

**Owner-reported third reply.** After the prompt revision the owner received a third successful synthetic reply and saw 3/3 used. The owner reported that the reply kept the original facts and British spelling but still used Markdown emphasis. There is no live evidence here of a fourth-request rejection or persistence after refresh.

**Formatting regression.** The [synthetic reply fixture](../../tests/fixtures/college-event.mjs) preserves the observed text and line breaks. New assistant messages lose paired emphasis delimiters before storage. The Dashboard renders the saved text directly. User messages and existing records stay unchanged. A mocked generation with isolated local storage verified that the returned, saved and rendered reply matched. This check covers formatting only. It cannot establish factual accuracy or broader coaching quality.

### Interrupted streams (D20)

The owner approved incomplete labels for partial answers, editable original drafts and manual retry only. Save only completed exchanges. Release failed reservations without a daily charge and retain reported usage with unknown fields null. Never automatically retry or fall back.

The server adapter requires both a stop finish and the final stream marker. See the [streaming guide](https://openrouter.ai/docs/api_reference/streaming) and [usage and finish fields](https://openrouter.ai/docs/api_reference/overview).

The server-only `streamMessage` service shares D18–D19 admission and accounting. Each visible fragment is provisional and can contain partial Markdown delimiters. Only a committed result may replace the preview with the full formatted text. A matching retry can recover the saved answer even at the daily limit. A cancellation after database commit cannot undo that exchange.

The Dashboard uses [POST /api/chat/stream](../../app/api/chat/stream/route.ts) with a 64 KiB JSON body limit, session and origin checks and private, non-cacheable newline-delimited JSON. It labels previews incomplete until commitment, then replaces them with the formatted answer and refreshes history and allowance. Navigation and confirmed deletion cancel pending generation. Failed drafts remain editable with D18 manual retry.

An isolated 320px Chrome check through the local development proxy used mocked provider streams and synthetic accounts. It covered keyboard use, interruption, retry, lost-response recovery, conversation switching and deletion. Live streaming remains unverified.

### Broader checks for later batches

- Use two synthetic users and sessions, isolated UUIDs and a mocked provider. Verify owner reload and listing isolation. Attempt foreign reads, context generation, appends, single deletion and bulk deletion. Reject logged-out and expired sessions. Assert no provider invocation on denied reads.
- Check empty, nine-message and longer histories, equal timestamps, repeated text, duplicate IDs, concurrent appends and transaction rollback. Verify no injected role or duplicated current request reaches the mock.
- Check cancellation, confirmed single and all-history deletion, cross-owner isolation and deletion during generation. Verify later reads and writes fail. Add associated-image retrieval checks when media storage exists.
- Database integration tests with mocked generation cover concurrent admissions, midnight rollover, retries, abandoned slots, exact expiry, rollback of both messages and partial, absent and zero usage. Never use real CVs or credentials in test output.
- Clean up only test-owned rows in dependency order even on failure. Verify no synthetic rows remain. Run relevant regressions, typecheck, production build and Git whitespace checks.

## Decisions still open

- **Q02–Q03.** Model choices, routing, first drafts, classifier settings, default and backup choices.
- **Q04 and Q09.** Preprocessing allowance and classifier accounting remain open. D19 settles local text generation.
- **Fallback.** Future assignment backup recovery remains unresolved. D20 governs local streams.
- **Q06.** Physical deletion, media, log and backup retention and cleanup. No retention period or provider erasure guarantee is assumed.
