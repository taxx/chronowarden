/**
 * SL Journey Planner proxy + response slimming.
 *
 * Served same-origin by the API, so no CORS handling is needed; only the
 * slimming and an optional API key remain. A small in-memory cache blunts
 * repeated identical queries.
 */
export interface SlimmedLeg {
  type: 'transport' | 'walk';
  duration_minutes: number;
  line?: string;
  destination?: string;
  transport_mode?: string;
  departure_platform?: string;
  occupancy?: string;
  delay_minutes?: number;
}

export interface SlimmedJourney {
  departure_time: string;
  departure_estimated: string;
  arrival_time: string;
  arrival_estimated: string;
  duration_minutes: number;
  rt_duration_minutes: number;
  legs: SlimmedLeg[];
}

const BASE_URL = 'https://journeyplanner.integration.sl.se';
const BASE_ORIGIN = new URL(BASE_URL).origin;
const CACHE_TTL_MS = 30_000;
/** Hard caps so a client sending many distinct/large paths cannot grow memory. */
const MAX_CACHE_ENTRIES = 500;
const MAX_CACHE_BYTES = 2 * 1024 * 1024;
const MAX_RESPONSE_BYTES = 1024 * 1024;
export const MAX_SL_PATH_LENGTH = 2_048;
const UPSTREAM_TIMEOUT_MS = 10_000;

interface CacheEntry {
  at: number;
  body: string;
  bytes: number;
}

const cache = new Map<string, CacheEntry>();
let cacheBytes = 0;

function removeCacheEntry(path: string): void {
  const entry = cache.get(path);
  if (!entry) return;
  cache.delete(path);
  cacheBytes = Math.max(0, cacheBytes - entry.bytes);
}

/** Store in the insertion-ordered Map, evicting oldest entries when over budget. */
function cacheSet(path: string, body: string): void {
  const bytes = new TextEncoder().encode(body).byteLength;
  if (bytes > MAX_RESPONSE_BYTES) return;
  removeCacheEntry(path);
  cache.set(path, { at: Date.now(), body, bytes });
  cacheBytes += bytes;
  while (cache.size > MAX_CACHE_ENTRIES || cacheBytes > MAX_CACHE_BYTES) {
    const oldest = cache.keys().next().value;
    if (oldest === undefined) break;
    removeCacheEntry(oldest);
  }
}

/**
 * A user-supplied SL path must stay on the Journey Planner host and under
 * `/v2/`. Reject dot segments (including percent-encoded ones) and backslashes
 * so URL normalisation cannot escape the intended path.
 */
export function isAllowedSlPath(path: string): boolean {
  if (path.length === 0 || path.length > MAX_SL_PATH_LENGTH) return false;
  if (!path.startsWith('/v2/') || path.includes('://')) return false;
  if (/[\u0000-\u001f\u007f\\]/.test(path)) return false;
  if (path.includes('#')) return false;

  const pathname = path.split('?', 1)[0]!;
  for (const segment of pathname.split('/')) {
    let decoded: string;
    try {
      decoded = decodeURIComponent(segment);
    } catch {
      return false;
    }
    if (
      decoded === '.' ||
      decoded === '..' ||
      decoded.includes('/') ||
      decoded.includes('\\')
    ) {
      return false;
    }
  }

  try {
    const url = new URL(path, BASE_URL);
    return url.origin === BASE_ORIGIN && url.pathname.startsWith('/v2/');
  } catch {
    return false;
  }
}

/** Read a response body with a hard byte cap, cancelling once it is exceeded. */
async function readTextLimited(response: Response, maxBytes: number): Promise<string> {
  const contentLength = response.headers.get('content-length');
  if (contentLength && Number(contentLength) > maxBytes) {
    try {
      await response.body?.cancel();
    } catch {
      // ignore cancellation errors
    }
    const tooLarge = new Error('Journey Planner response was too large');
    (tooLarge as Error & { status?: number }).status = 502;
    throw tooLarge;
  }
  if (!response.body) return '';

  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      total += value.byteLength;
      if (total > maxBytes) {
        try {
          await reader.cancel();
        } catch {
          // ignore cancellation errors
        }
        const tooLarge = new Error('Journey Planner response was too large');
        (tooLarge as Error & { status?: number }).status = 502;
        throw tooLarge;
      }
      chunks.push(value);
    }
  } finally {
    try {
      reader.releaseLock();
    } catch {
      // already released/cancelled
    }
  }

  const merged = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder().decode(merged);
}

