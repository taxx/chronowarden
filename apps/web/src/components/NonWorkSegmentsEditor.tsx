import { useState } from 'react';
import { Briefcase, Clock, NotebookPen, Pencil, Play, Plus, Square, Trash2 } from 'lucide-react';

import { useT } from '../i18n';
import { formatClock } from '../lib/date';
import {
  combineDateAndTime,
  manualNonWorkSegment,
  newNonWorkSegmentId,
  segmentIsRunning,
  segmentMinutes,
  type NonWorkSegment,
} from '../lib/domain/time-log';
import { formatDurationMinutes } from '../lib/format';
import {
  MinutesDialog,
  NonWorkSegmentDialog,
  NoteDialog,
  type NonWorkSegmentValues,
} from './day-dialogs';
import { Button, ConfirmDialog } from './ui';

/**
 * Controlled non-work segment editor, shared by My Day and the add/edit day
 * dialog. It owns the per-segment add/edit/note/delete dialogs and reports the
 * new list through `onChange`; the parent decides when to persist it (My Day
 * writes immediately, the day dialog buffers until Save).
 */
export function NonWorkSegmentsEditor({
  segments,
  date,
  now,
  onChange,
  busy,
  onStart,
  onStop,
  sliderStep = 5,
  testId = 'non-work-section',
}: {
  segments: NonWorkSegment[];
  /** The log's date, used to turn HH:MM into ISO timestamps. */
  date: string;
  /** Clock for the running segment's elapsed time. */
  now?: Date;
  onChange: (segments: NonWorkSegment[]) => void;
  busy?: boolean;
  /** When provided, renders the real-time Start/Stop controls (My Day). */
  onStart?: () => void;
  onStop?: () => void;
  sliderStep?: number;
  testId?: string;
}) {
  const t = useT();
  const [editing, setEditing] = useState<{ id: string | null } | null>(null);
  const [noteId, setNoteId] = useState<string | null>(null);
  const [deleteId, setDeleteId] = useState<string | null>(null);
  const [addMinutesOpen, setAddMinutesOpen] = useState(false);
  const clock = now ?? new Date();

  const running = segments.some(segmentIsRunning);
  const total = segments.reduce((sum, segment) => sum + segmentMinutes(segment, clock), 0);
  const editingSegment = editing?.id
    ? (segments.find((segment) => segment.id === editing.id) ?? null)
    : null;

  function segmentFromValues(values: NonWorkSegmentValues): Omit<NonWorkSegment, 'id'> {
    const start = values.startTime
      ? combineDateAndTime(date, `${values.startTime}:00`).toISOString()
      : null;
    const end =
      start && values.endTime
        ? combineDateAndTime(date, `${values.endTime}:00`).toISOString()
        : null;
    return { start, end, minutes: values.minutes, note: values.note.trim() || null };
  }

  function saveSegment(values: NonWorkSegmentValues) {
    const fields = segmentFromValues(values);
    const next = editing?.id
      ? segments.map((segment) => (segment.id === editing.id ? { ...segment, ...fields } : segment))
      : [...segments, { id: newNonWorkSegmentId(), ...fields }];
    setEditing(null);
    onChange(next);
  }

  function saveNote(note: string) {
    if (!noteId) return;
    const next = segments.map((segment) =>
      segment.id === noteId ? { ...segment, note: note.trim() || null } : segment,
    );
    setNoteId(null);
    onChange(next);
  }

  function removeSegment() {
    if (!deleteId) return;
    const next = segments.filter((segment) => segment.id !== deleteId);
    setDeleteId(null);
    onChange(next);
  }

  return (
    <div data-testid={testId} className="rounded-lg border border-border px-3 py-2">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-sm">
          <Briefcase className="h-4 w-4 text-muted-foreground" />
          <span className="font-medium">{t('Non-work time')}</span>
        </div>
        <span className="text-sm font-medium">{formatDurationMinutes(total)}</span>
      </div>

      {segments.length > 0 ? (
        <ul className="mt-2 space-y-1">
          {segments.map((segment) => (
            <li
              key={segment.id}
              className="flex items-center justify-between gap-2 rounded-md bg-muted/40 px-2 py-1 text-sm"
            >
              <div className="flex min-w-0 items-baseline gap-2">
                <span className="font-mono tabular-nums text-muted-foreground">
                  {segment.start
                    ? `${formatClock(new Date(segment.start))}–${segment.end ? formatClock(new Date(segment.end)) : '…'}`
                    : t('Manual')}
                </span>
                <span
                  className={
                    'font-medium ' + (segmentIsRunning(segment) ? 'tabular-nums text-primary' : '')
                  }
                >
                  {formatDurationMinutes(segmentMinutes(segment, clock))}
                </span>
                {segment.note ? (
                  <span className="truncate text-xs text-muted-foreground">· {segment.note}</span>
                ) : null}
              </div>
              <div className="flex shrink-0 items-center">
                <Button
                  size="sm"
                  variant="ghost"
                  aria-label={t('Note')}
                  onClick={() => setNoteId(segment.id)}
                >
                  <NotebookPen className="h-3 w-3" />
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  aria-label={t('Edit')}
                  onClick={() => setEditing({ id: segment.id })}
                >
                  <Pencil className="h-3 w-3" />
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  aria-label={t('Delete')}
                  onClick={() => setDeleteId(segment.id)}
                >
                  <Trash2 className="h-3 w-3" />
                </Button>
              </div>
            </li>
          ))}
        </ul>
      ) : (
        <p className="mt-1 text-xs text-muted-foreground">{t('No non-work segments yet')}</p>
      )}

      <div className="mt-2 flex flex-wrap gap-2">
        {onStart && onStop ? (
          running ? (
            <Button size="sm" variant="destructive" onClick={onStop} disabled={busy}>
              <Square className="h-3 w-3" />
              {t('Stop')}
            </Button>
          ) : (
            <Button size="sm" variant="secondary" onClick={onStart} disabled={busy}>
              <Play className="h-3 w-3" />
              {t('Start')}
            </Button>
          )
        ) : null}
        <Button size="sm" variant="ghost" type="button" onClick={() => setEditing({ id: null })}>
          <Plus className="h-3 w-3" />
          {t('Add segment')}
        </Button>
        <Button
          size="sm"
          variant="secondary"
          type="button"
          onClick={() => setAddMinutesOpen(true)}
        >
          <Clock className="h-3 w-3" />
          {t('Add time')}
        </Button>
      </div>

      <MinutesDialog
        open={addMinutesOpen}
        onClose={() => setAddMinutesOpen(false)}
        title={t('Add non-working time')}
        value={0}
        max={240}
        step={sliderStep}
        onSave={(minutes) => {
          setAddMinutesOpen(false);
          if (minutes <= 0) return;
          onChange([...segments, manualNonWorkSegment(minutes)]);
        }}
      />

      <NonWorkSegmentDialog
        open={editing != null}
        onClose={() => setEditing(null)}
        initial={editingSegment}
        busy={busy}
        onSubmit={saveSegment}
        onDelete={
          editingSegment
            ? () => {
                setEditing(null);
                setDeleteId(editingSegment.id);
              }
            : undefined
        }
      />
      <NoteDialog
        open={noteId != null}
        onClose={() => setNoteId(null)}
        value={segments.find((segment) => segment.id === noteId)?.note ?? ''}
        onSave={saveNote}
      />
      <ConfirmDialog
        open={deleteId != null}
        title={t('Delete non-work segment')}
        description={t('Delete this non-work segment? This cannot be undone.')}
        onClose={() => setDeleteId(null)}
        busy={busy}
        onConfirm={removeSegment}
      />
    </div>
  );
}
