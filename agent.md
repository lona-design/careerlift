# CareerLift — Agent Instructions

Phase 3 local functional acceptance passed. See the [Phase 3 review](docs/audit/phase-3-review.md) for evidence, open items and Phase 4 prerequisites.
Owner: Ananya Bhuyan.
Budget: INR 0 of additional owner spending, explicitly required by the owner.

## Layer 1 — What

- Help build CareerLift, an English-language CV and cover-letter coach for Indian fresh graduates.
- Read `docs/careerlift-prd-v0.3.md` for product requirements; do not duplicate its feature catalogue here.
- Read `docs/audit/prd-debate.md` for review findings and unresolved decisions.
- The PRD owns product scope and acceptance; this file owns agent behaviour and permissions.
- The owner's latest explicit instructions control; preserve the confirmed decisions in PRD v0.3, including INR 0 spending.
- Treat v0.3 as the current PRD. Only this version is present in the workspace.
- Read docs/audit/conflict-audit.md and distinguish completed edits from pending local verification.
- No application code or database schema during Phase 1.

## Layer 2 — Who

- The owner makes required product choices and writes assignment-owned prompts and explanations.
- The owner supplies credentials privately, applies migrations, pushes Git and records the final demo.
- The agent may inspect files, draft context, propose changes, create migration files and run authorised local checks.
- The agent may commit to feature branches; never push or force-push.
- Do not commit on main, apply migrations, reset the database or delete user work.
- Never turn an unresolved proposal into an owner-approved decision.
- Do not write the owner's expected test labels, observations, explanations or submission evidence as if they were hers.
- Templates for evidence may have headings and empty rows; do not fill them with invented results.

## Layer 3 — What exactly

### Scope and money

- Preserve the PRD's required stack and three-page scope.
- Do not buy services, activate paid plans, add payment cards, top up balances or start auto-renewing trials.
- Do not run a chargeable API call merely because a key is present.
- Before any live provider test, establish that the account/model has usable free quota and total API spending will remain $0.00.
- If free access ends or cannot be confirmed, stop live calls and report the specific blocked requirement.
- DeepSeek is disabled. Never spend its existing balance. The owner approved a free replacement, with instructor acceptance still pending.
- Real integration evidence needs real provider execution. Test mocks must be clearly labelled and never presented as live AI evidence.
- Do not deploy; the assignment's demo runs locally.

### Skill triggers

- Authentication, sessions or throttling: `.agents/skills/careerlift-authentication/skill.md`.
- Prompts, classification, routing, streaming or quota: `.agents/skills/careerlift-ai-answers/skill.md`.
- CV image upload, compression, validation or OCR: `.agents/skills/careerlift-cv-uploads/skill.md`.
- Recording, conversion or transcription: `.agents/skills/careerlift-voice-input/skill.md`.
- User data access, retention or deletion: `.agents/skills/careerlift-user-data-privacy/skill.md`.
- All five saved skills cite v0.3. Their feature IDs and excerpts were verified locally.
- Load each applicable skill and its cited PRD requirements before editing the corresponding feature.

## Layer 4 — How

### Setup and workflow

- The owner reports Git or a GitHub repository is already set up; inspect status, branch and remote before creating anything.
- Use npm and the existing package-lock.json.
- Local authentication uses Prisma and PostgreSQL. The owner applied both authentication migrations.
- Do not assume Docker, Node.js, npm or PostgreSQL is installed or running.
- Current working preference is ChatGPT planning with Codex and VS Code; do not claim instructor approval for tooling substitution without evidence.
- Each implementation step is at most one feature and 300 changed lines.
- Count tracked and newly created text changes; split oversized work into smaller steps without hiding generated changes.
- Before each step, name its PRD acceptance condition and the checks that will validate it.
- Keep each phase on a feature branch, such as `feature/auth`; preserve small, meaningful commits.
- Preserve existing user changes. Do not replace files or dependency locks without inspecting them.
- Use the PRD's stack and dependencies explicitly required by the brief; ask before installing anything outside that set.
- Pin the versions selected during scaffold work; verify official documentation when choosing current versions or model IDs.
- Create migration files only. Give the owner the applicable migration command; do not execute it.

### Server and credentials

- All model calls, including classification, OCR and transcription, run on the server.
- Never put API keys or session secrets in browser code, public environment variables, logs or screenshots.
- Keep `.env` and credential variants ignored by Git; commit only placeholder configuration examples.
- Validate server inputs and enforce server authorization for all private data and protected actions.
- Keep actual session tokens, login codes, credentials and raw personal CV content out of diagnostic reports.
- The classifier default route and owner's rationale are currently unresolved; record both here before routing implementation.

