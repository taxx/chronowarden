import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, test, vi } from 'vitest';

import type { NonWorkSegment } from '../lib/domain/time-log';
import { NonWorkSegmentsEditor } from './NonWorkSegmentsEditor';

const date = '2026-01-15';

function segment(overrides: Partial<NonWorkSegment> = {}): NonWorkSegment {
  return { id: 'a', start: null, end: null, minutes: 20, note: null, ...overrides };
}

describe('NonWorkSegmentsEditor', () => {
  test('renders segments with their total', () => {
    render(
      <NonWorkSegmentsEditor
        segments={[segment({ id: 'a', minutes: 30 }), segment({ id: 'b', minutes: 45 })]}
        date={date}
        onChange={() => {}}
      />,
    );
    expect(screen.getByText('1h 15m')).toBeTruthy();
    expect(screen.getAllByText('Manual')).toHaveLength(2);
  });

  test('adds a manual segment', async () => {
    const onChange = vi.fn();
    render(<NonWorkSegmentsEditor segments={[]} date={date} onChange={onChange} />);

    await userEvent.click(screen.getByRole('button', { name: 'Add segment' }));
    fireEvent.change(screen.getByLabelText('Minutes'), { target: { value: '25' } });
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));

    await waitFor(() => expect(onChange).toHaveBeenCalledTimes(1));
    const next = onChange.mock.calls[0]![0] as NonWorkSegment[];
    expect(next).toHaveLength(1);
    expect(next[0]!.minutes).toBe(25);
    expect(next[0]!.start).toBeNull();
  });

  test('edits an existing segment', async () => {
    const onChange = vi.fn();
    render(
      <NonWorkSegmentsEditor segments={[segment({ id: 'a', minutes: 20 })]} date={date} onChange={onChange} />,
    );

    await userEvent.click(screen.getByLabelText('Edit'));
    fireEvent.change(screen.getByLabelText('Minutes'), { target: { value: '40' } });
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));

    await waitFor(() => expect(onChange).toHaveBeenCalledTimes(1));
    const next = onChange.mock.calls[0]![0] as NonWorkSegment[];
    expect(next[0]!.minutes).toBe(40);
  });

  test('attaches a note to a segment', async () => {
    const onChange = vi.fn();
    render(
      <NonWorkSegmentsEditor segments={[segment({ id: 'a', minutes: 20 })]} date={date} onChange={onChange} />,
    );

    await userEvent.click(screen.getByLabelText('Note'));
    await userEvent.type(screen.getByPlaceholderText('Optional note...'), 'School run');
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));

    await waitFor(() => expect(onChange).toHaveBeenCalledTimes(1));
    expect((onChange.mock.calls[0]![0] as NonWorkSegment[])[0]!.note).toBe('School run');
  });

  test('deletes a segment after confirmation', async () => {
    const onChange = vi.fn();
    render(
      <NonWorkSegmentsEditor
        segments={[segment({ id: 'a', minutes: 20 }), segment({ id: 'b', minutes: 30 })]}
        date={date}
        onChange={onChange}
      />,
    );

    await userEvent.click(screen.getAllByLabelText('Delete')[0]!);
    const deletes = await screen.findAllByRole('button', { name: 'Delete' });
    await userEvent.click(deletes[deletes.length - 1]!);

    await waitFor(() => expect(onChange).toHaveBeenCalledTimes(1));
    const next = onChange.mock.calls[0]![0] as NonWorkSegment[];
    expect(next.map((item) => item.id)).toEqual(['b']);
  });

  test('shows Start/Stop only when real-time handlers are provided', async () => {
    const { rerender } = render(
      <NonWorkSegmentsEditor segments={[]} date={date} onChange={() => {}} />,
    );
    expect(screen.queryByRole('button', { name: 'Start' })).toBeNull();

    const onStart = vi.fn();
    rerender(
      <NonWorkSegmentsEditor segments={[]} date={date} onChange={() => {}} onStart={onStart} onStop={() => {}} />,
    );
    await userEvent.click(screen.getByRole('button', { name: 'Start' }));
    expect(onStart).toHaveBeenCalledTimes(1);
  });

  test('shows the minutes slider in the add segment dialog', async () => {
    render(<NonWorkSegmentsEditor segments={[]} date={date} onChange={() => {}} />);

    await userEvent.click(screen.getByRole('button', { name: 'Add segment' }));
    expect(screen.getByLabelText('Minutes')).toBeTruthy();
  });

  test('keeps the slider and note when the clock ticks (no snap-back)', async () => {
    const onChange = vi.fn();
    const { rerender } = render(
      <NonWorkSegmentsEditor
        segments={[]}
        date={date}
        now={new Date('2026-01-15T10:00:00')}
        onChange={onChange}
      />,
    );

    await userEvent.click(screen.getByRole('button', { name: 'Add segment' }));
    fireEvent.change(screen.getByLabelText('Minutes'), { target: { value: '30' } });
    await userEvent.type(screen.getByPlaceholderText('Optional note...'), 'Note');

    // The parent re-renders on its every-second clock.
    rerender(
      <NonWorkSegmentsEditor
        segments={[]}
        date={date}
        now={new Date('2026-01-15T10:00:01')}
        onChange={onChange}
      />,
    );
    expect((screen.getByLabelText('Minutes') as HTMLInputElement).value).toBe('30');

    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(onChange).toHaveBeenCalledTimes(1));
    const next = onChange.mock.calls[0]![0] as NonWorkSegment[];
    expect(next[0]!.minutes).toBe(30);
    expect(next[0]!.note).toBe('Note');
  });
});
