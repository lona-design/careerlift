# CareerLift Phase 2 review

21 December 2026 · `feature/scaffold` · reviewed through `d307b3d`

**In progress. Phase 2 acceptance is pending.** The owner still needs to supply the four classroom ARIA requirements under Q11. All four remain unverified. Record each requirement and its observed result before reconsidering acceptance.

## Evidence and scope

This review compares the saved files with [PRD v0.3](../careerlift-prd-v0.3.md), [agent instructions](../../agent.md) and the [authentication skill](../../.agents/skills/careerlift-authentication/skill.md). The runtime results below come from earlier local checks. This documentation pass did not rerun them or create owner submission evidence. The [workspace test](workspace-test.md) describes the earlier Phase 1 environment.

| Area | Implementation and recorded evidence |
|---|---|
| Scaffold | Next.js 16.5.1 App Router, React 19.3.1 and strict TypeScript 5.9.3. Node 26.13.0 and npm 11.20.0 were used locally. The initial lockfile passed `npm ci`. After adding Prisma, `npm run typecheck`, `npm run build` and `git diff --check` passed. |
| Home · F01 | [Home](../../app/page.tsx) has one Get started link to `/auth`. About, Pricing and FAQ open in place. Pricing explains three daily requests and the midnight IST reset. Chrome checks covered navigation, returning focus after closing a guide and switching between CV and cover-letter examples. |
| Auth · F02–F03 | [Auth](../../app/auth/auth-preview.tsx) switches between signup, login and a six-digit code preview on `/auth`. Checks covered labels, autocomplete, first-field focus, inline errors and returning from the preview. Request and verification stayed disabled even with six digits. No email delivery, expiry countdown, authentication or session handling is connected. |
| Dashboard · F04 | The public [Dashboard preview](../../app/dashboard/page.tsx) has an empty history sidebar, mobile toggle and Home link. Chrome exposed accessible names and explanations for the disabled message, upload, microphone and Send controls. No accounts, saved chats or private content are connected. Require server-side access and ownership checks before connecting data. |
| Typography · F15 | The [Figma export](../careerlift-typography.tokens.json) retained its original checksum. The [converter](../../scripts/typography.mjs) matched both representations of 15 styles and converted sizes and line heights to rem at 16px per rem. Chrome confirmed all 15 [CSS definitions](../../app/typography.css) and actual Lora glyphs for Display and Headline, with Arial for Title, Body and Label. Only display headings use clamp. |
| Metadata · F16 | All three local production routes returned HTTP 200 with distinct page titles and matching Open Graph titles and descriptions. Auth and Dashboard metadata are generic. Each icon link returned the same SVG with HTTP 200 and the CareerLift logo path. Public sharing previews were not tested. |
| Database | Prisma CLI, Client and PostgreSQL adapter 7.10.1 with pg 8.23.1 connected to local PostgreSQL 17. Validation and client generation passed. [The Prisma check](../../scripts/check-db.mjs) returned 1 from a read-only `SELECT 1`. The [schema](../../prisma/schema.prisma) contains no application models. No migration or database push ran. Git ignores the private environment file and generated client. |

## Accessibility and layout · F15, A05 and A06

- Headless Chrome checked all three routes at 320, 375, 768 and 1440 CSS pixels and at native 200% zoom. The 1280px window gave a 640 CSS-pixel viewport at 200%. The final typography pass found no horizontal page overflow and the Home heading stayed on one line.
- Tab, Shift+Tab and Enter checks covered active controls and visible focus. Fixes included returning focus to the guide trigger and making the Get started outline visible. Home navigation declares a 400ms hover transition.
- The earlier contrast pass measured primary text at 18.88:1, secondary text at 9.15:1, muted text at 7.46:1, revised control borders at 4.48:1 and focus outlines against white at 18.88:1.
- A05 and A06 remain proposed quality targets. These checks do not establish classroom ARIA compliance. Screen-reader, physical-device and cross-browser testing remain unverified. The disabled “Please wait” state still needs a real pending submission to test.

## Q07 · Recommended configuration for owner review

**Proposal only.** No values are approved or implemented. Q07 and the related A04 proposal remain open. If approved, record the agreed settings in `agent.md` before Phase 3 implementation. Resolve code storage and private email configuration separately.

| Setting | Proposed rule | Reason |
|---|---|---|
| Code expiry | Expire five minutes after server issuance. Show the remaining time on Auth and reject expired codes on the server. | Gives time to open an inbox while limiting how long a copied code works. |
| Resend delay | Wait 60 seconds per normalized email address after issuance, across devices and IPs. | Allows for delayed mail and limits repeated sends. |
| Incorrect attempts | Invalidate that code on the fifth incorrect guess across all devices. A new code is then required, subject to the existing limits. | Allows for typing mistakes and puts a firm cap on guessing one code. |
| Request code | Allow 3 requests per email and 15 per IP in a rolling 15-minute window, including resends. | Protects an individual inbox and limits bulk sending while allowing several users on a shared network. |
| Verify code | Allow 10 submissions per email and 50 per IP in a rolling 15-minute window. Count every submission across replacement codes. | A resend cannot restart the overall guessing allowance. The higher IP limit accommodates shared networks. |
| Session lifetime | End the server session after 30 minutes of inactivity or 8 hours from sign-in, whichever comes first. Logout ends it immediately. | Reduces exposure on unattended devices while allowing a working session. |
| Use and replacement | Keep only the newest code valid for an email. Revoke the previous code when issuing a replacement. Consume a matching code in the same database operation that checks it, so only one concurrent request can succeed. | Prevents reuse and makes it clear which email to use. |

For each operation, share counters across signup and login. Trim and lowercase email addresses. Check email and IP limits independently on the server and block when either is exhausted. Keep the counters through resends. Apply F03’s HMAC-SHA-256 protection to stored IP identifiers. Return HTTP 429 with a retry delay for throttled requests without revealing whether the email is registered.

The numbers are CareerLift recommendations for the local assignment. [OWASP’s code guidance](https://cheatsheetseries.owasp.org/cheatsheets/Multifactor_Authentication_Cheat_Sheet.html) supports short-lived, single-use codes and replacement on resend. Its [authentication guidance](https://cheatsheetseries.owasp.org/cheatsheets/Authentication_Cheat_Sheet.html) supports account-level limits, and its [session guidance](https://cheatsheetseries.owasp.org/cheatsheets/Session_Management_Cheat_Sheet.html) covers server-enforced idle and absolute expiry.

## Q07 decision update · 21 December 2026

Ananya Bhuyan approved the complete Q07 configuration proposed above. The earlier proposal status records the review before her decision. [PRD D12](../careerlift-prd-v0.3.md#approved-authentication-settings-q07) and [agent.md](../../agent.md#q07-authentication-settings) now record the agreed settings. Q07 is resolved. Code storage, email configuration and Phase 3 implementation and tests are pending.

Phase 2 remains in progress. All four Q11 classroom ARIA requirements are still pending.

## D13 update · 21 December 2026

The owner subsequently approved the [authentication storage plan](authentication-plan.md) and transaction locking. Retention, cleanup and secret rotation remain pending. This decision leaves all four classroom ARIA requirements open.
