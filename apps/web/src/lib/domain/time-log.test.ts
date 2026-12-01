import { describe, expect, test } from 'vitest';

import {
  calculateLeaveTime,
  calculateOvertimeMinutes,
  combineDateAndTime,
  completedNonWorkMinutes,
  copyWithTimeLog,
  deleteNonWorkSegment,
  leaveTime,
  leaveTimeWithBreaks,
  manualNonWorkSegment,
  nonWorkSegmentsOf,
  nonWorkTotalMinutes,
  overheadMinutes,
  runningNonWorkSegment,
  segmentIsRunning,
  segmentMinutes,
  startNonWorkSegment,
  stopNonWorkSegment,
  timeLogFromJson,
  timeLogToJson,
  totalExpectedMinutes,
  updateNonWorkSegment,
  withNonWorkTotal,
  type NonWorkSegment,
  type TimeLog,
} from './time-log';

function log(overrides: Partial<TimeLog> = {}): TimeLog {
  return {
    date: '2026-01-15',
    startTime: '08:00:00',
    expectedMinutes: 480,
    lunchMinutes: 0,
    nonWorkMinutes: 0,
    flexMinutes: 0,
    morningOverheadMinutes: 0,
    morningProductiveCommuteMinutes: 0,
    eveningOverheadMinutes: 0,
    eveningProductiveCommuteMinutes: 0,
    overtimeMinutes: 0,
    ...overrides,
  };
}

const hm = (d: Date) => `${d.getHours()}:${String(d.getMinutes()).padStart(2, '0')}`;

describe('leave time', () => {
  test('no commute: start + expected', () => {
    expect(hm(leaveTime(log()))).toBe('16:00');
  });

  test('productive commute subtracts the evening portion', () => {
    // 480 + 20 (morning overhead) − 40 (evening productive) = 460 → 15:40
    expect(hm(leaveTime(log({ morningOverheadMinutes: 20, eveningProductiveCommuteMinutes: 40 })))).toBe(
      '15:40',
    );
  });

  test('odd overhead minutes', () => {
    // 480 + 15 − 25 = 470 → 15:50
    expect(hm(leaveTime(log({ morningOverheadMinutes: 15, eveningProductiveCommuteMinutes: 25 })))).toBe(
      '15:50',
    );
  });

  test('calculateLeaveTime matches the getter', () => {
    const entry = log({ morningOverheadMinutes: 20, eveningProductiveCommuteMinutes: 40 });
    expect(calculateLeaveTime(entry, combineDateAndTime(entry.date, entry.startTime)).getTime()).toBe(
      leaveTime(entry).getTime(),
    );
  });

  test('lunch and non-work extend the leave time', () => {
    expect(hm(leaveTime(log({ lunchMinutes: 30 })))).toBe('16:30');
    expect(hm(leaveTime(log({ nonWorkMinutes: 45 })))).toBe('16:45');
  });

  test('flex withdrawal moves the leave time earlier', () => {
    expect(hm(leaveTime(log({ flexMinutes: 60 })))).toBe('15:00');
  });

  test('leaveTimeWithBreaks overrides lunch and non-work independently', () => {
    const entry = log({ lunchMinutes: 30, nonWorkMinutes: 15 });
    // 480 + 60 lunch + 15 non-work = 555 → 17:15
    expect(hm(leaveTimeWithBreaks(entry, { lunchMinutes: 60 }))).toBe('17:15');
    // 480 + 30 lunch + 60 non-work = 570 → 17:30
    expect(hm(leaveTimeWithBreaks(entry, { nonWorkMinutes: 60 }))).toBe('17:30');
  });
});

describe('overtime', () => {
  test('no end time → 0', () => {
    expect(calculateOvertimeMinutes(log())).toBe(0);
  });

  test('exactly on target → 0', () => {
    expect(calculateOvertimeMinutes(log({ endTime: '16:00:00' }))).toBe(0);
  });

  test('overtime worked → positive', () => {
    expect(calculateOvertimeMinutes(log({ endTime: '16:30:00' }))).toBe(30);
  });

  test('left early → negative', () => {
    expect(calculateOvertimeMinutes(log({ endTime: '15:30:00' }))).toBe(-30);
  });

  test('lunch and non-work are subtracted', () => {
    expect(calculateOvertimeMinutes(log({ endTime: '16:45:00', lunchMinutes: 30, nonWorkMinutes: 15 }))).toBe(
      0,
    );
  });

  test('overhead is included in the expected total', () => {
    expect(
      calculateOvertimeMinutes(log({ endTime: '16:50:00', morningOverheadMinutes: 25, eveningOverheadMinutes: 25 })),
    ).toBe(0);
  });

  test('flex is ignored for final overtime', () => {
    expect(calculateOvertimeMinutes(log({ endTime: '16:00:00', flexMinutes: 60 }))).toBe(0);
  });

  test('totalExpectedMinutes sums expected and total overhead', () => {
    expect(totalExpectedMinutes(log({ morningOverheadMinutes: 25, eveningOverheadMinutes: 25 }))).toBe(530);
  });
});

