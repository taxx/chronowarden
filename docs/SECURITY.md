# Security Model

This document describes the security posture of ChronoWarden and the
defences in place across the client, API and deployment. It also records the
hardening applied after the project-wide review.

## Threat model

ChronoWarden is a self-hosted, invite-only, zero-knowledge time tracker. The
primary threats are:

1. **Cross-user data access** — one account reading or modifying another's data.
2. **Unauthorised access** — bypassing authentication/authorisation state.
3. **Credential attacks** — brute force / credential stuffing / user enumeration.
4. **Denial of service** — using expensive endpoints, unbounded caches, streams
   or request bodies to exhaust CPU/memory/DB.
5. **Client-side compromise** — XSS reading the cached DEK from `localStorage`.
6. **Transport/session weaknesses** — cookie theft, stale sessions, CSRF.

The server never sees plaintext: only AES-256-GCM ciphertext and the envelope
metadata it cannot unwrap. See [`ENCRYPTION.md`](ENCRYPTION.md).

## Identity & authorisation

- **Passwords** are hashed with argon2id (19 MiB, 2 iterations) via
  `Bun.password`; length is 10–1024 characters (overlong inputs are rejected
  before the KDF).
- **Sessions** are 256-bit opaque tokens; only their SHA-256 hash is stored.
  The cookie is `httpOnly`, `SameSite=Lax`, `Secure` in production, `path=/`.
  Production uses the `__Host-cw_session` prefix; the legacy `cw_session`
  cookie is still accepted and transparently migrated so deploys do not sign
  users out.
- **Sliding + absolute expiry** — the sliding TTL (`SESSION_TTL_DAYS`, default
  30) is refreshed at most hourly; a hard cap
  (`SESSION_ABSOLUTE_TTL_DAYS`, default 90) bounds a session's total age.
- **Status gate** — `authenticateToken` treats any non-`approved` account as
  unauthenticated, so a disabled/pending user cannot keep using a live session.
  Disabling an account also deletes its sessions immediately.
- **Password change** revokes every other session. **Admin reset** revokes all.
- **Invites** are single-use, email-bound and expire (default 14, max 90 days).
- **Last admin** cannot be demoted or disabled, preventing administrative
  lockout.
- **Origin guard** rejects cookie-authenticated mutations whose `Origin` does
  not match the expected origin (defence-in-depth on top of `SameSite=Lax`).
  Set `PUBLIC_ORIGIN` in production for an exact allowlist; without it the
  same-host fallback is used for zero-config self-hosting/local dev.
- **Data scoping** — every user-data query filters on the authenticated
  `user_id` in the route layer. There is no RLS because the API is the only DB
  client; cross-user access is covered by integration tests.

## Rate limiting & DoS resistance

- **API-level fixed-window limiter** (`src/rate-limit.ts`):
  - login: 50/min per client, plus 10 failed attempts / 15 min per account.
  - password change: 10 attempts / 15 min per account.
  - admin password reset: 20 / 15 min per admin account.
  - registration: 30/min per client.
  - invite validation: 60/min per client.
  - initial setup: 10/min per client.
  - SL proxy: 60/min per client.
- **nginx front door** has coarse `limit_req` zones as a backstop for auth and
  general API traffic.
- **Client IP resolution:** pfSense HAProxy strips client-supplied forwarding
  headers and overwrites `X-Forwarded-For`/`X-Real-IP` from `%[src]`. nginx
  trusts only pfSense (`set_real_ip_from 192.168.1.1`) and forwards a single
  resolved client IP. The API accepts only a single validated IP and falls back
  to a shared `local` bucket for malformed/multi-value headers.
- **Request bodies** are capped at `MAX_BODY_BYTES` (default 8 MiB) both in
  Hono (`bodyLimit`) and `Bun.serve`; nginx also caps at 10 MB.
- **Field lengths** are capped (`encrypted_data`, names, dates, tokens, KDF
  parameters). Dates must be real `YYYY-MM-DD`.
- **Backup import** is capped at 5 000 rows per table and inserts in chunks.
- **SL proxy** bounds its cache (500 entries and 2 MiB total, 30 s TTL), caps
  upstream responses at 1 MiB, rejects redirects, dot-segment/traversal paths
  and control characters, and times out upstream calls after 10 s.
- **SSE streams** are capped at 10 per user and 500 total; a slot is freed as
  soon as the client disconnects (page reload / closed tab).
- **Expired sessions and stale invites** are pruned at startup and hourly.

## Client-side

