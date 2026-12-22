# CareerLift authentication plan

D13 approved on 21 December 2026 · ₹0 additional spending · Schema batch only. Migration execution belongs to the owner.

## Task 1 validation update

The owner approved adding Zod as an exact dependency. Zod 4.6.7 now validates request-code and verification JSON and the logout session cookie. Logout needs no body. This covers F03's Zod requirement for all three existing routes. Future authentication routes also require Zod.
For local development, run `npm run dev` and open `http://127.0.0.1:3000`. The loopback proxy authenticates the socket IP for auth requests to Next.js on 127.0.0.1 port 3001. Ctrl+C stops both. Local browser clients share the loopback IP limit.
Keep an independent random 32-byte hex `AUTH_PROXY_KEY` in ignored `.env`. Use the browser origin above for `APP_ORIGIN` or leave it unset in development. Production still requires its own trusted proxy and HTTPS origin. This setup does not connect the Auth form or send codes.

## Approved requirements

[PRD v0.3, D12 and F02–F03](../careerlift-prd-v0.3.md#approved-authentication-settings-q07) and [agent.md](../../agent.md#q07-authentication-settings) agree on Q07.

- Generate six digits server-side with `crypto.randomInt`. Use Nodemailer with Gmail SMTP on port 465. Show an expiry countdown and enforce expiry after 5 minutes on the server. Wait 60 seconds per normalized email before resending.
- Invalidate a code on its fifth incorrect attempt across devices, immediately on successful use or when replaced.
- Per rolling 15 minutes, allow 3 code requests per email and 15 per IP, including resends. Allow 10 verification submissions per email and 50 per IP.
- Share each operation’s limits across signup and login. Check email and IP independently on the server. Preserve counters on resend. Return HTTP 429 with a retry delay when throttled. Store IP identifiers using HMAC-SHA-256.
- End sessions after 30 minutes idle or 8 hours from sign-in, whichever comes first. Logout invalidates the session immediately.
- Trim inputs, lowercase names and emails, and validate every auth route with Zod. Protect Dashboard and private APIs server-side before connecting user data. Check ownership separately. Welcome email must not block signup.

## Logout throttling · D14 approved 22 December 2026

The logout API and Dashboard Server Action share one `AuthRateLimit` key per trusted IP using `LOGOUT`, `IP` and the existing HMAC identifier. Allow 30 requests per IP per rolling 15 minutes independently of D12. Never create a logout email counter.
Over limit, still revoke the session and clear the cookie. After successful revocation the throttled API returns HTTP 429 with `Retry-After`. The action redirects to `/auth` on every successful logout. Database failures must never signal success.

The owner applied the [logout migration](../../prisma/migrations/20261222123304_logout_rate_limit/migration.sql). Both paths lock the same IP row and revoke in one transaction. A full window returns a delay without aborting revocation. The local proxy authenticates the socket IP for auth routes and Dashboard POST requests. Production must overwrite client identity headers on both paths using its own trusted proxy. The two-scope limiter remains exclusive to D12.

## Approved storage · D13

Use the existing local Prisma and PostgreSQL setup. The owner approved these four models and the storage approach. Follow [authentication](../../.agents/skills/careerlift-authentication/skill.md) and [privacy](../../.agents/skills/careerlift-user-data-privacy/skill.md). No chat, media or AI tables are needed.

| Model | Minimum fields and constraints |
|---|---|
| User | Primary ID, unique normalized email, normalized name. Create only after successful signup verification. Login must find an existing user. |
| EmailCodeChallenge | One row per normalized email, unique random challenge ID, signup or login purpose, optional pending signup name, code digest, issued and expiry times, failed attempt count. Replace the ID and digest together. A cleared digest makes the row unusable while preserving the resend timer. |
| Session | Unique token digest as primary key, indexed user ID referencing User, issued time and last activity time. Derive both deadlines from these timestamps. Delete on logout. |
| AuthRateLimit | Unique key on operation, scope (email or IP) and keyed identifier. Keep a bounded list of admitted request timestamps per key for exact rolling windows. No raw IP or email in this table. |

**Secrets.** Use a server-only HMAC-SHA-256 key over the challenge ID, purpose, normalized email and code, encoded unambiguously. A six-digit code has too few possibilities to rely on an unkeyed hash alone. Compare fixed-length digests with a timing-safe comparison. Use a separate key for rate-limit identifiers with distinct email and IP prefixes. See [OWASP on code storage](https://cheatsheetseries.owasp.org/cheatsheets/Multifactor_Authentication_Cheat_Sheet.html#hashing-otps) and [Node crypto](https://nodejs.org/api/crypto.html).

**Sessions.** Generate 32 random bytes per session with Node crypto. Store only a SHA-256 digest in PostgreSQL. Deliver the opaque token only in an HttpOnly, SameSite=Lax cookie, Secure over HTTPS. Never put tokens in browser storage accessible to scripts. Check both deadlines before updating activity, and never recreate a deleted row on refresh. See [OWASP session guidance](https://cheatsheetseries.owasp.org/cheatsheets/Session_Management_Cheat_Sheet.html).

Keep raw codes transient for delivery and checking. Never persist raw codes or tokens in application storage, logs, URLs, analytics or evidence. Disable mail body and cookie logging. Gmail and the recipient’s inbox necessarily receive the emailed code.

## Verification design · transaction locking approved, runtime work pending

1. In a short database transaction, create missing rate rows safely under the unique key. Lock both rows in a consistent order, discard timestamps outside the window and check both limits. If admitted, record the submission against both scopes, including incorrect guesses. Never clear these rows when replacing a challenge.
2. Lock the current challenge for the normalized email using [PostgreSQL row locking](https://www.postgresql.org/docs/17/explicit-locking.html#LOCKING-ROWS). Resends use the same lock and recheck the cooldown. After acquiring it, check the submitted challenge ID, purpose, current time, active digest and attempts. Reject stale IDs without charging the new code’s attempt count.
3. On mismatch, increment the attempt count, clear the digest on failure five and commit the failure state. Returning an error to the browser must not roll back the counters.
4. On a match, clear the digest, resolve the user and insert the session in that same transaction. Only issue the cookie after commit. If session creation fails, roll back the success. A simultaneous verifier waits, then sees the consumed or replaced challenge and cannot create a second session. Keep SMTP outside the transaction.

### Welcome email after signup

After a new signup commits and the session cookie is set, the verification route registers one [Next.js after callback](https://nextjs.org/docs/app/api-reference/functions/after) for the verified address. Login, duplicate signup, failed verification and replay do not schedule mail. The message contains no account details or credentials.

Delivery is best effort. The callback runs in the server process with the existing SMTP timeouts. Shutdown, execution limits or SMTP failures can prevent sending. There is no queue or automatic retry. SMTP acceptance cannot confirm inbox delivery. Failures leave the account and session intact.

## Open decisions and private configuration

- **One-time local recovery, 22 December 2026.** The owner approved restoring the local database configuration and replacing the missing `AUTH_CODE_HMAC_KEY`, `AUTH_RATE_LIMIT_HMAC_KEY` and `AUTH_PROXY_KEY`. Independent replacements were generated privately. Outstanding codes from the previous key are invalid, and prior rate-limit identities cannot be reused. The broader rotation policy remains unresolved.
- **A04 follow-up.** Retention, cleanup and secret rotation remain pending. No scheduled purge, cascading account deletion or key rotation policy is part of this schema. Proposed cleanup clears pending names and digests as soon as invalid, retains issuance time through the cooldown, prunes rate events after 15 minutes and removes expired sessions. Decide cleanup frequency, inactive account retention and key rotation. Expiry must work even if cleanup is delayed.
- **Q06 privacy.** Log and backup retention, physical deletion timing and provider mail retention remain unresolved. Clarify what stays in Gmail’s sent mail. Avoid promising immediate erasure from backups or inboxes.
- **SMTP dependency approval.** The owner approved exact pins for Nodemailer 10.6.10 at runtime and @types/nodemailer 8.0.2 for development. The runtime includes TypeScript declarations.
- **Gmail check.** Keep the six SMTP settings from `.env.example` in ignored `.env`. Use plain addresses and a Google app password. `npm run smtp:check` verifies TLS on port 465 and authenticates without sending mail. Verification succeeded locally. Delivery remains untested. POST `/api/auth/request-code` calls the sender after commit. On failure it clears only the matching digest and preserves both counters and the cooldown. No automatic retry is made.
- **Other server settings.** Reuse `DATABASE_URL`. Proposed secret names are `AUTH_CODE_HMAC_KEY` and `AUTH_RATE_LIMIT_HMAC_KEY`. Keep values private in the ignored environment file, with names and placeholders only in the example. Never share values in chat. No paid mail service or new infrastructure.
- **Q11.** All four classroom ARIA requirements remain pending. Phase 2 remains in progress.

## Schema batch and later checks

The [schema](../../prisma/schema.prisma) supports D12 and D13. The [unapplied initial SQL draft](../../prisma/migrations/20261221173000_auth_storage/migration.sql) assumes an empty application schema. It adds PostgreSQL checks and a non-null event array beyond the Prisma diff. Preserve these if regenerating SQL. The UUID defaults come from Prisma Client. Review it against the intended database before applying. Runtime code must still lock rows, count only timestamps inside the rolling window, enforce both session deadlines and consume codes atomically. Expiry is independent of physical cleanup.

After the owner applies the migration, test with fictional accounts. Verify simultaneous correct submissions produce exactly one session, the fifth failure disables a code, replacement preserves limits, both rolling windows work, and logout and both deadlines block reuse. These tests have not run.
