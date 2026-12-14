import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, test, vi } from 'vitest';

import type { TimeLog } from '../lib/domain/time-log';
import { MyDayPage } from './MyDayPage';
import {
  useCreateTimeLog,
  useDeleteTimeLog,
  useTimeLogs,
  useTodayLog,
  useUpdateTimeLog,
} from '../queries/time-logs';
import { usePreferences, useWorkConfig } from '../queries/settings';
import { useTravelPresets } from '../queries/travel-presets';
import { useJourneys, useTransitConfig } from '../queries/transit';

vi.mock('../queries/time-logs', () => ({
  useTodayLog: vi.fn(),
  useTimeLogs: vi.fn(),
  useCreateTimeLog: vi.fn(),
  useUpdateTimeLog: vi.fn(),
  useDeleteTimeLog: vi.fn(),
}));
vi.mock('../queries/settings', () => ({
  useWorkConfig: vi.fn(),
  usePreferences: vi.fn(),
}));
vi.mock('../queries/travel-presets', () => ({
  useTravelPresets: vi.fn(),
}));
vi.mock('../queries/transit', () => ({
  useTransitConfig: vi.fn(),
  useJourneys: vi.fn(),
}));

const mocked = {
  useTodayLog: vi.mocked(useTodayLog),
  useTimeLogs: vi.mocked(useTimeLogs),
  useCreateTimeLog: vi.mocked(useCreateTimeLog),
  useUpdateTimeLog: vi.mocked(useUpdateTimeLog),
  useDeleteTimeLog: vi.mocked(useDeleteTimeLog),
  useWorkConfig: vi.mocked(useWorkConfig),
  usePreferences: vi.mocked(usePreferences),
};

const baseLog: TimeLog = {
  id: 'log-1',
  date: '2026-01-15',
  startTime: '00:00:00',
  expectedMinutes: 480,
  lunchMinutes: 0,
  nonWorkMinutes: 0,
  flexMinutes: 0,
  morningOverheadMinutes: 0,
  morningProductiveCommuteMinutes: 0,
  eveningOverheadMinutes: 0,
  eveningProductiveCommuteMinutes: 0,
  overtimeMinutes: 0,
};

beforeEach(() => {
  vi.clearAllMocks();
  mocked.useTimeLogs.mockReturnValue({ data: [], isLoading: false } as never);
  mocked.useWorkConfig.mockReturnValue({ data: { defaultExpectedMinutes: 480 } } as never);
  mocked.usePreferences.mockReturnValue({
    data: {
      showWeekends: true,
      nonWorkEnabled: true,
      defaultFlexMinutes: 0,
      defaultLunchMinutes: 0,
      sliderStepMinutes: 5,
    },
  } as never);
  vi.mocked(useTravelPresets).mockReturnValue({ data: [], isLoading: false } as never);
  vi.mocked(useTransitConfig).mockReturnValue({
    data: {
      enabled: false,
      workStopId: '',
      workStopName: '',
      homeStopId: '',
      homeStopName: '',
      workSiteId: 0,
      homeSiteId: 0,
      walkHomeMinutes: 5,
      walkWorkMinutes: 5,
    },
  } as never);
  vi.mocked(useJourneys).mockReturnValue({
    data: [],
    isLoading: false,
    refetch: vi.fn(),
  } as never);
  mocked.useCreateTimeLog.mockReturnValue({
    mutateAsync: vi.fn().mockResolvedValue({}),
    isPending: false,
  } as never);
  mocked.useUpdateTimeLog.mockReturnValue({
    mutateAsync: vi.fn().mockResolvedValue({}),
    isPending: false,
  } as never);
  mocked.useDeleteTimeLog.mockReturnValue({
    mutateAsync: vi.fn().mockResolvedValue({}),
    isPending: false,
  } as never);
});

