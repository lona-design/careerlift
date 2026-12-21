# CareerLift PRD debate

Owner: Ananya Bhuyan
Date: 21 December 2026
Input: `docs/careerlift-prd-v0.1.md`
Output: `docs/careerlift-prd-v0.2.md`

This is an AI-simulated review from four perspectives: product manager, skeptical engineer, Indian graduate and AI trust reviewer. It is not a transcript of four real people, an independent multi-agent evaluation or user-research evidence. The graduate perspective is adapted to the instructor-approved Indian audience reported by the owner.

The exact source excerpts below are checked against v0.1. Line numbers refer to that draft. Each disagreement ends with a concrete applied fix or a clearly labelled proposal; a pending owner choice is not recorded as approval.

## R01 — Acceptance conditions cannot be called fully testable yet

Severity: High. Source: v0.1, line 224.

> Every listed feature has a priority and a testable done-when condition; unresolved parameters are identified.

- **Skeptical engineer:** A checklist marked complete contradicts unresolved expiry values, route settings and counting rules. I cannot execute those acceptance checks.
- **Product manager:** The draft includes the required features, but coverage is not readiness. We must stop presenting those two as the same result.
- **AI trust reviewer:** A marked checkbox is a claim. Separate document coverage from verified acceptance and from implementation.

**Fix:** Split the reliability check into feature coverage and an unchecked acceptance-readiness item; explicitly prevent implementation of features whose parameters are unresolved.

**Status:** Applied in v0.2, Layer 3 introduction and final reliability check. Open decisions remain visible.

## R02 — First-draft CV support does not yet fit the routing contract

Severity: High. Source: v0.1, line 90.

> First-draft classification remains open in Q03.

- **Indian graduate perspective:** I may have no CV at all. Asking me to upload one must not trap me when I chose to create my first draft.
- **Skeptical engineer:** The classifier has exactly three allowed labels. The draft cannot introduce an unconfigured fourth path.
- **Product manager:** Keep the approved first-draft feature, distinguish it from an unsupported rewrite request and propose an existing-label mapping.
- **AI trust reviewer:** Gather the person's real facts first. A route label never authorizes invented employment.

**Fix:** Add proposal A08 mapping first-draft CV work to CV_REWRITE. Keep it pending the owner's choice and preserve the owner-authored classifier requirement.

**Status:** Proposal and explicit dependency applied in F05, Q03 and A08; routing choice is not claimed as approved.

## R03 — The daily cap and evidence exercise need a shared definition

Severity: High. Source: v0.1, line 95.

> Server and database enforce three successful assistance requests per user per IST calendar day;

- **Skeptical engineer:** Does a completed refusal or clarification count? Twenty evidence requests also cannot run in one day on the same free account.
- **Indian graduate perspective:** I need to know whether scanning or speaking spends one of my three requests before I try it.
- **Product manager:** Do not quietly disable the cap for the demo. Plan the test schedule and publish the chosen counting rule.
- **AI trust reviewer:** Keep the owner's no-charge-for-failure decision. Do not misclassify an honest refusal as a provider outage.

**Fix:** Add A09 for counting completed clarification/refusal responses, retain Q04 for OCR/transcription, and add an evidence schedule of at least seven IST days for twenty successful requests on one free account.

**Status:** Applied in F10, Q04, A09 and Evidence execution plan. Preprocessing policy and A09 remain open.

## R04 — Context window and token accounting are underspecified

Severity: High. Source: v0.1, line 93.

> only the last 10 messages are sent as conversation history;

- **Skeptical engineer:** Ten previous messages plus a current request gives eleven. Define the boundary and include the current request exactly once.
- **Product manager:** A graduate should not receive invented facts when the old CV falls out of the window.
- **AI trust reviewer:** Provider usage, classifier usage and message-level attribution are different. Never fill unknown usage with invented numbers.

**Fix:** Set the conversation window to the current message plus at most nine previous messages, excluding the system prompt. Preserve the token-accounting question with explicit non-fabrication and non-duplication criteria.

**Status:** Context clarification applied in F08 and Q09. Usage attribution remains a pre-implementation dependency.

## R05 — A partial answer can be mistaken for a finished result

Severity: High. Source: v0.1, line 94.

> Partial-stream behaviour must be resolved in Q05.

- **Indian graduate perspective:** If a cover letter stops halfway, I need to see that it is incomplete before copying it.
- **Skeptical engineer:** Starting the backup in the same text stream could splice two different answers together.
- **AI trust reviewer:** Incomplete output must not look complete or consume the allowance under the owner's confirmed failure rule.

**Fix:** Require incomplete status and prohibit silent concatenation of partial primary text with backup text. Keep exact recovery and save semantics open rather than inventing approval.

**Status:** Applied in F09. Q05 still blocks final streaming/fallback acceptance.

## R06 — Deleting a chat must not leave its CV accessible

Severity: High. Source: v0.1, line 99.

> Handling associated images, logs and backups must be resolved in Q06.

- **Indian graduate perspective:** Deleting my CV conversation should stop the app from serving its photograph too.
- **Skeptical engineer:** That is feasible for app access, but immediate deletion from every backup is a separate promise.
- **AI trust reviewer:** Specify access revocation and distinguish it from physical deletion and provider retention. Do not claim erasure that was not implemented.

