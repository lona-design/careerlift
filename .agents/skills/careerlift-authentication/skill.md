---
name: careerlift-authentication
description: Implement or review CareerLift email-code login, validation, sessions, logout, dashboard guards and authentication rate limits.
---

# CareerLift Authentication

## PRD justification
Source: docs/careerlift-prd-v0.3.md, F03.
Exact excerpt: "dashboard and private data reject unauthenticated access"

## Load when
Working on signup, login codes, sessions, logout, authentication validation or protected routes.

## Skip when
Editing static content or styling that does not affect authentication.

## Steps
1. Read root agent.md and PRD requirements F02–F03.
2. Keep Phase 1 work limited to documentation.
3. Follow the owner-approved Q07 settings in PRD D12 and the matching section in agent.md.
4. Check that the two records agree before implementation. Follow the approved D13 storage rules in the authentication plan.
5. Keep signup, login and code entry on the same Auth page.
6. Trim inputs and lowercase names and emails as required.
7. Validate inputs in the browser and with Zod on every authentication route.
8. Generate six-digit codes on the server using crypto.randomInt.
9. Send codes using the assignment's Nodemailer and Gmail SMTP setup.
10. Enforce code expiry on the server and display a countdown.
11. Use HMAC-SHA-256 code digests and lock the challenge in the verification transaction. Invalidate codes immediately on successful use, replacement or the final allowed incorrect attempt.
12. For code requests and verification, enforce independent email and IP limits on the server. Share counters across signup and login, preserve them on resend and return HTTP 429 with a retry delay when throttled.
13. Store IP identifiers using HMAC SHA-256 rather than raw IP addresses.
14. Generate 32 random bytes per session and store only the SHA-256 digest. Protect the dashboard and private APIs with server-side session checks.
15. Verify ownership before returning any user's private data.
16. Enforce the earlier of idle and absolute expiry. Destroy the server session immediately on logout.
   - Follow D14 for logout. Share 30 requests per IP per rolling 15 minutes across the API and Dashboard Server Action independently of D12. Revoke and clear the cookie even over limit. After success, the throttled API returns 429 with `Retry-After` and the action always redirects to `/auth`. Never signal success on database errors.
17. Send the welcome email without blocking signup.
18. Check labels, keyboard navigation, autofocus and the classroom ARIA requirements.
19. Create migration files only; the owner applies them.
20. Keep credentials, login codes and session tokens out of logs and evidence.
21. Run relevant tests without spending the owner's money.
22. Report actual results and unresolved blockers honestly.

## Done checklist
- [x] Q07 settings are owner-approved and recorded in PRD D12 and agent.md.
- [x] Code expiry, replacement, single use, attempt limits, resend delay and both session timeouts pass tests.
- [x] Invalid and expired codes cannot create sessions.
- [x] Authentication routes validate inputs and enforce rate limits.
- [x] The Dashboard rejects logged-out users.
- [ ] Verify ownership isolation when private chat and media endpoints exist.
- [x] Logout invalidates the session.
- [ ] Required accessibility checks pass.
- [x] Owner-run migrations are verified where needed.
- [x] Prior local authentication tests passed, including concurrency and both logout paths.
- [ ] Review submission evidence for secrets before sharing.

## Short example
When fixing logged-out chat access, inspect the server session check, add the required rejection and verify that the response contains no private chat data.

## Pending decisions
[Phase 3 local functional acceptance passed](../../../docs/audit/phase-3-review.md). The owner reported live code and welcome-email delivery.
The four Q11 classroom ARIA requirements, retention, cleanup, secret rotation, production proxy configuration and Q10 tooling acceptance remain open.