- The DEK is cached per user in `localStorage` (`cw_dek:<user_id>`) and
  verified against the user's settings/recovery hash before use, so a reload
  does not require the passphrase. A legacy unbound `cw_dek` is migrated when
  it can be proven to belong to the signed-in account. This is a deliberate
  trade-off: **any XSS is equivalent to full data compromise**, so the CSP is
  strict and there is no `dangerouslySetInnerHTML`/`eval` anywhere.
- **CSP** (set by the proxy and exercised by E2E):
  `default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline';
  img-src 'self' data: blob:; font-src 'self' data:; connect-src 'self';
  object-src 'none'; base-uri 'self'; frame-ancestors 'none'; form-action 'self';
  worker-src 'self' blob:; manifest-src 'self'`.
- Other headers: HSTS, `X-Content-Type-Options: nosniff`,
  `Referrer-Policy: strict-origin-when-cross-origin`, `X-Frame-Options: DENY`,
  `Permissions-Policy`.
- The API also sends Hono `secureHeaders` on every response.

## Transport & deployment

- TLS terminates at pfSense HAProxy, which deletes client-supplied forwarding
  headers and overwrites `X-Forwarded-For`/`X-Real-IP` from `%[src]`. nginx
  trusts only pfSense for `realip`, overwrites both headers with the resolved
  client IP, and serves the API/web containers behind it.
- The compose stack publishes only the nginx front door port `8981`; Postgres,
  API and web containers are not exposed on the host.
- `CORS_ORIGIN` may only be a concrete origin; wildcards are rejected.
- Containers should be kept updated and preferably run non-root with a
  read-only root filesystem, `cap_drop: [ALL]` and `no-new-privileges` (see
  hardening backlog below).

## Follow-ups / known gaps

- **Dependency advisories**: production dependencies are clean (`npm audit
  --omit=dev` reports none) and the API (`bun audit`) reports none. The web
  toolchain is current on Vite 8 / Vitest 5 / plugin-react 6 / jsdom 30. The
  remaining advisories are confined to the build-time
  `vite-plugin-pwa` → `workbox-build` transitive chain (deepmerge, ejs, glob,
  minimatch, etc.), which is not shipped in the bundle; clearing them would
  require downgrading `vite-plugin-pwa`, so they are accepted for now.
- **Backups at rest** are unencrypted (`pg_dump` + gzip). They contain emails,
  Argon2 hashes and ciphertext. Restrict host permissions and consider
  encrypting archives.
- **Container hardening backlog (#12):**
  - **12a** — direct LAN access to port `8981` is **accepted / left as is**;
    nginx `realip` trusts only pfSense `192.168.1.1`, so direct LAN clients
    cannot spoof forwarded headers (upstream headers are overwritten with
    `$remote_addr`). TLS/HAProxy bypass exposure is an accepted trade-off.
  - **12b** — runtime hardening: non-root API/backup users, non-root backup
    scheduler, `cap_drop: [ALL]`, `no-new-privileges`, read-only rootfs + tmpfs,
    resource limits and Docker log rotation; Postgres limits first, capability
    and read-only changes tested separately.
  - **12c** — pin base images by digest, automate digest/dependency updates,
    and run image/dependency audits (`docker scout`/`trivy`, `npm audit
    --omit=dev`, `bun audit`) with a monthly + critical-CVE update policy.
  - **12d** — dedicated least-privilege backup DB role, encrypted backup
    archives at rest, `0700` backup directory owned by the backup UID, restore
    drills, and secrets moved out of plain environment variables where
    practical.
- **Audit logging** of failed logins and admin mutations is not yet implemented
  (**13d**); now that real client IPs are available, log outcomes with IP/user
  id but never passwords, tokens or ciphertext.
- **SSE hardening backlog (#13):** remove the `?token=` fallback or gate it
  behind an explicit compatibility flag (**13a**); add a per-IP stream cap /
  handshake rate limit (**13b**). The web client always uses cookies.
- **Unencrypted backups at rest (#13c)** are tracked with **12d**.

## Verification

Security-relevant behaviour is covered by:

- API integration tests (`apps/api/test/integration/api.test.ts`,
  "security hardening" suite): disabled-account access, session revocation,
  absolute expiry, Origin rejection, security headers, field limits, import
  caps, last-admin guard and rate limiting.
- API unit tests for the rate limiter and SSE subscriber bounds.
- Web unit tests for the crypto port and the i18n guard.
- Playwright E2E, including a test that loads the app under the production CSP
  and asserts there are no CSP violations.