**Fix:** Require inaccessible associated CV images through the app and API after successful chat deletion; keep physical deletion, logs and backups as explicit pending retention decisions.

**Status:** Applied in F14; Q06 remains open. No new retention duration is assumed.

## R07 — Proposed evaluation targets can be confused with marks or evidence

Severity: Medium. Source: v0.1, line 30.

> At least 18 of the 20 required routing requests match the owner's labels, fixed before execution.

- **Product manager:** Ninety percent is a useful proposed target, but the assignment does not say it guarantees full marks.
- **AI trust reviewer:** A cleaner rerun cannot overwrite an inconvenient first result. Preserve original labels and observed errors.
- **Indian graduate perspective:** Five participant sessions may improve the product, but should not be described as a compulsory assignment step.

**Fix:** Label the routing number as an internal proposed target and the five-person study as optional enrichment. Add exact evidence columns and preserve original results with separate reruns.

**Status:** Applied in Layer 1 and Evidence execution plan. No observations, participant results or student explanations were written.

## R08 — Input and copy failures need recoverable behaviour

Severity: Medium. Source: v0.1, line 98.

> and sees an actionable message if clipboard access fails.

- **Indian graduate perspective:** An error that only says copying failed leaves me stuck. Let me select the answer and copy it myself.
- **Skeptical engineer:** For images, enforce the size limit on the upload payload after shrinking; the brief's compressed-image requirement otherwise has no purpose.
- **Product manager:** Record that size interpretation explicitly. Keep PDF rejection and do not present an ambiguous instruction as instructor-confirmed.

**Fix:** Specify manual copy with selectable text. Retain the after-shrinking image limit as an explicit reviewed interpretation in A07 and Q08, pending reconciliation.

**Status:** Manual-copy fix applied in F13. A07 records the review recommendation; image-size interpretation remains transparent.

## Ranked fixes

| Rank | Item | Severity | Result |
|---|---|---|---|
| 1 | R01: Acceptance conditions cannot be called fully testable yet | High | Applied in v0.2, Layer 3 introduction and final reliability check. Open decisions remain visible. |
| 2 | R02: First-draft CV support does not yet fit the routing contract | High | Proposal and explicit dependency applied in F05, Q03 and A08; routing choice is not claimed as approved. |
| 3 | R03: The daily cap and evidence exercise need a shared definition | High | Applied in F10, Q04, A09 and Evidence execution plan. Preprocessing policy and A09 remain open. |
| 4 | R04: Context window and token accounting are underspecified | High | Context clarification applied in F08 and Q09. Usage attribution remains a pre-implementation dependency. |
| 5 | R05: A partial answer can be mistaken for a finished result | High | Applied in F09. Q05 still blocks final streaming/fallback acceptance. |
| 6 | R06: Deleting a chat must not leave its CV accessible | High | Applied in F14; Q06 remains open. No new retention duration is assumed. |
| 7 | R07: Proposed evaluation targets can be confused with marks or evidence | Medium | Applied in Layer 1 and Evidence execution plan. No observations, participant results or student explanations were written. |
| 8 | R08: Input and copy failures need recoverable behaviour | Medium | Manual-copy fix applied in F13. A07 records the review recommendation; image-size interpretation remains transparent. |

## Scorecard

These are subjective document-review scores, not instructor marks, software test results or a prediction of the final grade. Scale: 0 = absent, 3 = documented with material gaps, 5 = sufficiently explicit for the relevant next step.

| Area | v0.1 / 5 | v0.2 / 5 | Reason |
|---|---|---|---|
| Assignment coverage | 4 | 4 | Core phases, features and failure cases are present; owner prompts and settings still need completion. |
| Acceptance precision | 2 | 3 | Context, partial output and copy recovery are clearer; auth and routing parameters remain unset. |
| User journey | 3 | 4 | First-draft gap is exposed with a proposed route, and media/copy recovery is clearer. |
| Privacy and factual honesty | 3 | 4 | Media access after deletion and incomplete-answer handling are explicit; retention is still open. |
| Evidence integrity | 3 | 4 | Execution schedule, exact columns and preservation of first runs are explicit. |
| Approval and assumption tracking | 4 | 4 | Existing decisions are preserved; A08 and A09 remain proposals rather than manufactured approvals. |
| Total | 19/30 | 23/30 | Improved planning document; not yet an implementation-ready PRD. |

## Verdict

**Proceed to the agent.md setup questions and context-file work. Do not start implementation yet.** The debate and v0.2 drafting step are complete. Remaining model/routing choices, quota semantics, authentication parameters, retention, partial-stream behaviour, classroom ARIA details and media feasibility must be settled before the relevant build steps. v0.3 follows the required conflict audit, not this debate.

The next step is to generate the agent.md prompt, ask the owner its setup questions, and keep agent.md under 150 lines. Do not silently turn open PRD proposals into agent defaults. Keep the owner's system prompt, classifier prompt, reasons, expected test labels, explanations and observed evidence for the owner to write.

## Change log

The eight ranked fixes above correspond to the Changes from v0.1 table in v0.2. No application code, database schema, dependencies, migrations, repository pushes or real-user tests were created or executed in this step. The original v0.1 is retained as the source for exact quotes; v0.2 is the current draft. Consolidate active versions when the assignment reaches v0.3.
