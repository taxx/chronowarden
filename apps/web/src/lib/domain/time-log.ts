/**
 * A single workday log entry.
 *
 * Ported from `apps/web/lib/models/time_log.dart` (same behaviour and tests).
 * Kept as a plain object plus pure functions — no class — which is idiomatic for
 * React and trivially testable.
 *
 * Commute values are stored per direction so asymmetrical commutes are handled
 * correctly.
 */
export interface TimeLog {
  id?: string | null;
  userId?: string | null;
  /** "YYYY-MM-DD" */
  date: string;
  /** "HH:MM:SS" */
  startTime: string;
  /** "HH:MM:SS" — null/undefined while the day is active */
  endTime?: string | null;
  expectedMinutes: number;
  lunchMinutes: number;
  /**
   * Completed non-work (errands) minutes — a derived mirror of
   * {@link nonWorkSegments}. Counts as not working, like lunch.
   */
  nonWorkMinutes: number;
  flexMinutes: number;
  morningOverheadMinutes: number;
  morningProductiveCommuteMinutes: number;
  eveningOverheadMinutes: number;
  eveningProductiveCommuteMinutes: number;
  overtimeMinutes: number;
  note?: string | null;
  createdAt?: string | null;
  /** ISO timestamp, null when lunch is not running. */
  lunchStartedAt?: string | null;
  /**
   * ISO timestamp of the running non-work segment — a derived mirror. Null when
   * no non-work segment is running.
   */
  nonWorkStartedAt?: string | null;
  /**
   * The non-work segments for the day — the source of truth for non-work time.
   * `nonWorkMinutes` / `nonWorkStartedAt` are derived from this list.
   */
  nonWorkSegments?: NonWorkSegment[] | null;
}

/**
 * One non-work (errand) period inside a day.
 *
 * Segments are the source of truth; the day's `nonWorkMinutes` and
 * `nonWorkStartedAt` are derived mirrors kept for compatibility. A segment is
 * either
 *  - **timed** — `start` (and `end` once finished) are ISO timestamps, or
 *  - **duration-only** — both are null and `minutes` holds a manual value.
 */
export interface NonWorkSegment {
  /** Stable client-generated id, used to edit/delete an individual segment. */
  id: string;
  /** ISO timestamp; null for a duration-only entry. */
  start: string | null;
  /** ISO timestamp; null while the segment is running. */
  end: string | null;
  /** Explicit minutes for a duration-only entry; derived from start/end otherwise. */
  minutes: number;
  /** Optional note attached to this segment. */
  note?: string | null;
}

export function overheadMinutes(log: TimeLog): number {
  return log.morningOverheadMinutes + log.eveningOverheadMinutes;
}

export function productiveCommuteMinutes(log: TimeLog): number {
  return log.morningProductiveCommuteMinutes + log.eveningProductiveCommuteMinutes;
}

/* -------------------------------------------------------------------------- */
/* Non-work segments                                                          */
/* -------------------------------------------------------------------------- */

