# CareerLift — Context Conflict Audit

Owner: Ananya Bhuyan
Date: 21 December 2026
Input PRD: v0.2 (historical review). Current PRD: [v0.3](../careerlift-prd-v0.3.md).
Status: Documentation reconciled and checked locally. C02 and C04 remain open.

## Review scope

Reviewed the supplied PRD v0.2, agent.md draft and five skill texts supplied in this conversation.

The screenshot confirms file placement, but does not verify the complete saved contents.

This is a document review, not application testing or a completed local workspace test.

## Ownership table

| Information | Authoritative location |
|---|---|
| Product scope, users, features and acceptance | Current PRD |
| Budget and approved product decisions | Current PRD |
| Agent permissions, workflow and stop rules | agent.md |
| Sensitive-feature procedures | Relevant skill.md |
| Auth limits and default-route rationale | Locations required by the assignment, with matching values |
| Debate and audit findings | docs/audit |
| Actual test observations and explanations | Owner's evidence file |

Skills reference the PRD and agent.md rather than independently changing their rules.

## Ranked findings and fixes

| ID | Severity | Finding | Required fix | Status |
|---|---|---|---|---|
| C01 | High | The PRD still calls the budget unresolved; the owner has confirmed INR 0. | Add the zero-spend decision to v0.3 and remove the outdated budget question. | Verified in D09 and Q02 |
| C02 | High | Gemini and DeepSeek are required, but free access is unverified. Instructor credits are unavailable. | Preserve the requirements and record access as unresolved. Do not assume free availability or silently substitute models. | Open |
| C03 | High | agent.md and the skills reference v0.2. | Update all references when v0.3 becomes active, before removing older active PRDs. | Verified in agent.md and all five skills |
| C04 | High | Authentication, routing, accounting and retention parameters remain open. | Resolve each decision before its dependent implementation. Do not invent approval. | Open |
| C05 | Medium | Detailed agent workflow rules appear in both the PRD and agent.md. | Replace duplicated PRD workflow rules with a reference to agent.md. Retain product requirements in the PRD. | Verified in v0.3, Context ownership and links |
| C06 | Medium | PRD completion wording does not reflect the drafted agent instructions and skills. | Distinguish drafted files, verified placement, content verification and the pending workspace test. | Verified in the updated artifact table and checklists |
| C07 | Medium | A broad requirement to finish every decision can block independent work unnecessarily. | Require context reconciliation before scaffolding, then resolve feature decisions before dependent implementation. | Verified in agent.md Layer 5 |
| C08 | Medium | Multiple PRD versions coexist and no local workspace test identifies the active instructions. | Establish v0.3 as the active PRD and run the actual workspace test with explicit file paths. | Verified in [workspace test](workspace-test.md) |

## Duplications

- Keep agent permissions and workflow rules authoritative in agent.md.
- Skills may repeat essential acceptance limits, but must cite the PRD and stay consistent with it.
- Record the approved budget in the PRD; enforce it through agent.md and applicable skills.
- Preserve the assignment's requirement to record auth limits and the default-route rationale in agent.md.
- Keep the evidence route-settings table consistent with the actual implemented configuration.

## Remaining gaps

| Gap | Resolve before |
|---|---|
| Code expiry, session lifetime, resend delay and auth limits | Authentication implementation |
| Owner-written prompts, model choices, route settings, default and backups | AI routing implementation |
| Verified free provider access or an accepted alternative | Live AI integration and evidence |
| First-draft CV classification | Implementing that routing path |
| OCR/transcription allowance accounting | Implementing those request flows |
| Clarification and refusal accounting | Final daily-limit implementation |
| Partial-stream recovery and token attribution | Streaming and usage persistence |
| Image, audio, log and backup retention | Affected storage and deletion implementation |
| Final interpretation of the 2MB image rule | Upload implementation and tests |
| Browser audio conversion and extra dependencies | Voice implementation |
| Figma type tokens and classroom ARIA requirements | Corresponding design and accessibility checks |
| Actual Git state, package manager and PostgreSQL availability | Scaffold setup. No Git checkout or lockfile here. npm available. PostgreSQL connection unverified. |
| Tooling substitution documentation | Claiming literal compliance with the named assignment tools |

## Bloat review

- Keep the five required skills.
- Do not add generic skills without a PRD justification.
- Keep each skill under 100 lines and agent.md under 150 lines.
- Keep detailed debate history in audit records.
- Do not create empty audit files and label them completed.
- Keep payments, deployment and unrelated Task 2 implementation outside CareerLift.

## Confirmed decisions to preserve

- Owner: Ananya Bhuyan.
- Audience: Indian graduates, primarily fresh graduates.
- MVP language: English.
- First CV drafts use only user-supplied details.
- OCR text and transcripts are editable before explicit submission.
- Chats remain until deletion, with single-chat and all-history deletion.
- Copy text is included; document export is later.
- Three successful assistance requests per day, resetting at midnight Asia/Kolkata.
- Failed responses do not consume allowance.
- Backup generation belongs to the original request.
- Additional owner spending is INR 0.
- API setup is deferred until integration.
- Instructor-provided credits are unavailable.
- Free provider access remains unverified.

## Change log

- Created the ownership table, ranked findings, duplication review and gap list.
- Identified the outdated budget statement and required version-reference updates.
- Preserved owner decisions without treating proposals as approved.
- 21 December 2026 — Verified v0.3 as the only saved PRD, the INR 0 decision, workflow ownership and feature-specific timing. Checked the root instructions and all five existing skill citations against v0.3. No skill edits or file deletions were needed.
- 21 December 2026 — Updated completion wording and saved [local findings](workspace-test.md). No application, migration or provider tests ran. No open decision was approved.

## Verdict

The saved documents pass the requested context checks. See the [workspace test](workspace-test.md) for scaffold setup gaps.

Scaffolding and implementation remain outstanding.

Unverified free API access does not prevent context work, but it blocks unverified live calls.

## Q07 decision update · 21 December 2026

The owner resolved the authentication limits in C04 through [PRD D12](../careerlift-prd-v0.3.md#approved-authentication-settings-q07). The earlier gap list records the original findings. C04 remains open for routing, accounting and retention. C02 remains open.