describe('MyDayPage', () => {
  test('starts the day via the start dialog', async () => {
    mocked.useTodayLog.mockReturnValue({ data: null, isLoading: false } as never);
    const mutateAsync = vi.fn().mockResolvedValue({});
    mocked.useCreateTimeLog.mockReturnValue({ mutateAsync, isPending: false } as never);

    render(<MyDayPage />);
    await userEvent.click(screen.getByRole('button', { name: 'Start Day' }));

    const buttons = await screen.findAllByRole('button', { name: 'Start Day' });
    await userEvent.click(buttons[buttons.length - 1]!);

    await waitFor(() => expect(mutateAsync).toHaveBeenCalledTimes(1));
    const payload = mutateAsync.mock.calls[0]![0] as TimeLog;
    expect(payload.expectedMinutes).toBe(480);
    expect(payload.date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(payload.startTime).toMatch(/^\d{2}:\d{2}:\d{2}$/);
  });

  test('shows the leave time and stops the day with computed overtime', async () => {
    mocked.useTodayLog.mockReturnValue({ data: baseLog, isLoading: false } as never);
    const mutateAsync = vi.fn().mockResolvedValue({});
    mocked.useUpdateTimeLog.mockReturnValue({ mutateAsync, isPending: false } as never);

    render(<MyDayPage />);

    expect(screen.getByText('Leave time')).toBeTruthy();
    expect(screen.getByText('08:00')).toBeTruthy();

    await userEvent.click(screen.getByRole('button', { name: 'Stop Day' }));
    const buttons = await screen.findAllByRole('button', { name: 'Stop Day' });
    await userEvent.click(buttons[buttons.length - 1]!);

    await waitFor(() => expect(mutateAsync).toHaveBeenCalledTimes(1));
    const call = mutateAsync.mock.calls[0]![0] as { id: string; fields: Record<string, unknown> };
    expect(call.id).toBe('log-1');
    expect(call.fields['end_time']).toMatch(/^\d{2}:\d{2}:\d{2}$/);
    expect(typeof call.fields['overtime_minutes']).toBe('number');
  });

  test('applies the configured slider step when editing a completed day', async () => {
    mocked.usePreferences.mockReturnValue({
      data: {
        showWeekends: true,
        nonWorkEnabled: true,
        defaultFlexMinutes: 0,
        defaultLunchMinutes: 0,
        sliderStepMinutes: 15,
      },
    } as never);
    mocked.useTodayLog.mockReturnValue({
      data: { ...baseLog, endTime: '16:00:00', overtimeMinutes: 0 },
      isLoading: false,
    } as never);

    render(<MyDayPage />);
    await userEvent.click(screen.getByRole('button', { name: 'Edit' }));

    const lunch = await screen.findByLabelText('Lunch minutes');
    expect((lunch as HTMLInputElement).step).toBe('15');
  });

  test('shows the time bank total from all logs', () => {
    mocked.useTodayLog.mockReturnValue({ data: baseLog, isLoading: false } as never);
    mocked.useTimeLogs.mockReturnValue({
      data: [
        { ...baseLog, id: 'a', overtimeMinutes: 30 },
        { ...baseLog, id: 'b', overtimeMinutes: -15 },
      ],
      isLoading: false,
    } as never);

    render(<MyDayPage />);
    expect(screen.getByText('+15 min')).toBeTruthy();
  });

  test('starts a new non-work segment', async () => {
    mocked.useTodayLog.mockReturnValue({ data: baseLog, isLoading: false } as never);
    const mutateAsync = vi.fn().mockResolvedValue({});
    mocked.useUpdateTimeLog.mockReturnValue({ mutateAsync, isPending: false } as never);

    render(<MyDayPage />);
    const starts = screen.getAllByRole('button', { name: 'Start' });
    await userEvent.click(starts[starts.length - 1]!);

    await waitFor(() => expect(mutateAsync).toHaveBeenCalledTimes(1));
    const fields = mutateAsync.mock.calls[0]![0].fields as Record<string, unknown>;
    expect(typeof fields['non_work_started_at']).toBe('string');
    expect(fields['non_work_segments']).toHaveLength(1);
  });

  test('stopping non-work keeps earlier segments and accumulates', async () => {
    const runningLog: TimeLog = {
      ...baseLog,
      nonWorkMinutes: 30,
      nonWorkStartedAt: new Date(Date.now() - 10 * 60_000).toISOString(),
      nonWorkSegments: [
        {
          id: 'a',
          start: '2026-01-15T09:00:00.000Z',
          end: '2026-01-15T09:30:00.000Z',
          minutes: 30,
          note: null,
        },
        {
          id: 'b',
          start: new Date(Date.now() - 10 * 60_000).toISOString(),
          end: null,
          minutes: 0,
          note: null,
        },
      ],
    };
    mocked.useTodayLog.mockReturnValue({ data: runningLog, isLoading: false } as never);
    const mutateAsync = vi.fn().mockResolvedValue({});
    mocked.useUpdateTimeLog.mockReturnValue({ mutateAsync, isPending: false } as never);

    render(<MyDayPage />);
    await userEvent.click(screen.getByRole('button', { name: 'Stop' }));

    await waitFor(() => expect(mutateAsync).toHaveBeenCalledTimes(1));
    const fields = mutateAsync.mock.calls[0]![0].fields as Record<string, unknown>;
    const segments = fields['non_work_segments'] as { end: string | null }[];
    expect(segments).toHaveLength(2);
    expect(segments[1]!.end).not.toBeNull();
    expect(fields['non_work_started_at']).toBeNull();
    expect(fields['non_work_minutes'] as number).toBeGreaterThanOrEqual(30);
  });

  test('adds a note to a single segment', async () => {
    const notedLog: TimeLog = {
      ...baseLog,
      nonWorkMinutes: 30,
      nonWorkSegments: [
        {
          id: 'a',
          start: '2026-01-15T09:00:00.000Z',
          end: '2026-01-15T09:30:00.000Z',
          minutes: 30,
          note: null,
        },
      ],
    };
    mocked.useTodayLog.mockReturnValue({ data: notedLog, isLoading: false } as never);
    const mutateAsync = vi.fn().mockResolvedValue({});
    mocked.useUpdateTimeLog.mockReturnValue({ mutateAsync, isPending: false } as never);

    render(<MyDayPage />);
    await userEvent.click(screen.getByLabelText('Note'));
    await userEvent.type(screen.getByPlaceholderText('Optional note...'), 'Bank errand');
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));

    await waitFor(() => expect(mutateAsync).toHaveBeenCalledTimes(1));
    const fields = mutateAsync.mock.calls[0]![0].fields as Record<string, unknown>;
    const segments = fields['non_work_segments'] as { note: string | null }[];
    expect(segments[0]!.note).toBe('Bank errand');
  });

  test('adds a manual non-work segment', async () => {
    mocked.useTodayLog.mockReturnValue({ data: baseLog, isLoading: false } as never);
    const mutateAsync = vi.fn().mockResolvedValue({});
    mocked.useUpdateTimeLog.mockReturnValue({ mutateAsync, isPending: false } as never);

    render(<MyDayPage />);
    await userEvent.click(screen.getByRole('button', { name: 'Add segment' }));
    fireEvent.change(screen.getByLabelText('Minutes'), { target: { value: '25' } });
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));

    await waitFor(() => expect(mutateAsync).toHaveBeenCalledTimes(1));
    const fields = mutateAsync.mock.calls[0]![0].fields as Record<string, unknown>;
    const segments = fields['non_work_segments'] as { start: null; minutes: number }[];
    expect(segments).toHaveLength(1);
    expect(segments[0]!.minutes).toBe(25);
    expect(fields['non_work_minutes']).toBe(25);
  });
});