/** Fetches an SL path, returning the (slimmed, for /v2/trips) JSON text. */
export async function fetchSl(path: string, apiKey?: string): Promise<string> {
  const cached = cache.get(path);
  if (cached) {
    if (Date.now() - cached.at < CACHE_TTL_MS) return cached.body;
    removeCacheEntry(path);
  }

  const headers: Record<string, string> = {
    Accept: 'application/json',
    'User-Agent': 'ChronoWarden/1.0 (self-hosted)',
  };
  if (apiKey) headers['X-Api-Key'] = apiKey;

  let response: Response;
  try {
    // Never follow redirects: the upstream API key must not be forwarded to
    // whatever host a redirect happens to name.
    response = await fetch(`${BASE_URL}${path}`, {
      method: 'GET',
      headers,
      redirect: 'manual',
      signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
    });
  } catch (error) {
    const timedOut = (error as Error).name === 'TimeoutError' || (error as Error).name === 'AbortError';
    const wrapped = new Error(timedOut ? 'Journey Planner request timed out' : 'Journey Planner is unreachable');
    (wrapped as Error & { status?: number }).status = 504;
    throw wrapped;
  }

  if (response.status >= 300 && response.status < 400) {
    try {
      await response.body?.cancel();
    } catch {
      // ignore cancellation errors
    }
    const error = new Error('Journey Planner returned an unexpected redirect');
    (error as Error & { status?: number }).status = 502;
    throw error;
  }

  const body = await readTextLimited(response, MAX_RESPONSE_BYTES);

  if (!response.ok) {
    const error = new Error(`SL API returned ${response.status}: ${body.slice(0, 200)}`);
    (error as Error & { status?: number }).status = response.status;
    throw error;
  }

  let result = body;
  if (path.startsWith('/v2/trips')) {
    try {
      result = JSON.stringify(slimTripsResponse(body));
    } catch {
      result = body; // fall back to the raw response if slimming fails
    }
  }

  cacheSet(path, result);
  return result;
}

/** Slims a full /v2/trips response (~220 KB) down to essentials (~2 KB). */
export function slimTripsResponse(rawJson: string): object {
  const parsed = JSON.parse(rawJson);
  const journeys = parsed.journeys as any[] | undefined;

  if (!Array.isArray(journeys)) {
    return { systemMessages: parsed.systemMessages ?? [], journeys: [] };
  }

  const slimmed: SlimmedJourney[] = journeys.map((j: any) => {
    const legs = (j.legs as any[]) ?? [];
    const slimLegs: SlimmedLeg[] = legs.map((leg: any) => {
      const transport = leg.transportation ?? null;
      const origin = leg.origin ?? {};
      const destination = leg.destination ?? {};

      const isTransport = transport !== null;
      const type: SlimmedLeg['type'] = isTransport ? 'transport' : 'walk';

      let delayMinutes: number | undefined;
      if (isTransport && origin.departureTimePlanned && origin.departureTimeEstimated) {
        const planned = new Date(origin.departureTimePlanned).getTime();
        const estimated = new Date(origin.departureTimeEstimated).getTime();
        delayMinutes = Math.round((estimated - planned) / 60000);
        if (delayMinutes <= 0) delayMinutes = undefined;
      }

      let line: string | undefined;
      let destinationName: string | undefined;
      let transportMode: string | undefined;
      let occupancy: string | undefined;
      let departurePlatform: string | undefined;

      if (isTransport) {
        const name = (transport.name as string) ?? '';
        const match = name.match(/(\d+[A-Z]?)$/);
        line = match ? match[1] : ((transport.number as string) ?? '');

        const prod = transport.product ?? {};
        transportMode = mapProductClass((prod.class as number) ?? 0);

        const destObj = transport.destination ?? {};
        destinationName = (destObj.name as string) ?? '';

        const originProps = origin.properties ?? {};
        occupancy = (originProps.occupancy as string) ?? undefined;
        departurePlatform = (originProps.platformName as string) ?? undefined;
      }

      const durationSec = (leg.duration as number) ?? 0;

      return {
        type,
        duration_minutes: Math.round(durationSec / 60),
        ...(line ? { line } : {}),
        ...(destinationName ? { destination: destinationName } : {}),
        ...(transportMode ? { transport_mode: transportMode } : {}),
        ...(departurePlatform ? { departure_platform: departurePlatform } : {}),
        ...(occupancy ? { occupancy } : {}),
        ...(delayMinutes ? { delay_minutes: delayMinutes } : {}),
      };
    });

    const firstLeg = legs[0] ?? {};
    const lastLeg = legs[legs.length - 1] ?? {};
    const firstOrigin = firstLeg.origin ?? {};
    const lastDest = lastLeg.destination ?? {};

    const departurePlanned = firstOrigin.departureTimePlanned ?? '';
    const departureEstimated = firstOrigin.departureTimeEstimated ?? departurePlanned;
    const arrivalPlanned = lastDest.arrivalTimePlanned ?? '';
    const arrivalEstimated = lastDest.arrivalTimeEstimated ?? arrivalPlanned;

    const tripDuration = (j.tripDuration as number) ?? 0;
    const tripRtDuration = (j.tripRtDuration as number) ?? 0;

    return {
      departure_time: departurePlanned,
      departure_estimated: departureEstimated,
      arrival_time: arrivalPlanned,
      arrival_estimated: arrivalEstimated,
      duration_minutes: Math.round(tripDuration / 60),
      rt_duration_minutes: Math.round(tripRtDuration / 60),
      legs: slimLegs,
    };
  });

  return {
    systemMessages: parsed.systemMessages ?? [],
    journeys: slimmed,
  };
}

/** Maps an SL product class to a human-readable transport mode. */
export function mapProductClass(classId: number): string {
  switch (classId) {
    case 0:
      return 'TRAIN';
    case 2:
      return 'METRO';
    case 4:
      return 'TRAM';
    case 5:
      return 'BUS';
    case 9:
      return 'FERRY';
    case 10:
      return 'ON_DEMAND';
    default:
      return 'OTHER';
  }
}
