import type { Context, MiddlewareHandler } from 'hono';
import { deleteCookie, getCookie, setCookie } from 'hono/cookie';

/** `hono/cookie` does not export its options type, so derive it. */
type CookieOptions = NonNullable<Parameters<typeof setCookie>[3]>;
import { config } from './config.ts';
import { sql } from './db.ts';
import { ApiError } from './errors.ts';
import { hashToken } from './tokens.ts';

export interface AuthUser {
  id: string;
  email: string;
  role: 'admin' | 'user';
  status: 'pending' | 'approved' | 'rejected';
  full_name: string | null;
  created_at: string;
}

export type AppEnv = { Variables: { user: AuthUser } };

/** Legacy cookie name still accepted so deploys do not sign users out. */
export const LEGACY_SESSION_COOKIE = 'cw_session';

/**
 * Session cookie name used by the web client. The `__Host-` prefix pins the
 * cookie to this exact host (no Domain attribute) and requires Secure, which
 * prevents sibling-subdomain cookie tossing. Plain-HTTP local development
 * keeps the legacy name because browsers reject `__Host-` without Secure.
 */
export const SESSION_COOKIE = config.cookieSecure ? '__Host-cw_session' : LEGACY_SESSION_COOKIE;

/** httpOnly session cookie options. Secure by default in production. */
export function sessionCookieOptions(): CookieOptions {
  return {
    httpOnly: true,
    sameSite: 'Lax',
    secure: config.cookieSecure,
    path: '/',
    maxAge: config.sessionTtlDays * 86_400,
  };
}

/** Set the current session cookie and clear a legacy cookie if present. */
export function setSessionCookie(c: Context, token: string): void {
  setCookie(c, SESSION_COOKIE, token, sessionCookieOptions());
  if (SESSION_COOKIE !== LEGACY_SESSION_COOKIE) {
    deleteCookie(c, LEGACY_SESSION_COOKIE, {
      path: '/',
      httpOnly: true,
      sameSite: 'Lax',
      secure: config.cookieSecure,
    });
  }
}

/** Clear both the current and legacy session cookies. */
export function clearSessionCookie(c: Context): void {
  const options = {
    path: '/',
    httpOnly: true,
    sameSite: 'Lax' as const,
    secure: config.cookieSecure,
  };
  deleteCookie(c, SESSION_COOKIE, options);
  if (SESSION_COOKIE !== LEGACY_SESSION_COOKIE) {
    deleteCookie(c, LEGACY_SESSION_COOKIE, options);
  }
}

/**
 * Transparently migrate a legacy `cw_session` cookie to the new name when the
 * request authenticated with it, so already-signed-in users keep working.
 */
export function migrateLegacySessionCookie(c: Context, token: string | null): void {
  if (SESSION_COOKIE === LEGACY_SESSION_COOKIE || !token) return;
  if (getCookie(c, SESSION_COOKIE) === token) return;
  if (getCookie(c, LEGACY_SESSION_COOKIE) === token) {
    setSessionCookie(c, token);
  }
}

function bearerToken(header: string | undefined): string | null {
  if (!header) return null;
  const match = /^bearer\s+(.+)$/i.exec(header.trim());
  return match?.[1]?.trim() || null;
}

/**
 * Resolves the session token from either `Authorization: Bearer` (CLI/API
 * tooling) or the httpOnly session cookie (the React client).
 */
export function tokenFromRequest(c: Context): string | null {
  return (
    bearerToken(c.req.header('authorization')) ??
    getCookie(c, SESSION_COOKIE) ??
    (SESSION_COOKIE === LEGACY_SESSION_COOKIE ? null : getCookie(c, LEGACY_SESSION_COOKIE)) ??
    null
  );
}

/** Resolves a bearer token to a user, refreshing the session's sliding expiry. */
export async function authenticateToken(token: string | null): Promise<AuthUser | null> {
  if (!token) return null;
  const tokenHash = hashToken(token);

  const rows = await sql<AuthUser[]>`
    select u.id, u.email, u.role, u.status, u.full_name, u.created_at
    from sessions s
    join users u on u.id = s.user_id
    where s.token_hash = ${tokenHash}
      and s.expires_at > now()
      and s.created_at > now() - make_interval(days => ${config.sessionAbsoluteTtlDays})
    limit 1
  `;
  const user = rows[0];
  if (!user) return null;

  // A disabled or not-yet-approved account must not keep working through an
  // already-issued session. Treat it as unauthenticated everywhere.
  if (user.status !== 'approved') return null;

  // Sliding expiry is refreshed at most once an hour to avoid writing to
  // `sessions` on every single request (write amplification).
  const expiresAt = new Date(Date.now() + config.sessionTtlDays * 86_400_000);
  await sql`
    update sessions
    set last_seen_at = now(), expires_at = ${expiresAt}
    where token_hash = ${tokenHash}
      and last_seen_at < now() - interval '1 hour'
  `;
  return user;
}

/** Requires a valid session; puts the user on `c.get('user')`. */
export const requireAuth: MiddlewareHandler<AppEnv> = async (c, next) => {
  const token = tokenFromRequest(c);
  const user = await authenticateToken(token);
  if (!user) throw ApiError.unauthorized();
  migrateLegacySessionCookie(c, token);
  c.set('user', user);
  await next();
};

/** Requires the authenticated user to be an approved admin. */
export const requireAdmin: MiddlewareHandler<AppEnv> = async (c, next) => {
  const token = tokenFromRequest(c);
  const user = await authenticateToken(token);
  if (!user) throw ApiError.unauthorized();
  if (user.role !== 'admin' || user.status !== 'approved') throw ApiError.forbidden();
  migrateLegacySessionCookie(c, token);
  c.set('user', user);
  await next();
};
