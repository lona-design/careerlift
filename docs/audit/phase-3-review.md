# CareerLift Phase 3 authentication review

**Local functional acceptance passed** on `feature/authentication` for [PRD v0.3](../careerlift-prd-v0.3.md) F02, F03 and D12–D14. Both previous implementation gaps are closed. Full assignment acceptance, accessibility compliance and production readiness remain unverified.

## Scope and method

The read-only acceptance review compared the [authentication skill](../../.agents/skills/careerlift-authentication/skill.md), [approved plan](authentication-plan.md), source and test cases with earlier results and owner reports. This documentation closeout records that review. Neither step reran the application suite, sent mail or applied migrations. Earlier audit reports describe their respective phases.

## Source inspection

| Requirement | Finding |
|---|---|
| F02 passwordless flow | [Auth](../../app/auth/auth-preview.tsx) switches between signup, login and code entry. Server-generated six-digit strings preserve leading zeros. [Nodemailer](../../server/smtp.mts) uses Gmail TLS on port 465. |
| F03 validation gap closed | Both forms and both code routes use the same [Zod email schema](../../shared/email.mts). Invalid input disables submission and has linked inline feedback. Server validation remains authoritative. Names and emails are trimmed and lowercased. Logout validates the cookie. |
| D12 challenges | Five-minute expiry, 60-second resend delay and visible countdowns. Replacement, use or the fifth wrong attempt invalidates the code. [Verification](../../server/auth-verification.mts) locks the challenge and commits consumption, account resolution and session creation together. |
| D12 admission | Per rolling 15 minutes, code requests allow 3 per email and 15 per IP, verification 10 and 50 respectively. Signup and login share each operation’s counters. Resending preserves them. Throttled routes return 429 with Retry-After. |
| D13 storage | The [four models](../../prisma/schema.prisma) store HMAC-SHA-256 digests for codes and IP identifiers. Only SHA-256 digests of random 32-byte session tokens enter the database. |
| Sessions and Dashboard | HttpOnly cookies and server checks enforce access. Sessions expire at 30 minutes idle or eight hours absolute, whichever comes first. [Dashboard](../../app/dashboard/page.tsx) redirects invalid sessions and withholds content on database errors. |
| D14 logout gap closed | The [API](../../app/api/auth/logout/route.ts) and [Server Action](../../app/dashboard/actions.ts) share one [locked LOGOUT counter](../../server/auth-rate-limit.mts) per trusted IP, separate from D12. The local proxy strips spoofed headers. Both paths check origin. |
| D14 over limit | Above 30 requests per rolling 15 minutes, [revocation still commits](../../server/auth-logout.mts) and both paths clear the cookie. The API returns 429 with Retry-After. The action redirects to /auth. Database failure never signals success. |
| Welcome email | [Verification route](../../app/api/auth/verify/route.ts) schedules best-effort delivery after a new signup commits. Login, duplicate signup and replay do not trigger it. SMTP failure leaves authentication intact. |

## Previously executed checks

- The last reported suite passed 82 of 82 tests. TypeScript, production build and Git whitespace checks also passed in that implementation batch.
- [Database and route tests](../../tests/auth-rate-limit.test.mjs) covered synthetic cleanup, concurrent requests, retry timing, exact expiry boundaries, replay, rollback and mocked SMTP failures. Earlier timestamp checks covered UTC and Asia/Kolkata.
- [Proxy and Dashboard tests](../../tests/dashboard.test.mjs) exercised both logout paths, spoofed headers, revocation over limit, cookie clearing, no-store responses, database outages and blocked session reuse.
- Earlier browser automation checked signup and login validation, keyboard access, initial focus, visible focus, countdowns and disabled pending controls with “Please wait”. Invalid email submissions produced no API calls. These checks do not establish full accessibility.
- The owner applied both migrations. Prior database tests exercised the initial schema. A previous read-only database check confirmed the D14 migration record, enum and IP-only capacity constraint.

## Owner-reported live checks

The owner confirmed real signup, code delivery, Dashboard access, logout, redirection when logged out, subsequent login and separate welcome-email delivery. These confirmations are distinct from automated checks. Assignment observations and demo evidence remain owner-authored.

## Open items and Phase 4

- The four Q11 classroom ARIA requirements, retention, cleanup, secret rotation, production proxy configuration and Q10 instructor acceptance of the tooling remain unresolved. Check ownership isolation when private data endpoints exist.
- Independent Phase 4 work can begin with server-side interfaces, context limits and clearly labelled mocks. Live calls require verified ₹0 access to Gemini and DeepSeek. Mock results cannot establish provider availability.
- Obtain the owner-written recruiter and classifier prompts, model choices, route settings, default route and rationale, and backup choices before dependent work. First-draft routing remains open (Q02–Q03).
- Resolve allowance accounting for preprocessing, refusals and clarifications (Q04), partial streams, fallback recovery and failed-message storage (Q05), and token attribution including failed calls (Q09) before implementing those behaviours.