export function newNonWorkSegmentId(): string {
  const webCrypto = globalThis.crypto;
  if (webCrypto && typeof webCrypto.randomUUID === 'function') return webCrypto.randomUUID();
  return `seg-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

/** A duration-only segment (manual entry with no start/end times). */
export function manualNonWorkSegment(minutes: number, note?: string | null): NonWorkSegment {
  return {
    id: newNonWorkSegmentId(),
    start: null,
    end: null,
    minutes: Math.max(0, Math.round(minutes)),
    note: note ?? null,
  };
}

export function segmentIsRunning(segment: NonWorkSegment): boolean {
  return segment.start != null && segment.end == null;
}

/** Minutes for a segment; a running one is measured up to `now`. */
export function segmentMinutes(segment: NonWorkSegment, now: Date = new Date()): number {
  if (segment.start && segment.end) {
    const diff = new Date(segment.end).getTime() - new Date(segment.start).getTime();
    return Math.max(0, Math.round(diff / 60_000));
  }
  if (segment.start && !segment.end) {
    return Math.max(0, Math.round((now.getTime() - new Date(segment.start).getTime()) / 60_000));
  }
  return Math.max(0, Math.round(segment.minutes ?? 0));
}

export function nonWorkSegmentsOf(log: TimeLog): NonWorkSegment[] {
  return log.nonWorkSegments ?? [];
}

export function runningNonWorkSegment(log: TimeLog): NonWorkSegment | null {
  return nonWorkSegmentsOf(log).find(segmentIsRunning) ?? null;
}

/** Completed (non-running) non-work minutes. */
export function completedNonWorkMinutes(log: TimeLog): number {
  const segments = log.nonWorkSegments;
  if (!segments || segments.length === 0) return Math.max(0, Math.round(log.nonWorkMinutes ?? 0));
  return segments
    .filter((segment) => !segmentIsRunning(segment))
    .reduce((sum, segment) => sum + segmentMinutes(segment), 0);
}

/**
 * Live non-work total: every segment, with the running one measured to `now`.
 * Falls back to the plain `nonWorkMinutes` for logs that carry no segments.
 */
export function nonWorkTotalMinutes(log: TimeLog, now: Date = new Date()): number {
  const segments = log.nonWorkSegments;
  if (!segments || segments.length === 0) return Math.max(0, Math.round(log.nonWorkMinutes ?? 0));
  return segments.reduce((sum, segment) => sum + segmentMinutes(segment, now), 0);
}

/** Replace the segment list and re-derive the `nonWorkMinutes` / `nonWorkStartedAt` mirrors. */
export function withNonWorkSegments(log: TimeLog, segments: NonWorkSegment[]): TimeLog {
  const running = segments.find(segmentIsRunning) ?? null;
  return {
    ...log,
    nonWorkSegments: segments,
    nonWorkMinutes: segments
      .filter((segment) => !segmentIsRunning(segment))
      .reduce((sum, segment) => sum + segmentMinutes(segment), 0),
    nonWorkStartedAt: running?.start ?? null,
  };
}

/** Start a new running segment; no-op when one is already running. */
export function startNonWorkSegment(log: TimeLog, now: Date): TimeLog {
  const segments = nonWorkSegmentsOf(log);
  if (segments.some(segmentIsRunning)) return log;
  const segment: NonWorkSegment = {
    id: newNonWorkSegmentId(),
    start: now.toISOString(),
    end: null,
    minutes: 0,
    note: null,
  };
  return withNonWorkSegments(log, [...segments, segment]);
}

/** Finish the running segment at `now`; no-op when none is running. */
export function stopNonWorkSegment(log: TimeLog, now: Date): TimeLog {
  const existing = nonWorkSegmentsOf(log);
  if (!existing.some(segmentIsRunning)) return log;
  const segments = existing.map((segment) => {
    if (!segmentIsRunning(segment)) return segment;
    const end = now.toISOString();
    return { ...segment, end, minutes: segmentMinutes({ ...segment, end }) };
  });
  return withNonWorkSegments(log, segments);
}

export function updateNonWorkSegment(
  log: TimeLog,
  id: string,
  patch: Partial<NonWorkSegment>,
): TimeLog {
  const existing = nonWorkSegmentsOf(log);
  if (!existing.some((segment) => segment.id === id)) return log;
  const segments = existing.map((segment) =>
    segment.id === id ? { ...segment, ...patch } : segment,
  );
  return withNonWorkSegments(log, segments);
}

export function deleteNonWorkSegment(log: TimeLog, id: string): TimeLog {
  const existing = nonWorkSegmentsOf(log);
  if (!existing.some((segment) => segment.id === id)) return log;
  return withNonWorkSegments(
    log,
    existing.filter((segment) => segment.id !== id),
  );
}

/**
 * Set the overall non-work total by adjusting the duration-only portion; timed
 * segments are preserved. Used by the shared day dialog (History / Overview).
 */
export function withNonWorkTotal(log: TimeLog, totalMinutes: number): TimeLog {
  const timed = nonWorkSegmentsOf(log).filter((segment) => segment.start != null);
  const timedSum = timed.reduce((sum, segment) => sum + segmentMinutes(segment), 0);
  const manual = Math.max(0, Math.round(totalMinutes) - timedSum);
  return withNonWorkSegments(log, manual > 0 ? [...timed, manualNonWorkSegment(manual)] : timed);
}

/* -------------------------------------------------------------------------- */
/* Payload serialisation                                                      */
/* -------------------------------------------------------------------------- */

export function nonWorkSegmentsToJson(segments: NonWorkSegment[]): Record<string, unknown>[] {
  return segments.map((segment) => ({
    id: segment.id,
    start: segment.start,
    end: segment.end,
    minutes: segmentIsRunning(segment) ? 0 : segmentMinutes(segment),
    note: segment.note ?? null,
  }));
}

export function nonWorkSegmentsFromJson(raw: unknown): NonWorkSegment[] {
  if (!Array.isArray(raw)) return [];
  return raw.map((item) => {
    const value = (item ?? {}) as Record<string, unknown>;
    const minutes = typeof value['minutes'] === 'number' ? value['minutes'] : 0;
    return {
      id: typeof value['id'] === 'string' ? value['id'] : newNonWorkSegmentId(),
      start: typeof value['start'] === 'string' ? value['start'] : null,
      end: typeof value['end'] === 'string' ? value['end'] : null,
      minutes: Math.max(0, Math.round(minutes)),
      note: typeof value['note'] === 'string' ? value['note'] : null,
    };
  });
}

/** Merge "YYYY-MM-DD" + "HH:MM:SS" into a local Date. */
export function combineDateAndTime(dateStr: string, timeStr: string): Date {
  const [year, month, day] = dateStr.split('-').map(Number) as [number, number, number];
  const parts = timeStr.split(':');
  const hour = Number(parts[0]);
  const minute = Number(parts[1]);
  const second = parts.length > 2 ? Number(parts[2]!.split('.')[0]) : 0;
  return new Date(year, month - 1, day, hour, minute, second);
}

/**
 * Projected leave time.
 *
 * `start + expected + lunch + nonWork + morningOverhead − eveningProductive − flex`
 *
 * The morning overhead is added (walking happens after starting but before
 * arriving), the evening productive commute is subtracted (that work happens
 * after leaving). The evening overhead is intentionally excluded.
 */
export function leaveTimeWithBreaks(
  log: TimeLog,
  overrides: { lunchMinutes?: number; nonWorkMinutes?: number } = {},
): Date {
  const start = combineDateAndTime(log.date, log.startTime);
  const minutes =
    log.expectedMinutes +
    (overrides.lunchMinutes ?? log.lunchMinutes) +
    (overrides.nonWorkMinutes ?? nonWorkTotalMinutes(log)) +
    log.morningOverheadMinutes -
    log.eveningProductiveCommuteMinutes -
    log.flexMinutes;
  return new Date(start.getTime() + minutes * 60_000);
}

/** Convenience wrapper around {@link leaveTimeWithBreaks}. */
export function leaveTime(log: TimeLog): Date {
  return leaveTimeWithBreaks(log);
}

/** Leave time from an explicit day-start (the "morning calculator"). */
export function calculateLeaveTime(log: TimeLog, dayStart: Date): Date {
  const minutes =
    log.expectedMinutes +
    log.lunchMinutes +
    nonWorkTotalMinutes(log) +
    log.morningOverheadMinutes -
    log.eveningProductiveCommuteMinutes -
    log.flexMinutes;
  return new Date(dayStart.getTime() + minutes * 60_000);
}

/**
 * Net overtime in minutes.
 *
 * `(end − start) − lunch − nonWork − (expected + overhead)`. Positive = overtime,
 * negative = time-bank credit, `0` while the day is open. Flex is excluded by
 * design (it shifts the projection only).
 */
export function calculateOvertimeMinutes(log: TimeLog): number {
  if (!log.endTime) return 0;
  const start = combineDateAndTime(log.date, log.startTime);
  const end = combineDateAndTime(log.date, log.endTime);
  const actualMinutes = Math.floor((end.getTime() - start.getTime()) / 60_000);
  const totalExpected = log.expectedMinutes + overheadMinutes(log);
  return actualMinutes - log.lunchMinutes - nonWorkTotalMinutes(log) - totalExpected;
}

export function totalExpectedMinutes(log: TimeLog): number {
  return log.expectedMinutes + overheadMinutes(log);
}

/** Gross worked minutes (end − start, including breaks). */
export function elapsedMinutes(log: TimeLog): number {
  if (!log.endTime) return 0;
  const start = combineDateAndTime(log.date, log.startTime);
  const end = combineDateAndTime(log.date, log.endTime);
  return Math.floor((end.getTime() - start.getTime()) / 60_000);
}

export function overtimeLabel(log: TimeLog): string {
  if (!log.endTime) return '— working —';
  const mins = log.overtimeMinutes;
  if (mins === 0) return '✓ Exactly on target';
  if (mins > 0) return `+${mins} min overtime`;
  return `${mins} min early`;
}

/**
 * Rebuild the segment list for a decoded payload: prefer `non_work_segments`,
 * otherwise synthesise it from the legacy `non_work_minutes` (one duration-only
 * segment) and `non_work_started_at` (one running segment).
 */
function hydrateNonWorkSegments(entry: TimeLog, json: Record<string, any>): TimeLog {
  let segments = nonWorkSegmentsFromJson(json['non_work_segments']);
  if (segments.length === 0) {
    if (entry.nonWorkMinutes > 0) segments.push(manualNonWorkSegment(entry.nonWorkMinutes));
    if (entry.nonWorkStartedAt) {
      segments.push({
        id: newNonWorkSegmentId(),
        start: entry.nonWorkStartedAt,
        end: null,
        minutes: 0,
        note: null,
      });
    }
  }
  return withNonWorkSegments(entry, segments);
}

export function timeLogFromJson(json: Record<string, any>): TimeLog {
  const morningOverhead = json['morning_overhead_minutes'] as number | undefined;
  const morningProductive = json['morning_productive_commute_minutes'] as number | undefined;
  const eveningOverhead = json['evening_overhead_minutes'] as number | undefined;
  const eveningProductive = json['evening_productive_commute_minutes'] as number | undefined;

  const base = {
    id: (json['id'] as string | null) ?? null,
    userId: (json['user_id'] as string | null) ?? null,
    date: json['date'] as string,
    startTime: json['start_time'] as string,
    endTime: (json['end_time'] as string | null) ?? null,
    expectedMinutes: json['expected_minutes'] as number,
    lunchMinutes: (json['lunch_minutes'] as number | null) ?? 0,
    nonWorkMinutes: (json['non_work_minutes'] as number | null) ?? 0,
    flexMinutes: (json['flex_minutes'] as number | null) ?? 0,
    overtimeMinutes: json['overtime_minutes'] as number,
    note: (json['note'] as string | null) ?? null,
    createdAt: (json['created_at'] as string | null) ?? null,
    lunchStartedAt: (json['lunch_started_at'] as string | null) ?? null,
    nonWorkStartedAt: (json['non_work_started_at'] as string | null) ?? null,
  };

  if (morningOverhead != null && eveningOverhead != null) {
    return hydrateNonWorkSegments(
      {
        ...base,
        morningOverheadMinutes: morningOverhead,
        morningProductiveCommuteMinutes: morningProductive ?? 0,
        eveningOverheadMinutes: eveningOverhead,
        eveningProductiveCommuteMinutes: eveningProductive ?? 0,
      },
      json,
    );
  }

  // Legacy format — split the totals 50/50, remainder to the evening.
  const totalOverhead = json['overhead_minutes'] as number;
  const totalProductive = (json['productive_commute_minutes'] as number | null) ?? 0;
  const halfOverhead = Math.trunc(totalOverhead / 2);
  const halfProductive = Math.trunc(totalProductive / 2);
  return hydrateNonWorkSegments(
    {
      ...base,
      morningOverheadMinutes: halfOverhead,
      morningProductiveCommuteMinutes: halfProductive,
      eveningOverheadMinutes: totalOverhead - halfOverhead,
      eveningProductiveCommuteMinutes: totalProductive - halfProductive,
    },
    json,
  );
}

export function timeLogToJson(log: TimeLog): Record<string, unknown> {
  return {
    id: log.id ?? null,
    user_id: log.userId ?? null,
    date: log.date,
    start_time: log.startTime,
    end_time: log.endTime ?? null,
    expected_minutes: log.expectedMinutes,
    lunch_minutes: log.lunchMinutes,
    non_work_minutes: completedNonWorkMinutes(log),
    flex_minutes: log.flexMinutes,
    morning_overhead_minutes: log.morningOverheadMinutes,
    morning_productive_commute_minutes: log.morningProductiveCommuteMinutes,
    evening_overhead_minutes: log.eveningOverheadMinutes,
    evening_productive_commute_minutes: log.eveningProductiveCommuteMinutes,
    overhead_minutes: overheadMinutes(log),
    productive_commute_minutes: productiveCommuteMinutes(log),
    overtime_minutes: log.overtimeMinutes,
    note: log.note ?? null,
    created_at: log.createdAt ?? null,
    lunch_started_at: log.lunchStartedAt ?? null,
    non_work_started_at: runningNonWorkSegment(log)?.start ?? null,
    non_work_segments: nonWorkSegmentsToJson(log.nonWorkSegments ?? []),
  };
}

/** Immutable update (mirrors Dart's `copyWith`: undefined keeps the old value). */
export function copyWithTimeLog(log: TimeLog, patch: Partial<TimeLog>): TimeLog {
  return { ...log, ...patch };
}
