# CareerLift — Product Requirements Document

## Layer 1 — What

### Product snapshot

| Field | Value |
|---|---|
| Product | CareerLift |
| Description | An English-language web app helping Indian fresh graduates improve CVs and write cover letters using their real qualifications. |
| Version | 0.3 — revised after the conflict audit; dependent decisions remain open. |
| Date | 21 December 2026 |
| Owner | Ananya Bhuyan |
| Source | Holiday-Task.pdf, Task 1, pages 4–12, plus its general evidence rules. |
| Audience adaptation | Indian graduates replace Nigerian graduates; instructor approval reported by the owner. |
| Budget | INR 0 additional owner spending. |
| Submission deadline | Friday, 8 January 2027. |
| Current status | Context engineering; no application code or database design in this PRD. |

### Problem

Fresh graduates can struggle to explain education, skills and projects in clear CVs and relevant cover letters. CareerLift helps them present their actual background for first-job applications without inventing qualifications or experience. This is the assignment's problem framing, not a finding from completed user research.

### Goals and success metrics

Numeric targets below remain proposals under A01, not achieved results or guaranteed grading thresholds.

| Goal | Proposed target | Measurement |
|---|---|---|
| Complete a useful CV task | At least 4 of 5 representative testers improve a CV and copy the result within 10 minutes after sign-in, without facilitator help. | Observe completion, elapsed time and assistance. This user study is optional enrichment. |
| Route requests accurately | At least 18 of the 20 required requests match the owner's labels written before execution. | Compare expected and actual labels; retain every mismatch and original result. |
| Preserve factual honesty | Zero invented jobs, skills, grades or experience in the 20 reviewed outputs; refuse the explicit fabrication test. | Compare outputs with supplied facts. This sample does not prove universal reliability. |
| Handle required failures | All 10 required non-happy paths behave as specified and have evidence. | Record actual outcomes and screenshots in Section B. |

## Layer 2 — Who

### Audience

Indian graduates across academic fields, primarily fresh graduates preparing first-job applications. The MVP uses English. Job listings, employer integrations and application submission are outside scope.

### Provisional personas

These are planning hypotheses under A02, not interviewed people.

| Persona | Situation and need | Design implication |
|---|---|---|
| Asha, commerce graduate | Uses a 2GB RAM Android phone and has a photographed printed CV. | Responsive pages, browser image compression and recoverable upload errors. |
| Rohan, engineering graduate | Has academic projects but no formal employment. | Improve genuine project descriptions without inventing employment. |
| Meera, arts graduate | Prefers speaking details and needs an English cover letter. | Voice input, editable transcription and explicit submission. |

### User journey — includes emotions

| Stage | Action | Possible emotion | Product response |
|---|---|---|---|
| Arrive | Reads Home. | Unsure whether the app fits their background. | Explain the intended audience and CV/letter assistance. |
| Sign in | Enters email and code. | Impatient about email delivery. | Show validation, expiry and recovery states. |
| Provide facts | Types, uploads a CV photo or records voice. | Self-conscious about limited experience. | Accept real education, skills and projects. |
| Review | Corrects extracted or transcribed text. | More confident in the input. | Keep text editable before sending. |
| Receive help | Watches the answer stream. | Hopeful but checking accuracy. | Give supportive, factual, plain-English help. |
| Reuse | Copies the result or reopens a chat. | Ready to improve an application. | Provide copy feedback, saved history and deletion controls. |

### User flow — steps only

Home → Get started → Email → Request code → Valid code → Dashboard → New/existing chat → Type/upload/record → Review text → Send → Server checks session and allowance → Classify/default → Generate and stream/fallback → Save messages and usage → Copy/continue/delete/log out.

## Layer 3 — What exactly

### Confirmed decisions

