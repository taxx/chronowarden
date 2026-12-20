import { Hono } from 'hono';
import type { AppEnv } from '../auth.ts';
import { requireAdmin } from '../auth.ts';
import { sql } from '../db.ts';
import { ApiError } from '../errors.ts';
import { generateTemporaryPassword, generateToken, hashToken } from '../tokens.ts';
import { hashPassword } from '../password.ts';
import { consume, rateLimited } from '../rate-limit.ts';
import { MAX_NAME, normalizeEmail, optionalText, requireUuid } from '../validation.ts';

export const adminRoutes = new Hono<AppEnv>();

const USER_COLUMNS = 'id, email, role, status, full_name, created_at';
const DAY_MS = 86_400_000;

adminRoutes.get('/admin/users', requireAdmin, async (c) => {
  const rows = await sql`select ${sql.unsafe(USER_COLUMNS)} from users order by created_at desc`;
  return c.json(rows);
});

/** Approve / reject / promote a user, or rename them. */
adminRoutes.patch('/admin/users/:id', requireAdmin, async (c) => {
  const id = requireUuid(c.req.param('id'));
  const input = (await c.req.json().catch(() => ({}))) as Record<string, any>;

  const status = input.status as string | undefined;
  const role = input.role as string | undefined;
  const fullName = input.fullName === undefined ? undefined : optionalText(input.fullName, 'fullName', MAX_NAME);

  if (status !== undefined && !['pending', 'approved', 'rejected'].includes(status)) {
    throw ApiError.badRequest('INVALID_STATUS', 'Unknown status value');
  }
  if (role !== undefined && !['admin', 'user'].includes(role)) {
    throw ApiError.badRequest('INVALID_ROLE', 'Unknown role value');
  }

  const targetRows = await sql<{ id: string; role: string; status: string }[]>`
    select id, role, status from users where id = ${id}
  `;
  const target = targetRows[0];
  if (!target) throw ApiError.notFound('User not found');

  // Never remove the last approved administrator (including by demoting or
  // disabling oneself) — that would lock everyone out of administration.
  const nextRole = role ?? target.role;
  const nextStatus = status ?? target.status;
  const losesAdmin = target.role === 'admin' && target.status === 'approved' && (nextRole !== 'admin' || nextStatus !== 'approved');
  if (losesAdmin) {
    const others = await sql<{ n: number }[]>`
      select count(*)::int as n from users
      where role = 'admin' and status = 'approved' and id <> ${id}
    `;
    if ((others[0]?.n ?? 0) === 0) {
      throw ApiError.conflict('LAST_ADMIN', 'At least one approved administrator must remain');
    }
  }

  const rows = await sql`
    update users set
      status    = coalesce(${status ?? null}, status),
      role      = coalesce(${role ?? null}, role),
      full_name = coalesce(${fullName ?? null}, full_name),
      updated_at = now()
    where id = ${id}
    returning ${sql.unsafe(USER_COLUMNS)}
  `;
  if (rows.length === 0) throw ApiError.notFound('User not found');

  // A non-approved account must take effect immediately, not when its session
  // happens to expire.
  if (rows[0]!.status !== 'approved') {
    await sql`delete from sessions where user_id = ${id}`;
  }
  return c.json(rows[0]);
});

/**
 * Admin-assisted password reset. Issues a fresh temporary password (shown once)
 * and revokes the user's existing sessions. The encryption envelope is never
 * touched — the user's passphrase is separate and unchanged.
 */
const ADMIN_RESET_RULE = { windowMs: 15 * 60_000, max: 20 };

adminRoutes.post('/admin/users/:id/reset-password', requireAdmin, async (c) => {
  const adminId = c.get('user').id;
  const limit = consume('admin-reset', adminId, ADMIN_RESET_RULE);
  if (!limit.allowed) return rateLimited(c, limit.retryAfterSeconds);
  const id = requireUuid(c.req.param('id'));
  const rows = await sql`select id, email from users where id = ${id}`;
  if (rows.length === 0) throw ApiError.notFound('User not found');

  const temporaryPassword = generateTemporaryPassword();
  await sql`
    update users set password_hash = ${await hashPassword(temporaryPassword)}, updated_at = now()
    where id = ${id}
  `;
  await sql`delete from sessions where user_id = ${id}`;

  return c.json({ email: rows[0].email, temporaryPassword });
});

/** Permanently deletes a user; sessions, data and presets cascade. */
adminRoutes.delete('/admin/users/:id', requireAdmin, async (c) => {
  const id = requireUuid(c.req.param('id'));
  const currentUser = c.get('user');
  if (id === currentUser.id) throw ApiError.badRequest('CANNOT_DELETE_SELF', 'You cannot delete your own account');
  await sql`delete from users where id = ${id}`;
  return c.body(null, 204);
});

adminRoutes.get('/admin/invites', requireAdmin, async (c) => {
  const rows = await sql`
    select id, email, role, used_at, expires_at, created_at
    from invites order by created_at desc
  `;
  return c.json(rows);
});

/** Creates (or refreshes) an invitation and returns the raw token exactly once. */
adminRoutes.post('/admin/invites', requireAdmin, async (c) => {
  const input = (await c.req.json().catch(() => ({}))) as Record<string, any>;
  const email = normalizeEmail(input.email);

  const role = input.role === 'admin' ? 'admin' : 'user';
  const ttlDays = Math.min(Math.max(Number(input.ttlDays) || 14, 1), 90);

  const token = generateToken();
  const expiresAt = new Date(Date.now() + ttlDays * DAY_MS);
  const user = c.get('user');

  // One live invite per email: refresh it instead of stacking duplicates.
  await sql`delete from invites where email = ${email} and used_at is null`;
  const rows = await sql`
    insert into invites (email, token_hash, role, invited_by, expires_at)
    values (${email}, ${hashToken(token)}, ${role}, ${user.id}, ${expiresAt})
    returning id, email, role, expires_at, created_at
  `;
  return c.json({ ...rows[0], token }, 201);
});

adminRoutes.delete('/admin/invites/:id', requireAdmin, async (c) => {
  const id = requireUuid(c.req.param('id'));
  await sql`delete from invites where id = ${id}`;
  return c.body(null, 204);
});