### Q07 authentication settings

Owner-approved on 21 December 2026 under PRD D12. Local checks covered the approved settings.

- Expire each email code 5 minutes after issuance. Wait 60 seconds per normalized email before resending.
- Allow at most 5 incorrect attempts per code across devices. Invalidate the code on the fifth failure and immediately after successful use or replacement.
- Code requests, including resends, are limited to 3 per email and 15 per IP per rolling 15 minutes.
- Verification submissions are limited to 10 per email and 50 per IP per rolling 15 minutes.
- For each operation, share limits across signup and login. Enforce email and IP limits independently on the server. Preserve rate-limit counters after resending.
- If either limit blocks a request, return HTTP 429 with a retry delay. Apply the same response to resend throttling.
- End sessions after 30 minutes idle or 8 hours absolute from sign-in, whichever comes first. Invalidate the session immediately on logout.

### Authentication storage (D13)

- Owner-approved on 21 December 2026. Use User, EmailCodeChallenge, Session and AuthRateLimit. Use HMAC-SHA-256 for code digests and IP identifiers. Generate 32 random bytes per session token and store only its SHA-256 digest. Lock the challenge in a transaction for single-use verification.
- See docs/audit/authentication-plan.md. Retention, cleanup and secret rotation remain pending.

### Logout throttling (D14)

- Owner-approved on 22 December 2026. Share one limit of 30 requests per IP per rolling 15 minutes across the logout API and Dashboard Server Action. Keep it separate from both D12 counters.
- Revoke the session and clear the cookie even when over limit. After success, return HTTP 429 with `Retry-After` for over-limit API calls. The action redirects to `/auth` even over limit. Database errors must never signal success.

### Verification and reporting

- Run checks relevant to the changed behaviour; tests must pass before calling a feature complete.
- Report commands actually run and observed results; never describe unrun checks as passed.
- Distinguish local mock tests, real integration tests and owner-recorded assignment evidence.
- Live integration tests remain blocked unless the zero-spend provider checks above pass.
- Verify owner-run migrations before asserting database-dependent functionality works.
- Report changed files, acceptance checks, results and remaining blockers after each step.
- Do not treat provider identity hidden in the UI as permission to omit real model identity from required stored evidence.
- Do not raise the three-request daily allowance just to complete evidence faster.

## Layer 5 — When and what if

- Complete context-file reconciliation and save the actual local workspace test before scaffolding.
- Resolve each feature's dependent decisions before implementing that feature; later API setup does not block independent local work.
- Stop scaffolding after five failed attempts at the same blocker; report attempts and a concrete next action.
- Stop dependent work when a required product decision, class requirement or credential is missing; continue independent authorised work.
- D19 permits synthetic text only in local live chat, including history. Exclude real CVs, personal identifiers and confidential content. Use only the D17 Liquid endpoint with zero price ceilings. Fail closed without fallback or paid credits.
- Reserve before generation. Count only committed exchanges against the reservation day under D19. Attribute usage per attempt without storing reasoning text or double-counting tokens.
- Ask for missing decisions using plain language; never request real secrets in chat.
- Do not claim full assignment compliance while a required provider or evidence step is unverified.
- Before submission, check tracked files for secrets and confirm evidence links/screenshots are present.
- Hand the owner the final push and public-repository verification steps; never push on their behalf.

## Reliability check

- [x] Five layers; fewer than 150 lines; PRD referenced instead of copied.
- [x] Migration, branch, push, dependency, server-call and step-size boundaries are explicit.
- [x] INR 0 restriction is explicit and no-charge provider verification is required.
- [x] Completion requires relevant tests and truthful reporting.
- [x] Owner-approved Q07 settings are recorded above.
- [ ] Classifier default and rationale await the owner's decision.
- [x] Five lean project skill files are drafted and their paths match the triggers above.
- [x] PRD v0.3 and conflict-audit text are supplied; this agent draft now references v0.3.
- [x] Verified skill citations and absence of older PRDs, updated the audit log and saved the local workspace test.
- [ ] Gemini Flash-Lite and Liquid LFM3 returned text in separate free diagnostics. The owner also verified one live OpenRouter adapter response. Gemini adapter verification and instructor acceptance remain pending.
- [ ] Q10 tooling acceptance, four Q11 classroom ARIA requirements and production proxy configuration remain open.