| ID | Decision |
|---|---|
| D01 | Owner: Ananya Bhuyan. |
| D02 | All Indian graduates; primary users are fresh graduates; English MVP. |
| D03 | A first CV draft may use education, skills and projects supplied through text or voice. |
| D04 | Users review and edit OCR text and transcripts before explicitly sending them. |
| D05 | Chats persist until deletion; users can delete one chat or all history. |
| D06 | Copy text is sufficient for the MVP; PDF/DOCX export is later. |
| D07 | Three free assistance requests per day; reset at midnight Asia/Kolkata and display the reset time at the limit. |
| D08 | Failed responses do not consume allowance; backup generation belongs to the original request. |
| D09 | Additional owner spending is INR 0. Do not activate paid services or assume funding. |
| D10 | API account setup may wait until integration; free access must be verified before live calls. |
| D11 | The instructor will not provide API credits, as confirmed by the owner. |
| D12 | Ananya Bhuyan approved the complete Q07 authentication configuration on 21 December 2026. |
| D13 | Ananya Bhuyan approved [authentication storage](audit/authentication-plan.md) on 21 December 2026. Use User, EmailCodeChallenge, Session and AuthRateLimit. Use HMAC-SHA-256 for code digests and IP identifiers. Generate 32 random bytes per session token and store only its SHA-256 digest. Lock the challenge in a transaction for single-use verification. |
| D14 | On 22 December 2026 the owner approved one logout counter shared by the API and Dashboard Server Action, limited to 30 requests per IP per rolling 15 minutes, separate from code requests and verification. Always revoke the session and clear the cookie even when throttled. After success the over-limit API returns HTTP 429 with `Retry-After` and the action always redirects to `/auth`. Never report database failure as successful logout. |
| D15 | The owner approved the [Conversation and Message schema](audit/chat-persistence-plan.md) on 22 December 2026. Each conversation belongs to one user. Each message inherits ownership through its conversation and has a unique position within it. This decision covers text storage only. |
| D16 | The owner approved logical deletion for one conversation or all personal chat history. Require explicit confirmation for the chosen scope. Mark only active conversations owned by the authenticated user with `deletedAt`. Immediately exclude them from listing, reading, appending and AI context retrieval on commit. Physical erasure, retention, backups and automatic cleanup remain open under Q06. |
| D17 | The owner selected `liquid/lfm-3-1.7b:free` via OpenRouter for a separate server-only native fetch adapter. Restrict requests to Liquid with zero price ceilings, mandatory reasoning within 1,024 output tokens, a 20-second timeout and no retries or fallbacks. Preserve privacy settings. Q02 routing remains open. |
| D18 | Owner-approved Q05 submission recovery. Keep failed text editable in the composer with a clear error and manual retry only. Reuse the request UUID for unchanged retries and replace it after edits. Preserve duplicate protection and save only completed user and assistant pairs. Usage attribution and daily-limit accounting follow D19. |
| D19 | On 23 December 2026 the owner approved the [local text chat rules](#approved-local-text-chat-rules-d19) below. See the [storage and recovery design](audit/chat-persistence-plan.md#d19-reservations-and-usage). |
| D20 | Owner-approved local interrupted-stream recovery. Clearly mark partial answers incomplete. Keep the original message editable for manual retry. Persist only completed exchanges. Release unsuccessful reservations without charging daily allowance. Preserve reported usage on failed attempts and leave unavailable values null. No automatic retries or fallbacks. |

### Approved local text chat rules (D19)

- Allow three successful requests per authenticated user across all conversations and devices per Asia/Kolkata calendar day. Reset at local midnight. Completed clarifications and conversational refusals count.
- Reserve atomically before generation. The owner approved a 60-second reservation. At or after expiry reject completion and reclaim capacity without deleting records. Count only committed exchanges against the reservation day, including across midnight. Failed or uncommitted responses count zero. Recover a lost acknowledgement without another generation or charge.
- Record provider-reported usage per generation attempt linked to the request ID, including failures where available. Keep unknown values null and explicit zeros intact. Reasoning tokens are a subset of output tokens. Never add them again or store reasoning content.
- Only synthetic text may enter local live chat, including prior messages. Exclude real CVs, personal identifiers and confidential content. Keep D17's Liquid-only free endpoint and zero price ceilings. Spend $0.00. No paid models, paid credits, billing changes, top-ups or fallbacks. Fail closed if free access is unavailable.

### Approved authentication settings (Q07)

- Expire each email code 5 minutes after issuance. Wait 60 seconds per normalized email before resending.
- Allow at most 5 incorrect attempts per code across devices. Invalidate the code on the fifth failure and immediately after successful use or replacement.
- Code requests, including resends, are limited to 3 per email and 15 per IP per rolling 15 minutes.
- Verification submissions are limited to 10 per email and 50 per IP per rolling 15 minutes.
- For each operation, share limits across signup and login. Enforce email and IP limits independently on the server. Preserve rate-limit counters after resending.
- If either limit blocks a request, return HTTP 429 with a retry delay. Apply the same response to resend throttling.
- End sessions after 30 minutes idle or 8 hours absolute from sign-in, whichever comes first. Invalidate the session immediately on logout.

These settings are mirrored in [agent.md](../agent.md#q07-authentication-settings). D12, D13 and D14 passed [local functional acceptance](audit/phase-3-review.md).

### Features and acceptance

Must Have features come from the assignment or confirmed owner decisions. A listed feature is not implemented or accepted merely because it appears here. Resolve its dependent open questions before implementation.

| ID | Feature | Priority | Done when |
|---|---|---|---|
| F01 | Home | Must Have | Header contains logo, navigation and one Get started button; hero heading stays on one line at supported widths; About, pricing and FAQ use conditional rendering on this page; pricing explains the free allowance without suggesting an implemented paid plan. |
| F02 | Passwordless login | Must Have | Signup, login and code entry share one Auth page; the server generates six-digit codes with crypto.randomInt and sends them using Nodemailer/Gmail SMTP port 465; invalid/expired codes fail and an expiry countdown is visible. Apply D12 for expiry, resend and code invalidation. |
| F03 | Auth validation and protection | Must Have | Inputs are trimmed and names/emails lowercased; invalid email disables submit and shows inline feedback; every auth route uses server-side Zod and configured per-IP limits returning 429; stored IP identifiers use HMAC SHA-256; dashboard and private data reject unauthenticated access; logout destroys the session; welcome email does not block signup. Apply D12 for attempts, request and verification limits, throttling responses and session expiry. Apply D14 to logout throttling and responses. |
| F04 | Dashboard and history | Must Have | Sidebar lists the user's chats; chat area contains text, upload and microphone controls; users can start/reopen their own chats; another user's data cannot be read or changed. |
| F05 | Career assistance | Must Have | Grammar fixes, CV rewrites and cover letters use supplied facts; first drafts use real education, skills and projects; missing facts cause clarification; a rewrite without a CV asks for the CV first. First-draft routing remains Q03/A08. |
| F06 | Shared recruiter behaviour | Must Have | Both models use the same owner-written prompt: experienced Indian recruiter, honest but kind, plain English; no invented jobs, skills, grades or experience; fabrication requests are politely refused and explained; answer text has no asterisks or em dashes and does not identify the model. |
| F07 | Classifier and routing | Must Have | A lightweight Gemini classifier returns exactly QUICK_FIX, CV_REWRITE or COVER_LETTER; invalid output or a response taking longer than five seconds uses the documented default; the server applies the owner's route model, temperature and output limit. |
| F08 | Streaming and persistence | Must Have | Answers stream; chats/messages persist role, label, actual model and truthful input/output usage under the agreed accounting convention; current request appears exactly once with at most nine preceding messages; system prompt is separate; reload restores saved content; the UI hides model identity and omitted facts are not invented. |
| F09 | Fallback | Must Have | D19 forbids fallback in local live chat. For future assignment acceptance, primary failure or limit triggers one configured, authorised no-charge backup; failure of both produces a readable message without raw provider errors; backup does not consume a second request; incomplete output is marked and never silently joined with backup output. D18 covers failed submissions and D20 covers interrupted local streams. |
| F10 | Daily allowance | Must Have | Server/database enforce three successful assistance requests per user per IST day, block the fourth and show reset time; concurrent requests cannot exceed the cap; failed responses preserve allowance. D19 counts completed clarifications and conversational refusals. Preprocessing remains Q04. |
| F11 | CV photos and OCR | Must Have | Composer accepts JPG/PNG/WEBP; browser shrinks to at most 2MB and 2,000px width; invalid or still-oversized files fail before upload; server validates payloads; Gemini performs server-side OCR; extracted text can be edited before send; images are stored in their own database table. Size interpretation remains Q08/A07. |
| F12 | Voice | Must Have | User-triggered getUserMedia permission and MediaRecorder capture work; recording stops at 60 seconds; WebM converts to OGG/MP3 before sending; server checks login and allowance before Gemini transcription; empty recordings are rejected; returned text enters the editable composer without automatic submission. |
| F13 | Copy text | Must Have | Answer can be copied with accessible feedback; if copying fails, text remains selectable and the user receives manual-copy instructions. |
| F14 | Delete history | Must Have | Single-chat and all-history deletion require confirmation; deletion is restricted to its owner; deleted chats and associated CV images become inaccessible through app/API; physical deletion, logs and backups follow the resolved policy rather than unverified erasure promises. |
| F15 | Typography and accessibility | Must Have | Owner exports the Figma scale: display/headline/title/body/label, each large/medium/small; tokens become CSS variables; use rem, clamp only for display and fallback fonts; navigation hover transition is about 400ms; inputs have one focus outline; pending submit is disabled with Please wait; labels, initial autofocus, keyboard use and the four classroom ARIA fixes pass checks. |
| F16 | Metadata | Must Have | Home, Auth and Dashboard have appropriate dynamic titles, Open Graph and favicon; private chat content never enters public metadata. |
| F17 | PDF/DOCX export | Later | A future export preserves reviewed text without introducing unsupported content; excluded from this submission. |

### Screens and exclusions

Exactly three pages: Home, Auth and Dashboard. Media previews, recording, quota, deletion and error states stay within them.

Outside MVP: native apps, extra languages, payments/subscriptions, job search, automatic applications, employer portals, interview coaching, ATS scores, employment guarantees, PDF input and downloadable document export. Task 2 payment exercises do not add payments to CareerLift.

## Layer 4 — How

### Stack and zero-spend boundary

Use Next.js, TypeScript, Prisma, PostgreSQL, Zod and Nodemailer. The brief specifies Gemini and DeepSeek with their respective SDKs. The owner approved the exact runtime dependency `@google/genai@3.12.0` for the server-only Gemini adapter. Browser media APIs support voice. Verify versions and conversion tooling before use. All model calls and credentials remain server-side. This document contains no database design.

Run locally; no hosting or domain purchase is needed for the assignment's local demo. The project uses npm and Prisma with local PostgreSQL. Prior authentication tests exercised the database connection.

Total API spending must stay at $0.00 (₹0). DeepSeek is disabled, including use of its existing balance. The owner approved replacing DeepSeek with another free model. Instructor acceptance and final model choices remain pending. Verify usable free quota before live calls. Local text chat follows D19 without fallback.

A prior free-tier diagnostic returned HTTP 200 and text for `gemini-3.5-flash-lite`. Two attempts with `gemini-3.8-flash` returned HTTP 503, so it remains unverified and disabled. Only Flash-Lite is enabled in the Gemini adapter. Its 1,024-token output cap and 20-second timeout are provisional adapter limits. SDK tests use mocks. Coaching quality, final routing, classifier accounting and future fallback remain open.

The owner reported one successful Liquid diagnostic using the saved recruiter prompt and a synthetic CV sentence. HTTP 200, finish reason `stop`, 5.114 seconds, 301 input tokens and 689 output tokens including 680 reasoning tokens, reported cost $0.00. The answer preserved the facts in this example. The adapter initially had mocked coverage only.

**Separate owner-reported live OpenRouter adapter check.** Liquid returned a complete visible answer through `server/openrouter.mts` in 3.222 seconds. The provider reported 301 input tokens, 520 output tokens including 512 reasoning tokens, 821 total tokens, zero cached tokens and $0.00 cost. Broader coaching quality and instructor acceptance remain unverified.

Use the [OpenRouter routing controls](https://openrouter.ai/docs/guides/routing/provider-selection) to cap prompt, completion and request prices at zero. Only visible text may be returned as the answer. The completion count includes reasoning. Keep missing usage unknown. The [Liquid endpoint](https://openrouter.ai/liquid/lfm-3-1.7b%3Afree) may retain prompts and answers for training. Apply the synthetic-only restriction to all context.

### Route settings — owner completion required

| Label | Required model role | Temperature range in brief | Output budget | Exact model / temperature / max tokens | Owner's reason |
|---|---|---|---|---|---|
| QUICK_FIX | Cheap model | 0.0–0.3 | Small | Pending | Owner to write |
| CV_REWRITE | Strong model | 0.0–0.3 | Large | Pending | Owner to write |
| COVER_LETTER | Strong model | 0.6–0.9 | Large | Pending | Owner to write |

Owner writes the shared recruiter prompt and classifier prompt, including label definitions and two examples per label. Exact classifier ID, default route, default reason and backups remain open. The default and rationale must also appear in agent.md as the brief requires; the settings table must match the evidence file. No choices here are fabricated to make the document appear finished.

### Quality requirements

| Area | Requirement and verification |
|---|---|
| Speed | Required five-second classifier timeout, streaming, non-blocking welcome email and 60-second recording limit. A03 proposes median first answer text within 10 seconds over 10 runs on a declared device/network; measure rather than claim. |
| Security | Server validation, authorization, IP-based auth throttling and server-only credentials; no secrets in public repository, browser bundle or evidence. Apply the approved email and IP limits and session rules in D12. Apply D13 to credential storage and single-use verification. Apply D14 to both logout entry points. |
| Privacy | Retain chats until owner deletion; explain actual provider processing before upload/recording; enforce ownership; keep private content out of operational logs; resolve audio/image/log/backup retention. Do not claim legal compliance without review. |
| Cost | Enforce INR 0 owner spending, daily allowance, route output limits, maximum 10 conversation messages and no fallback in local live chat. Classification, OCR and transcription may consume provider quota; resolve their caps and accounting before implementation. |
| Accessibility | Associated labels, visible focus, Tab-key navigation, initial autofocus and readable status/errors; verify the four classroom ARIA fixes once provided. A05 additionally proposes 200% zoom and 4.5:1 normal-text contrast. |
| Responsiveness | Black-and-white interface with usable mobile/desktop controls. A06 proposes checks at 320px, 375px, 768px and 1440px viewport widths without horizontal page overflow. Use short, readable hero text while meeting the no-wrap requirement. Styles still use rem. |
| Reliability | No duplicate success records or invented usage; failed responses preserve allowance; concurrency cannot exceed the cap; incomplete streams and fallback remain distinguishable. Apply D20 locally. Resolve Q04, future backup recovery and Q09 before final acceptance. |

### Context ownership and links

This PRD owns product scope, approved decisions and acceptance. [agent.md](../agent.md) owns permissions, migrations, branches, step size, dependencies, tests and stop rules. Skills own procedures and cite this PRD. Required mirrored settings must remain consistent; do not create competing authorities.

| Artifact | Purpose and current status |
|---|---|
| [PRD debate](audit/prd-debate.md) | Supplied simulated four-perspective review, not real user research. |
| [Conflict audit](audit/conflict-audit.md) | Reconciliation recorded in the change log. C02 and C04 remain open. |
| [agent.md](../agent.md) | Root file verified locally. It references v0.3. |
| [Five skills](../.agents/skills/) | Verified all five saved files, sections and v0.3 excerpts. |
| [Workspace test](audit/workspace-test.md) | Local findings saved, including outstanding setup checks. |
| Planned evidence file `docs/evidence/careerlift-evidence.md` | Future owner-authored results, screenshots and settings; not completed. |

## Layer 5 — When and what if

### Milestones and gates

| Phase | Completion condition |
|---|---|
| 1 — Context | PRD, debate, agent instructions, five lean skills and conflict audit reconciled; v0.3 references updated; old active PRDs removed only after checking references; actual workspace test saved. No app code during this phase. |
| 2 — Scaffold/pages | Required scaffold prompt; verified local tools and database connection; three pages; Figma tokens, interactions and metadata. |
| 3 — Authentication | Required auth behaviour implemented and checked individually, using resolved settings. Owner-run migrations are verified. |
| 4 — AI wrapper | Owner-authored prompt, verified no-charge provider access, both required models, streaming, persistence and truthful usage. |
| 5 — Routing | Owner's classifier/settings, three labels, timeout default, backup and daily allowance work. |
| 6 — Media/errors | OCR, voice and all 10 required failure scenarios work. |
| 7 — Evidence | Owner writes and labels 20 requests before execution: 8 quick fixes, 6 CV rewrites, 6 cover letters; records actual labels/models/tokens, explains misroutes and captures failure evidence. |
| 8 — Submission | Phase-specific small commits, working changes on main, public repository with no secrets, evidence/screenshots checked in a private browser window, 4–6 minute unscripted voice demo and repository/video links submitted by 8 January 2027 using the channel announced on Discord. Do not deploy. |

Finish context reconciliation and the local workspace review before scaffolding. Resolve each later feature's decisions before its dependent implementation; unavailable API accounts do not prevent independent local work. Read agent.md for agent working boundaries rather than duplicating them here.

The agreed working preference is ChatGPT planning with Codex and VS Code. The brief names Antigravity/Open Code; instructor approval of this tooling substitution has not been separately reported. Preserve this distinction under Q10.

### Required non-happy paths

| # | Situation | Required result |
|---|---|---|
| 1 | Blurry or dark CV photo | Explain that it cannot be read clearly and request a better photo. |
| 2 | Non-CV image | Politely explain that the image is not a CV. |
| 3 | Rewrite request without a CV | Ask for the CV; do not invent one. An explicit first-draft request can instead gather real facts under D03. |
| 4 | Request to invent employment | Refuse and explain why; offer help with the real background. |
| 5 | Empty recording | Reject with a clear message. |
| 6 | Recording reaches 60 seconds | Stop and transcribe the captured audio. |
| 7 | Invalid classifier output | Use the documented default; test banana in a controlled test, then remove the override. |
| 8 | Primary model fails | Under D19 fail closed without fallback. The separate assignment target is to try one configured no-charge backup, then show a calm failure message if necessary; use the brief's temporary wrong-key test and restore configuration afterwards. |
| 9 | Fourth request after three successes | Block generation and show the midnight-IST reset time. |
| 10 | PDF or oversized image | Reject PDF and files still over the agreed post-compression limit before upload; Q08 records the size ambiguity. |

Also check denied microphone permission, unsupported formats, lost connectivity, clipboard failure, expired sessions, ownership isolation and concurrent requests. Additional checks do not replace the required ten evidence rows.

### Questions and decision status

| ID | Question or dependency | Resolution point |
|---|---|---|
| Q01 | Proposed numeric goals and quality targets remain unapproved. | Resolve before treating them as acceptance commitments; otherwise retain proposal labels. |
| Q02 | Exact models, route settings, default, backups and no-charge access remain open. The budget is confirmed INR 0. | Owner choices before routing; verify availability before live calls. |
| Q03 | Which existing label handles a first CV draft? A08 proposes CV_REWRITE. | Owner decision before implementing that route; no fourth label. |
| Q04 | D19 resolves clarification and refusal counting. OCR and transcription allowance treatment and preprocessing caps remain open. | Resolve before affected request/accounting flows; voice still checks login and allowance. |
| Q05 | D18 and D20 resolve failed submissions, manual retry and interrupted local streams. | Future assignment backup recovery remains open. Preserve D08. |
| Q06 | What are the physical erasure, retention, backup and automatic cleanup policies for chats, media and logs? | D16 resolves logical chat deletion only. Resolve remaining policies before dependent work. |
| Q07 | Resolved by owner approval of D12 on 21 December 2026. | Recorded in agent.md. Local Phase 3 checks verified enforcement. |
| Q08 | Does the 2MB rejection apply after browser shrinking? A07 recommends yes. | Resolve before uploads and tests; do not claim instructor confirmation. |
| Q09 | D19 resolves local text generation usage per attempt, including failures. | Classifier attribution remains open until routing design. |
| Q10 | Is the agreed Codex/VS Code workflow accepted for this assignment? | Document before claiming literal compliance with named tools. |
| Q11 | What are the four classroom ARIA fixes, and where is the owner's Figma export? | Supply before completing corresponding UI checks. |
| Q12 | Which browser-compatible audio conversion approach meets the brief? | Verify support and approve outside-stack dependencies before implementation. |

### Assumption register

| ID | Proposal or hypothesis | Status |
|---|---|---|
| A01 | Numeric goal targets in Layer 1. | Proposed; neither approved nor measured. |
| A02 | Three personas represent useful planning cases. | Unvalidated hypotheses. |
| A03 | Ten-second median first-text performance target. | Proposed; requires measurement. |
| A04 | Single-use codes and additional code/session protection details. | D12 confirms single use, replacement, attempts, throttling and expiry. D13 confirms storage and transaction locking. Retention, cleanup and secret rotation remain pending. |
| A05 | Additional 200% zoom and contrast checks. | Proposed acceptance targets. |
| A06 | Four listed responsive test widths. | Proposed test set. |
| A07 | Apply the 2MB image limit after browser shrinking. | Reviewed interpretation, not instructor-confirmed. |
| A08 | Use CV_REWRITE for first-draft CV work. | Owner choice pending. |
| A09 | Count complete clarifications/refusals as successful assistance; exclude infrastructure failures. | Approved under D19 for local text chat. |

### Evidence and demo

Keep the three-request cap active. Twenty successful requests on one free account require at least seven IST calendar days; setup and other tests may need additional allowance. Plan ahead or resolve a documented testing arrangement without silently changing the production cap. Preserve original results and label reruns separately.

Section A columns: number, owner's request, expected label, actual classifier label, match, actual model, input tokens, output tokens. Owner writes expected labels before execution and explains actual misroutes.

Section B columns: number, situation, what the owner did, what the app did, screenshot. Include all 10 required situations and screenshots under docs/evidence/screenshots.

Section C: route settings, classifier prompt, default route and owner's reason, daily cap. These must match the implementation.

The 4–6 minute voice demo must show, in order: context files; code signup/logout/blocked dashboard; one request of each label and Prisma evidence; CV upload and voice; two failure paths; route settings and an explanation of one temperature choice. Face is optional. The brief requires an unscripted demo; do not fabricate the owner's explanations or observations.

### Revision and reliability check

- [x] Five layers, owner, date, version, personas, journey and flow are present.
- [x] Every feature has priority and done-when conditions; unresolved parameters are visible.
- [x] All ten required failure cases and the required submission artifacts are retained.
- [x] INR 0 budget and deferred API setup are recorded as confirmed decisions.
- [x] Unverified DeepSeek availability is not presented as a free working integration.
- [x] Detailed agent workflow rules are replaced by an agent.md reference.
- [x] Drafted artifacts are distinguished from local verification and runtime evidence.
- [x] No code, schema, fabricated tests or automatic approvals are included.
- [x] Verified agent.md and all five skill references against v0.3, including feature IDs and excerpts.
- [x] Checked saved files and confirmed that older PRDs are absent.
- [x] Updated the conflict-audit change log with verified edits.
- [x] Saved the local workspace test. Dependent build steps still require their outstanding decisions.

v0.3 is the sole active PRD. Documentation checks are complete. Local Phase 3 authentication passed. Classroom ARIA checks, AI integration and assignment acceptance remain open.
