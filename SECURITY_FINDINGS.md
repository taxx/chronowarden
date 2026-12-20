# Security Review — Findings & Remediation Tracker

Reviewed main at `45e5ec4`. This file tracks the review findings and their fix
status. Update the **Status** column/notes as work lands.

Status legend: **Fixed** (implemented + tested), **In progress**, **Open**,
**Accepted / follow-up**.

| # | Severity | Finding | Status | Notes |
|---|----------|---------|--------|-------|
| 1 | High | Cached DEK was unbound to the account, not verified against the user's settings, and survived session loss / another user signing in on the same browser. | **Fixed** | Cache is now per user (`cw_dek:<user_id>`), verified against the user's encrypted settings or recovery hash before use, stale/cross-account keys are dropped, other accounts' keys are cleared on login, and all DEK cache is cleared on logout, backup restore and 401 bootstrap. Legacy unbound `cw_dek` is migrated transparently when it can be proven to belong to the signed-in user (so reloads after upgrade do not ask for the passphrase again). Tests: `apps/web/src/state/auth.test.ts`. |
| 2 | High | Rate limits key on the left-most `X-Forwarded-For`, which clients can spoof behind an appending proxy; nginx `limit_req` sees HAProxy's address rather than the real client. | **Fixed** | pfSense HAProxy frontend now deletes client-supplied `X-Forwarded-For`/`X-Real-IP`/`Forwarded` and sets them from `%[src]` (verified: spoofed header ignored, single real IP delivered). nginx trusts only pfSense (`set_real_ip_from 192.168.1.1; real_ip_header X-Forwarded-For; real_ip_recursive on;`) and overwrites both `X-Real-IP` and `X-Forwarded-For` with the resolved `$remote_addr`. API `clientKey()` accepts only a single validated IP from `X-Real-IP` (or a single-IP XFF fallback) and otherwise shares a `local` bucket. nginx `limit_req` is now per real client. Tests: `apps/api/test/unit/rate-limit.test.ts`, `apps/api/test/integration/api.test.ts`. |
| 3 | High | Encryption passphrase only requires 8 characters; DB/backup compromise allows offline guessing of weak passphrases. | **Open** | Consider stronger minimum/entropy guidance or a passphrase strength meter; envelope KDF upgrade needs a versioned format for old-client compatibility. |
| 4 | High | No maximum password length (Argon2 amplification via up to 8 MiB bodies) and expensive `/me/password` + admin reset endpoints lacked rate limits. | **Fixed** | Added `MAX_PASSWORD_LENGTH = 1024` and length checks before every KDF call (login, password change, new password validation). Added per-account rate limits for `/me/password` (10 failures / 15 min) and admin password resets (20 / 15 min). Login short-circuits overlong passwords before Argon2. Tests: `apps/api/test/unit/password.test.ts`, `apps/api/test/integration/api.test.ts`. |
| 5 | Medium | AES-GCM ciphertext has no AAD binding to user/table/row/date, so a malicious server can swap/replay rows or roll back data without detection. | **Open** | Requires a versioned ciphertext format (`v2:` with AAD) while keeping legacy payloads readable. |
| 6 | Medium | SL proxy followed redirects (risk of forwarding `X-Api-Key` cross-origin), accepted dot-segment paths, cached arbitrary-sized `/v2/` responses with only an entry-count cap, and read unbounded bodies. | **Fixed** | `fetchSl` now uses `redirect: 'manual'` and rejects 3xx; path validation rejects dot segments (raw and percent-encoded), backslashes, fragments and off-origin/non-`/v2/` URLs; responses are streamed with a 1 MiB cap; cache is bounded by entries (500) **and** total bytes (2 MiB) with expired entries removed. Tests: `apps/api/test/unit/sl.test.ts`. |
| 7 | Medium | Origin guard compared `Origin` to the client-supplied `Host`, so it was not a true allowlist. | **Fixed** | Added optional `PUBLIC_ORIGIN` config (wired through `.env.example` and `docker-compose.yaml`). When set, cookie-auth mutations must match that exact origin; when unset, the old same-host fallback remains for zero-config self-hosting/local dev. `CORS_ORIGIN` still works as the dev cross-origin allowlist. Production `.env` now sets `PUBLIC_ORIGIN=https://chronowarden.slumpen.com`; verified allowed origin → 401, foreign origin → 403. |
| 8 | Medium | Session cookie lacked a `__Host-` prefix (sibling-subdomain cookie tossing risk). | **Fixed (backwards compatible)** | Production (`Secure`) sessions now use `__Host-cw_session`; plain-HTTP dev keeps `cw_session`. The server still accepts the legacy `cw_session` cookie and transparently migrates it to the `__Host-` cookie on authenticated requests, so already-logged-in users are not signed out. Login/logout clear both names. |
| 9 | Low | Last-admin guard is race-prone (count and update are separate, not in a transaction). | **Open** | Wrap the check + update/delete in a transaction with an advisory lock. |
| 10 | Low | Malformed `?date=` and non-UUID `:id` params reached Postgres casts and returned 500s. | **Fixed** | `requireUuid()` validates path ids (time logs, travel presets, admin users/invites); `GET /time-logs?date=` uses `requireDate()`. Tests in `apps/api/test/integration/api.test.ts`. |
| 11 | Operational | Real-looking Supabase credentials (`.env.db`, `secrets.json`) and a PostgreSQL tar dump (`chronowarden_backup_2026-08-26.tar`) sat in the working tree. | **Fixed** | Removed all three untracked files from the worktree and verified no Supabase credentials remain in the repo. They were gitignored and never committed to git history. Rotate the Supabase credentials if that old project is still live. |
| 12 | Operational | Containers: API/backup run as root, no read-only/cap-drop/no-new-privileges/resource limits, floating base tags, backup uses Postgres superuser. | **Open** | Harden Dockerfiles/compose; use least-privilege DB backup role. |
| 13 | Low | SSE `?token=` can leak tokens via logs; global SSE cap can be starved by a few accounts; backups unencrypted; no admin/auth audit log. | **Open** | Documented in `docs/SECURITY.md`; consider removing `?token=`, per-IP stream limits, encrypted backups and audit logging. |

## Verification

- `cd apps/api && bunx tsc --noEmit`
- `cd apps/api && bun test test/unit`
- `cd apps/api && bun test test/integration` (requires throwaway Postgres helper)
- `cd apps/web && npm run typecheck`
- `cd apps/web && npm test`
- `./tool/check.sh` (typecheck + tests + build); `./tool/check.sh e2e` for browser flows
