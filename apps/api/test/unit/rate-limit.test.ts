import { describe, expect, test } from 'bun:test';
import { clear, clientKey, consume, peek, resetRateLimits } from '../../src/rate-limit.ts';

function contextWith(headers: Record<string, string>): unknown {
  return {
    req: {
      header: (name: string) => headers[name.toLowerCase()],
    },
  };
}

describe('clientKey', () => {
  test('accepts a single validated X-Real-IP', () => {
    const ctx = contextWith({ 'x-real-ip': '203.0.113.7' }) as never;
    expect(clientKey(ctx)).toBe('203.0.113.7');
  });

  test('accepts a single literal IPv4 or IPv6 fallback from X-Forwarded-For', () => {
    expect(clientKey(contextWith({ 'x-forwarded-for': '203.0.113.8' }) as never)).toBe('203.0.113.8');
    expect(clientKey(contextWith({ 'x-forwarded-for': '2001:db8::1' }) as never)).toBe('2001:db8::1');
  });

  test('rejects comma lists and invalid values, sharing the local bucket', () => {
    expect(
      clientKey(
        contextWith({
          'x-real-ip': '1.2.3.4, 5.6.7.8',
          'x-forwarded-for': '1.2.3.4, 5.6.7.8',
        }) as never,
      ),
    ).toBe('local');
    expect(
      clientKey(contextWith({ 'x-forwarded-for': '1.2.3.4, 203.0.113.9' }) as never),
    ).toBe('local');
    expect(clientKey(contextWith({ 'x-real-ip': 'not-an-ip' }) as never)).toBe('local');
    expect(clientKey(contextWith({}) as never)).toBe('local');
  });
});

describe('rate limiter', () => {
  test('allows up to the maximum, then rejects with a retry hint', () => {
    resetRateLimits();
    const rule = { windowMs: 1_000, max: 3 };
    expect(consume('unit', 'k', rule, 0).allowed).toBe(true);
    expect(consume('unit', 'k', rule, 0).allowed).toBe(true);
    expect(consume('unit', 'k', rule, 0).allowed).toBe(true);
    const denied = consume('unit', 'k', rule, 0);
    expect(denied.allowed).toBe(false);
    expect(denied.retryAfterSeconds).toBeGreaterThan(0);
  });

  test('resets once the window elapses', () => {
    resetRateLimits();
    const rule = { windowMs: 1_000, max: 1 };
    expect(consume('unit-window', 'k', rule, 0).allowed).toBe(true);
    expect(consume('unit-window', 'k', rule, 0).allowed).toBe(false);
    expect(consume('unit-window', 'k', rule, 1_001).allowed).toBe(true);
  });

  test('peek does not consume; clear forgets a bucket', () => {
    resetRateLimits();
    const rule = { windowMs: 1_000, max: 2 };
    peek('unit-peek', 'k', rule, 0);
    peek('unit-peek', 'k', rule, 0);
    expect(peek('unit-peek', 'k', rule, 0).remaining).toBe(2);
    consume('unit-peek', 'k', rule, 0);
    expect(peek('unit-peek', 'k', rule, 0).remaining).toBe(1);
    clear('unit-peek', 'k');
    expect(peek('unit-peek', 'k', rule, 0).remaining).toBe(2);
  });
});
