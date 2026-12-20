import { describe, expect, test } from 'bun:test';
import { fetchSl, isAllowedSlPath, mapProductClass, slimTripsResponse } from '../../src/sl.ts';

const sample = {
  systemMessages: [{ message: 'hello' }],
  journeys: [
    {
      tripDuration: 1800,
      tripRtDuration: 1860,
      legs: [
        {
          duration: 300,
          origin: { departureTimePlanned: '2026-10-15T08:00:00Z' },
          destination: { arrivalTimePlanned: '2026-10-15T08:05:00Z' },
        },
        {
          duration: 1200,
          transportation: {
            name: 'Buss 4',
            product: { class: 5 },
            destination: { name: 'Radiohuset' },
          },
          origin: {
            departureTimePlanned: '2026-10-15T08:10:00Z',
            departureTimeEstimated: '2026-10-15T08:13:00Z',
            properties: { occupancy: 'LOW', platformName: 'A' },
          },
          destination: { arrivalTimePlanned: '2026-10-15T08:30:00Z' },
        },
      ],
    },
  ],
};

describe('slimTripsResponse', () => {
  test('keeps journey times and maps legs', () => {
    const slimmed = slimTripsResponse(JSON.stringify(sample)) as any;
    expect(slimmed.journeys).toHaveLength(1);

    const journey = slimmed.journeys[0];
    expect(journey.departure_time).toBe('2026-10-15T08:00:00Z');
    expect(journey.duration_minutes).toBe(30);
    expect(journey.rt_duration_minutes).toBe(31);
    expect(journey.legs).toHaveLength(2);

    const [walk, bus] = journey.legs;
    expect(walk.type).toBe('walk');
    expect(walk.line).toBeUndefined();
    expect(bus.type).toBe('transport');
    expect(bus.line).toBe('4');
    expect(bus.transport_mode).toBe('BUS');
    expect(bus.destination).toBe('Radiohuset');
    expect(bus.departure_platform).toBe('A');
    expect(bus.occupancy).toBe('LOW');
    expect(bus.delay_minutes).toBe(3);
  });

  test('returns an empty journey list for a malformed payload', () => {
    const slimmed = slimTripsResponse(JSON.stringify({ systemMessages: [] })) as any;
    expect(slimmed.journeys).toEqual([]);
  });

  test('omits a zero delay', () => {
    const onTime = structuredClone(sample);
    onTime.journeys[0]!.legs[1]!.origin.departureTimeEstimated = '2026-10-15T08:10:00Z';
    const slimmed = slimTripsResponse(JSON.stringify(onTime)) as any;
    expect(slimmed.journeys[0].legs[1].delay_minutes).toBeUndefined();
  });
});

describe('mapProductClass', () => {
  test('maps known product classes', () => {
    expect(mapProductClass(0)).toBe('TRAIN');
    expect(mapProductClass(5)).toBe('BUS');
    expect(mapProductClass(9)).toBe('FERRY');
    expect(mapProductClass(999)).toBe('OTHER');
  });
});

describe('isAllowedSlPath', () => {
  test('accepts normal Journey Planner v2 paths', () => {
    expect(isAllowedSlPath('/v2/trips?name_origin=1&calc_number_of_trips=3')).toBe(true);
    expect(isAllowedSlPath('/v2/stop-finder?name_sf=M%C3%B6rby')).toBe(true);
  });

  test('rejects other hosts, schemes and traversal attempts', () => {
    expect(isAllowedSlPath('')).toBe(false);
    expect(isAllowedSlPath('/v3/trips')).toBe(false);
    expect(isAllowedSlPath('https://evil.example/v2/trips')).toBe(false);
    expect(isAllowedSlPath('/v2/../admin')).toBe(false);
    expect(isAllowedSlPath('/v2/%2e%2e/admin')).toBe(false);
    expect(isAllowedSlPath('/v2/a%2Fb')).toBe(false);
    expect(isAllowedSlPath('/v2/a\\b')).toBe(false);
    expect(isAllowedSlPath('/v2/trips#fragment')).toBe(false);
    expect(isAllowedSlPath('/v2/' + 'x'.repeat(2_048))).toBe(false);
  });
});

describe('fetchSl upstream hardening', () => {
  test('does not follow redirects and rejects them', async () => {
    const originalFetch = globalThis.fetch;
    let redirected: string | undefined;
    globalThis.fetch = (async (_input: unknown, init?: { redirect?: string }) => {
      redirected = init?.redirect;
      return new Response(null, {
        status: 302,
        headers: { location: 'https://evil.example/leak' },
      });
    }) as unknown as typeof fetch;

    try {
      await expect(fetchSl('/v2/trips?redirect-test=1')).rejects.toMatchObject({ status: 502 });
      expect(redirected).toBe('manual');
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  test('rejects an oversized upstream response', async () => {
    const originalFetch = globalThis.fetch;
    globalThis.fetch = (async () =>
      new Response('x'.repeat(1024 * 1024 + 1))) as unknown as typeof fetch;
    try {
      await expect(fetchSl('/v2/trips?oversized-test=1')).rejects.toMatchObject({ status: 502 });
    } finally {
      globalThis.fetch = originalFetch;
    }
  });
});