describe('JSON', () => {
  test('parses per-direction fields', () => {
    const entry = timeLogFromJson({
      id: 'a',
      date: '2026-01-15',
      start_time: '08:00:00',
      expected_minutes: 480,
      overtime_minutes: 0,
      morning_overhead_minutes: 10,
      evening_overhead_minutes: 15,
      morning_productive_commute_minutes: 20,
      evening_productive_commute_minutes: 10,
    });
    expect(entry.morningOverheadMinutes).toBe(10);
    expect(entry.eveningOverheadMinutes).toBe(15);
    expect(overheadMinutes(entry)).toBe(25);
  });

  test('falls back to legacy totals, splitting 50/50', () => {
    const entry = timeLogFromJson({
      date: '2026-01-15',
      start_time: '08:00:00',
      expected_minutes: 480,
      overtime_minutes: 0,
      overhead_minutes: 31,
      productive_commute_minutes: 10,
    });
    expect(entry.morningOverheadMinutes).toBe(15);
    expect(entry.eveningOverheadMinutes).toBe(16);
    expect(entry.morningProductiveCommuteMinutes).toBe(5);
    expect(entry.eveningProductiveCommuteMinutes).toBe(5);
  });

  test('missing non_work_minutes defaults to 0', () => {
    const entry = timeLogFromJson({
      date: '2026-01-15',
      start_time: '08:00:00',
      expected_minutes: 480,
      overtime_minutes: 0,
      overhead_minutes: 0,
    });
    expect(entry.nonWorkMinutes).toBe(0);
  });

  test('round-trips', () => {
    const entry = log({ nonWorkMinutes: 75 });
    const json = timeLogToJson(entry);
    expect(json['non_work_minutes']).toBe(75);
    expect(timeLogFromJson(json).nonWorkMinutes).toBe(75);
  });
});

describe('copyWithTimeLog', () => {
  test('replaces only the given fields', () => {
    const original = log({ morningOverheadMinutes: 25, eveningOverheadMinutes: 25 });
    const copy = copyWithTimeLog(original, { eveningOverheadMinutes: 50 });
    expect(copy.morningOverheadMinutes).toBe(25);
    expect(copy.eveningOverheadMinutes).toBe(50);
    expect(original.eveningOverheadMinutes).toBe(25);
  });
});

