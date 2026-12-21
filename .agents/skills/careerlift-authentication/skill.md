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
3. Before implementation, resolve Q07: code expiry, session lifetime, resend delay and authentication rate limits.
4. Record the agreed limits in agent.md. Do not silently invent defaults.
5. Keep signup, login and code entry on the same Auth page.
6. Trim inputs and lowercase names and emails as required.
7. Validate inputs in the browser and with Zod on every authentication route.
8. Generate six-digit codes on the server using crypto.randomInt.
9. Send codes using the assignment's Nodemailer and Gmail SMTP setup.
10. Enforce code expiry on the server and display a countdown.
11. Resolve code storage and reuse rules before implementing them.
12. Enforce approved per-IP limits and return 429 when exceeded.
13. Store IP identifiers using HMAC SHA-256 rather than raw IP addresses.
14. Protect the dashboard and private APIs with server-side session checks.
15. Verify ownership before returning any user's private data.
16. Destroy the server session on logout.
17. Send the welcome email without blocking signup.
18. Check labels, keyboard navigation, autofocus and the classroom ARIA requirements.
19. Create migration files only; the owner applies them.
20. Keep credentials, login codes and session tokens out of logs and evidence.
21. Run relevant tests without spending the owner's money.
22. Report actual results and unresolved blockers honestly.

## Done checklist
- [ ] Authentication settings are agreed and recorded.
- [ ] Invalid and expired codes cannot create sessions.
- [ ] Authentication routes validate inputs and enforce rate limits.
- [ ] Logged-out users cannot access private data.
- [ ] Logout invalidates the session.
- [ ] Required accessibility checks pass.
- [ ] Owner-run migrations are verified where needed.
- [ ] Relevant tests pass and no secrets appear in evidence.

## Short example
When fixing logged-out chat access, inspect the server session check, add the required rejection and verify that the response contains no private chat data.

## Pending decisions
Q07 authentication settings, Q11 classroom ARIA details, database setup and email configuration remain unresolved.