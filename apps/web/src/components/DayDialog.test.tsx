import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, test, vi } from 'vitest';

import { DayDialog, type DayFormValues } from './DayDialog';
import type { TimeLog } from '../lib/domain/time-log';

const initial: TimeLog = {
  id: 'log-1',
  date: '2026-01-15',
  startTime: '08:00:00',
  endTime: '16:30:00',
  expectedMinutes: 480,
  lunchMinutes: 30,
  nonWorkMinutes: 30,
  flexMinutes: 0,
  morningOverheadMinutes: 0,
  morningProductiveCommuteMinutes: 0,
  eveningOverheadMinutes: 0,
  eveningProductiveCommuteMinutes: 0,
  overtimeMinutes: 0,
  nonWorkSegments: [{ id: 'a', start: null, end: null, minutes: 30, note: 'Bank' }],
};

describe('DayDialog non-work segments', () => {
  test('shows existing segments (with notes) and no minutes slider', () => {
    render(
      <DayDialog open onClose={() => {}} initial={initial} defaultExpectedMinutes={480} onSubmit={() => {}} />,
    );
    expect(screen.getByText(/Bank/)).toBeTruthy();
    expect(screen.queryByText('Non-work minutes')).toBeNull();
    expect(screen.getByRole('button', { name: 'Add segment' })).toBeTruthy();
  });

  test('submits the segments with the day', async () => {
    const onSubmit = vi.fn();
    render(
      <DayDialog open onClose={() => {}} initial={initial} defaultExpectedMinutes={480} onSubmit={onSubmit} />,
    );

    await userEvent.click(screen.getByRole('button', { name: 'Save' }));

    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
    const values = onSubmit.mock.calls[0]![0] as DayFormValues;
    expect(values.nonWorkSegments).toHaveLength(1);
    expect(values.nonWorkSegments[0]!.note).toBe('Bank');
  });

  test('requires an end time for a past day', async () => {
    const onSubmit = vi.fn();
    render(
      <DayDialog
        open
        onClose={() => {}}
        initial={{ ...initial, date: '2020-01-01', endTime: null }}
        defaultExpectedMinutes={480}
        onSubmit={onSubmit}
      />,
    );

    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(screen.getByText('Enter an end time')).toBeTruthy());
    expect(onSubmit).not.toHaveBeenCalled();
  });

  test('rejects an end time before the start time', async () => {
    const onSubmit = vi.fn();
    render(
      <DayDialog
        open
        onClose={() => {}}
        initial={{ ...initial, startTime: '16:00:00', endTime: '08:00:00' }}
        defaultExpectedMinutes={480}
        onSubmit={onSubmit}
      />,
    );

    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(screen.getByText('End time must be after start time')).toBeTruthy());
    expect(onSubmit).not.toHaveBeenCalled();
  });
});