describe('non-work segments', () => {
  const at = (time: string) => new Date(`2026-01-15T${time}:00`);

  function segment(overrides: Partial<NonWorkSegment> = {}): NonWorkSegment {
    return { id: 's1', start: null, end: null, minutes: 0, note: null, ...overrides };
  }

  test('segmentMinutes derives timed, running and duration-only values', () => {
    expect(
      segmentMinutes(segment({ start: at('09:00').toISOString(), end: at('09:30').toISOString() })),
    ).toBe(30);
    expect(segmentMinutes(segment({ start: at('09:00').toISOString(), end: null }), at('09:45'))).toBe(
      45,
    );
    expect(segmentMinutes(segment({ minutes: 20 }))).toBe(20);
    expect(segmentIsRunning(segment({ start: at('09:00').toISOString(), end: null }))).toBe(true);
    expect(segmentIsRunning(segment({ minutes: 20 }))).toBe(false);
  });

  test('total and completed minutes come from the segment list', () => {
    const entry = log({
      nonWorkMinutes: 999,
      nonWorkSegments: [
        segment({ id: 'a', start: at('09:00').toISOString(), end: at('09:30').toISOString() }),
        segment({ id: 'b', start: at('10:00').toISOString(), end: null }),
      ],
    });
    expect(completedNonWorkMinutes(entry)).toBe(30);
    expect(nonWorkTotalMinutes(entry, at('10:20'))).toBe(50);
  });

  test('starting and stopping accumulates separate segments', () => {
    let entry = log();
    entry = startNonWorkSegment(entry, at('09:00'));
    expect(nonWorkSegmentsOf(entry)).toHaveLength(1);
    expect(runningNonWorkSegment(entry)).not.toBeNull();

    entry = stopNonWorkSegment(entry, at('09:30'));
    expect(runningNonWorkSegment(entry)).toBeNull();
    expect(entry.nonWorkMinutes).toBe(30);
    expect(entry.nonWorkStartedAt).toBeNull();

    entry = startNonWorkSegment(entry, at('11:00'));
    expect(nonWorkSegmentsOf(entry)).toHaveLength(2);
    entry = stopNonWorkSegment(entry, at('11:45'));

    expect(entry.nonWorkMinutes).toBe(75);
    expect(nonWorkSegmentsOf(entry)).toHaveLength(2);
  });

  test('starting while running is a no-op', () => {
    const entry = startNonWorkSegment(log(), at('09:00'));
    expect(startNonWorkSegment(entry, at('09:05'))).toBe(entry);
  });

  test('stop with no running segment is a no-op', () => {
    const entry = log({ nonWorkMinutes: 15 });
    expect(nonWorkTotalMinutes(stopNonWorkSegment(entry, at('09:30')))).toBe(15);
  });

  test('update and delete act on a single segment', () => {
    let entry = log({
      nonWorkSegments: [
        segment({ id: 'a', minutes: 20 }),
        segment({ id: 'b', minutes: 30 }),
      ],
    });
    entry = updateNonWorkSegment(entry, 'a', { note: 'Coffee' });
    expect(nonWorkSegmentsOf(entry).find((s) => s.id === 'a')!.note).toBe('Coffee');

    entry = deleteNonWorkSegment(entry, 'b');
    expect(nonWorkSegmentsOf(entry).map((s) => s.id)).toEqual(['a']);
    expect(entry.nonWorkMinutes).toBe(20);
  });

  test('withNonWorkTotal preserves timed segments and adjusts the manual portion', () => {
    const entry = log({
      nonWorkSegments: [
        segment({ id: 'timed', start: at('09:00').toISOString(), end: at('09:30').toISOString() }),
      ],
    });
    const updated = withNonWorkTotal(entry, 80);
    expect(nonWorkTotalMinutes(updated)).toBe(80);
    expect(nonWorkSegmentsOf(updated)).toHaveLength(2);
    expect(nonWorkSegmentsOf(updated)[0]!.id).toBe('timed');
    expect(nonWorkSegmentsOf(updated)[1]!.minutes).toBe(50);

    // Cannot drop below the timed total.
    expect(nonWorkTotalMinutes(withNonWorkTotal(entry, 10))).toBe(30);
  });

  test('leave time and overtime use the segment total', () => {
    const entry = log({
      endTime: '16:45:00',
      nonWorkSegments: [manualNonWorkSegment(15), manualNonWorkSegment(30)],
    });
    expect(nonWorkTotalMinutes(entry)).toBe(45);
    expect(leaveTime(entry).getTime()).toBe(combineDateAndTime(entry.date, '08:00:00').getTime() + 525 * 60_000);
    expect(calculateOvertimeMinutes(entry)).toBe(0);
  });

  test('JSON round-trips segments including notes', () => {
    const entry = log({
      nonWorkSegments: [
        segment({ id: 'a', start: at('09:00').toISOString(), end: at('09:30').toISOString(), note: 'Bank' }),
        manualNonWorkSegment(25, 'Errand'),
      ],
    });
    const json = timeLogToJson(entry);
    expect(json['non_work_minutes']).toBe(55);
    const parsed = timeLogFromJson(json);
    expect(parsed.nonWorkSegments).toHaveLength(2);
    expect(parsed.nonWorkSegments![0]!.note).toBe('Bank');
    expect(parsed.nonWorkSegments![1]!.note).toBe('Errand');
    expect(nonWorkTotalMinutes(parsed)).toBe(55);
  });

  test('legacy payloads without segments are hydrated from the totals', () => {
    const completed = timeLogFromJson({
      date: '2026-01-15',
      start_time: '08:00:00',
      expected_minutes: 480,
      overtime_minutes: 0,
      non_work_minutes: 40,
    });
    expect(nonWorkSegmentsOf(completed)).toHaveLength(1);
    expect(nonWorkTotalMinutes(completed)).toBe(40);
    expect(runningNonWorkSegment(completed)).toBeNull();

    const running = timeLogFromJson({
      date: '2026-01-15',
      start_time: '08:00:00',
      expected_minutes: 480,
      overtime_minutes: 0,
      non_work_minutes: 40,
      non_work_started_at: at('13:00').toISOString(),
    });
    expect(nonWorkSegmentsOf(running)).toHaveLength(2);
    expect(runningNonWorkSegment(running)).not.toBeNull();
    expect(running.nonWorkMinutes).toBe(40);
  });
});
