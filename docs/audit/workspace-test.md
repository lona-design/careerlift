# CareerLift workspace test

21 December 2026 · Local documentation and setup review

## What is this project?

CareerLift is an English-language CV and cover-letter coach for Indian fresh graduates. It helps users turn genuine education, skills and projects into a first CV, improve a draft or write a cover letter without inventing experience. Home, Auth and Dashboard are the three pages. Users sign in with an email code, type or review text from a CV photo or voice recording, then explicitly send it. They can copy streamed answers and reopen or delete chats.

The planned stack is Next.js, TypeScript, Prisma and PostgreSQL. A Gemini classifier routes quick fixes, CV rewrites and cover letters. Gemini and DeepSeek are required server-side. Users get three successful requests per IST day. Failures preserve the allowance and a backup belongs to the original request.

## Saved-file checks

I read the root instructions first, then the current PRD, the five skills below, [conflict audit](conflict-audit.md) and [historical debate](prd-debate.md). Paths below are relative to the workspace root.

| File | Logical lines | Result |
|---|---:|---|
| agent.md | 115 | Under 150, five matching skill paths and active v0.3 reference |
| .agents/skills/careerlift-ai-answers/skill.md | 67 | Pass, F07 |
| .agents/skills/careerlift-authentication/skill.md | 56 | Pass, F03 |
| .agents/skills/careerlift-cv-uploads/skill.md | 60 | Pass, F11 |
| .agents/skills/careerlift-user-data-privacy/skill.md | 64 | Pass, F14 |
| .agents/skills/careerlift-voice-input/skill.md | 64 | Pass, F12 |

Python splitlines counted final lines even without a trailing newline. Each skill was under 100 lines and had a name, description, title and seven populated sections covering PRD justification, load and skip conditions, steps, done checklist, short example and pending decisions. Each exact excerpt matched its cited feature row in [docs/careerlift-prd-v0.3.md](../careerlift-prd-v0.3.md).

The file inventory showed only the current PRD. Older versions were already absent. Earlier references in the audits describe historical reviews. The active instructions, skills and PRD contained no earlier version references. D09–D11 preserve ₹0 additional spending, deferred API setup and no instructor credits. Q01–Q12 and A01–A09 remain recorded. No proposal was approved.

I updated completion and setup status in agent.md, the PRD and docs/audit/conflict-audit.md, including its change log. The skills and historical debate needed no edits.

## What is missing before the build?

### Starting the scaffold

The context checks passed. The required Phase 2 scaffold prompt was absent from the reviewed files. This review authorises documentation only. Before creating project files, identify the intended Git checkout and verify its branch and remote. Git status, branch and remote checks all reported that this directory was outside a repository. This says nothing about whether a remote repository exists elsewhere.

Node.js reported v26.13.0 and npm reported 11.20.0. No package manifest or lockfile was present. Recheck the intended checkout before selecting the package manager and pinning compatible versions. npm remains the proposed default.

### Completing scaffold and page setup

The shell could not locate psql, postgres, pg_isready or docker on PATH. PostgreSQL installation and connectivity remain unverified. Phase 2 requires a working database connection. Independent page work can proceed once scaffold prerequisites are met. The Figma type export and four classroom ARIA fixes are needed for the corresponding UI checks (Q11).

### Later features

- Authentication needs code and session lifetimes, resend delay, request and verification limits, code protection rules and email configuration. Record agreed limits in agent.md (Q07).
- AI work needs owner-written prompts, model IDs, route settings, backups, a default and rationale, and first-draft routing (Q02–Q03). Record the default and rationale in agent.md.
- Resolve preprocessing limits, quota treatment of OCR, transcription, clarifications and refusals, interrupted streams, failed-message storage and token attribution (Q04, Q05, Q09).
- Resolve media, log and backup retention, physical deletion, the 2MB image rule and browser audio conversion (Q06, Q08, Q12).
- Numeric targets remain proposals (Q01). Instructor acceptance of Codex and VS Code remains unconfirmed for claims of tool compliance (Q10).

### Live AI integration

Verify usable no-charge Gemini and DeepSeek access, including any backup, before live calls. No instructor credits are available. A free listing alone is insufficient. No alternative provider was selected. This blocks live integration and real provider evidence only. At three successes per day, 20 successful evidence requests on one account require at least seven IST calendar days.

No application tests, database connections, migrations, installations, API calls, deletions, commits or pushes were performed.

## Q07 decision update · 21 December 2026

The owner has since approved Q07. [PRD D12](../careerlift-prd-v0.3.md#approved-authentication-settings-q07) and agent.md record the settings. The Phase 1 findings above remain historical. See the [Phase 2 review](phase-2-review.md) for later checks and outstanding classroom ARIA requirements.
