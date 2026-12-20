import { Hono } from 'hono';
import type { AppEnv } from '../auth.ts';
import { requireAuth } from '../auth.ts';
import { config } from '../config.ts';
import { ApiError } from '../errors.ts';
import { rateLimit } from '../rate-limit.ts';
import { fetchSl, isAllowedSlPath } from '../sl.ts';

export const slRoutes = new Hono<AppEnv>();

/**
 * Proxies a Journey Planner path and returns (slimmed) JSON.
 *
 * Body: `{ "path": "/v2/trips?...&calc_number_of_trips=3" }`
 */
slRoutes.post(
  '/sl/proxy',
  requireAuth,
  rateLimit('sl-proxy', { windowMs: 60_000, max: 60 }),
  async (c) => {
    const input = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
    const path = typeof input.path === 'string' ? input.path : '';

    // Only allow safe Journey Planner /v2/ paths — never an arbitrary URL or
    // a path that could normalise/redirect off the trusted upstream host.
    if (!isAllowedSlPath(path)) {
      throw ApiError.badRequest('INVALID_PATH', 'path must be a Journey Planner /v2/ path');
    }

    try {
      const text = await fetchSl(path, config.slApiKey);
      return c.body(text, 200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-cache' });
    } catch (error) {
      const status = (error as { status?: number }).status ?? 502;
      const message = ((error as Error).message || 'Journey Planner request failed').slice(0, 200);
      throw new ApiError(status, 'SL_PROXY_ERROR', message);
    }
  },
);
