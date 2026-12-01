import { useState, type ReactNode } from 'react';
import { Briefcase, Coffee, NotebookPen, Pencil, Play, Plus, Route, Square, Trash2 } from 'lucide-react';

import { DayDialog, type DayFormValues } from '../components/DayDialog';
import {
  CommuteDialog,
  MinutesDialog,
  NonWorkSegmentDialog,
  NoteDialog,
  StartDayDialog,
  StopDayDialog,
  type NonWorkSegmentValues,
  type StartDayValues,
  type StopDayValues,
} from '../components/day-dialogs';
import { MyDayTransitCard } from '../components/MyDayTransitCard';
import { Badge, Button, Card, CardContent, CardHeader, ConfirmDialog } from '../components/ui';
import { useNow } from '../hooks/useNow';
import { useT } from '../i18n';
import { formatClock, toDateStr } from '../lib/date';
import type { TravelPreset } from '../lib/domain/travel-preset';
import {
  calculateOvertimeMinutes,
  combineDateAndTime,
  copyWithTimeLog,
  deleteNonWorkSegment,
  leaveTimeWithBreaks,
  newNonWorkSegmentId,
  nonWorkSegmentsOf,
  nonWorkSegmentsToJson,
  nonWorkTotalMinutes,
  overheadMinutes,
  productiveCommuteMinutes,
  runningNonWorkSegment,
  segmentIsRunning,
  segmentMinutes,
  startNonWorkSegment,
  stopNonWorkSegment,
  updateNonWorkSegment,
  withNonWorkSegments,
  withNonWorkTotal,
  type NonWorkSegment,
  type TimeLog,
} from '../lib/domain/time-log';
import { expectedMinutesForDate, type WorkConfig } from '../lib/domain/work-config';
import { defaultTransitConfig } from '../lib/domain/transit-config';
import { formatDurationMinutes, formatSignedMinutes, overtimeTextClass } from '../lib/format';
import { usePreferences, useWorkConfig } from '../queries/settings';
import { useTransitConfig } from '../queries/transit';
import { getLastPresetId, setLastPresetId } from '../services/last-preset';
import { defaultPreferences } from '../services/settings';
import { CardSkeleton } from '../components/skeletons';
import {
  useCreateTimeLog,
  useDeleteTimeLog,
  useTimeLogs,
  useTodayLog,
  useUpdateTimeLog,
} from '../queries/time-logs';
import { useTravelPresets } from '../queries/travel-presets';
import { useToastStore } from '../state/toast';

const DEFAULT_CONFIG: WorkConfig = { defaultExpectedMinutes: 480 };

function minutesSince(iso: string, now: Date): number {
  return Math.max(0, Math.round((now.getTime() - new Date(iso).getTime()) / 60_000));
}

function secondsSince(start: Date, now: Date): number {
  return Math.max(0, Math.floor((now.getTime() - start.getTime()) / 1000));
}

function formatHms(seconds: number): string {
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = seconds % 60;
  return [h, m, s].map((part) => String(part).padStart(2, '0')).join(':');
}

function Stat({ label, value, tone }: { label: string; value: string; tone?: string }) {
  return (
    <div>
      <dt className="text-xs uppercase tracking-wide text-muted-foreground">{label}</dt>
      <dd className={'mt-0.5 text-lg font-semibold ' + (tone ?? '')}>{value}</dd>
    </div>
  );
}

type DialogKind = null | 'start' | 'stop' | 'lunch' | 'flex' | 'note' | 'commute' | 'edit' | 'delete';

export function MyDayPage() {
  const t = useT();
  const now = useNow(1000);

  const todayQuery = useTodayLog();
  const logsQuery = useTimeLogs();
  const workConfigQuery = useWorkConfig();
  const prefsQuery = usePreferences();
  const createLog = useCreateTimeLog();
  const updateLog = useUpdateTimeLog();
  const deleteLog = useDeleteTimeLog();
  const presetsQuery = useTravelPresets();
  const transitConfigQuery = useTransitConfig();
  const pushToast = useToastStore((state) => state.push);

  const [dialog, setDialog] = useState<DialogKind>(null);
  const [segmentDialog, setSegmentDialog] = useState<{ id: string | null } | null>(null);
  const [noteSegmentId, setNoteSegmentId] = useState<string | null>(null);
  const [deleteSegmentId, setDeleteSegmentId] = useState<string | null>(null);
  const [selectedPresetId, setSelectedPresetId] = useState(() => getLastPresetId());

  const today = todayQuery.data ?? null;
  const logs = logsQuery.data ?? [];
  const config = workConfigQuery.data ?? DEFAULT_CONFIG;
  const prefs = prefsQuery.data ?? defaultPreferences;
  const timeBank = logs.reduce((sum, log) => sum + log.overtimeMinutes, 0);
  const presets = presetsQuery.data ?? [];
  const transitConfig = transitConfigQuery.data ?? defaultTransitConfig;
  const selectedPreset = presets.find((preset) => preset.id === selectedPresetId) ?? presets[0] ?? null;

  const lunchActive =
    today?.lunchStartedAt != null
      ? Math.max(today.lunchMinutes, minutesSince(today.lunchStartedAt, now))
      : (today?.lunchMinutes ?? 0);
  const segments = today ? nonWorkSegmentsOf(today) : [];
  const nonWorkTotal = today ? nonWorkTotalMinutes(today, now) : 0;

  const leave = today
    ? leaveTimeWithBreaks(today, { lunchMinutes: lunchActive, nonWorkMinutes: nonWorkTotal })
    : null;

  if (todayQuery.isLoading) {
    return (
      <div className="space-y-4">
        <CardSkeleton lines={2} />
        <CardSkeleton lines={1} />
      </div>
    );
  }

  async function run(action: () => Promise<unknown>, successMessage?: string) {
    try {
      await action();
      if (successMessage) pushToast(successMessage, 'success');
    } catch {
      pushToast(t('Could not save'), 'error');
    } finally {
      setDialog(null);
    }
  }

  const id = today?.id ?? null;
  const patch = (fields: Record<string, unknown>) => {
    if (!id) return Promise.resolve();
    return updateLog.mutateAsync({ id, fields });
  };

  /** Persist the segment list and its derived mirrors. */
  function applySegments(next: TimeLog) {
    void run(
      () =>
        patch({
          non_work_minutes: next.nonWorkMinutes,
          non_work_started_at: next.nonWorkStartedAt ?? null,
          non_work_segments: nonWorkSegmentsToJson(next.nonWorkSegments ?? []),
        }),
      t('Saved'),
    );
  }

  function startDay(values: StartDayValues) {
    const preset = presets.find((p) => p.id === values.presetId) ?? selectedPreset;
    setLastPresetId(values.presetId);
    setSelectedPresetId(values.presetId);
    const log = withNonWorkTotal(
      {
        date: toDateStr(now),
        startTime: `${values.startTime}:00`,
        expectedMinutes: values.expectedMinutes,
        lunchMinutes: values.lunchMinutes,
        nonWorkMinutes: 0,
        flexMinutes: values.flexMinutes,
        morningOverheadMinutes: preset?.morningOverheadMinutes ?? 0,
        morningProductiveCommuteMinutes: preset?.morningProductiveCommuteMinutes ?? 0,
        eveningOverheadMinutes: preset?.eveningOverheadMinutes ?? 0,
        eveningProductiveCommuteMinutes: preset?.eveningProductiveCommuteMinutes ?? 0,
        overtimeMinutes: 0,
        note: values.note,
      },
      values.nonWorkMinutes,
    );
    void run(() => createLog.mutateAsync(log), t('Saved'));
  }

  function stopDay(values: StopDayValues) {
    if (!today) return;
    const endTime = `${values.endTime}:00`;
    // Close a running non-work segment at the day's end time.
    const closed = runningNonWorkSegment(today)
      ? stopNonWorkSegment(today, combineDateAndTime(today.date, endTime))
      : today;
    const next = copyWithTimeLog(closed, {
      endTime,
      lunchMinutes: values.lunchMinutes,
      note: values.note,
      lunchStartedAt: null,
    });
    void run(
      () =>
        patch({
          end_time: endTime,
          lunch_minutes: values.lunchMinutes,
          note: values.note,
          lunch_started_at: null,
          non_work_minutes: next.nonWorkMinutes,
          non_work_started_at: next.nonWorkStartedAt ?? null,
          non_work_segments: nonWorkSegmentsToJson(next.nonWorkSegments ?? []),
          overtime_minutes: calculateOvertimeMinutes(next),
        }),
      t('Saved'),
    );
  }

  function editDay(values: DayFormValues) {
    if (!today) return;
    const endTime = values.endTime || null;
    const next = copyWithTimeLog(withNonWorkTotal(today, values.nonWorkMinutes), {
      startTime: values.startTime,
      endTime,
      expectedMinutes: values.expectedMinutes,
      lunchMinutes: values.lunchMinutes,
      note: values.note,
    });
    void run(
      () =>
        patch({
          start_time: values.startTime,
          end_time: endTime,
          expected_minutes: values.expectedMinutes,
          lunch_minutes: values.lunchMinutes,
          non_work_minutes: next.nonWorkMinutes,
          non_work_started_at: next.nonWorkStartedAt ?? null,
          non_work_segments: nonWorkSegmentsToJson(next.nonWorkSegments ?? []),
          note: values.note,
          overtime_minutes: calculateOvertimeMinutes(next),
        }),
      t('Saved'),
    );
  }

  function startLunch() {
    void run(() => patch({ lunch_started_at: now.toISOString() }));
  }

  function stopLunch() {
    const minutes = today?.lunchStartedAt ? minutesSince(today.lunchStartedAt, now) : 0;
    void run(() => patch({ lunch_minutes: minutes, lunch_started_at: null }));
  }

  function startNonWork() {
    if (!today) return;
    applySegments(startNonWorkSegment(today, now));
  }

  function stopNonWork() {
    if (!today) return;
    applySegments(stopNonWorkSegment(today, now));
  }

  /** Build a segment (minus id) from the dialog values. */
  function segmentFromValues(values: NonWorkSegmentValues): Omit<NonWorkSegment, 'id'> {
    if (!today) return { start: null, end: null, minutes: values.minutes, note: null };
    const start = values.startTime
      ? combineDateAndTime(today.date, `${values.startTime}:00`).toISOString()
      : null;
    const end = start && values.endTime
      ? combineDateAndTime(today.date, `${values.endTime}:00`).toISOString()
      : null;
    return { start, end, minutes: values.minutes, note: values.note.trim() || null };
  }

  function saveSegment(values: NonWorkSegmentValues) {
    if (!today) return;
    const fields = segmentFromValues(values);
    const next = segmentDialog?.id
      ? updateNonWorkSegment(today, segmentDialog.id, fields)
      : withNonWorkSegments(today, [...segments, { id: newNonWorkSegmentId(), ...fields }]);
    setSegmentDialog(null);
    applySegments(next);
  }

  function saveSegmentNote(note: string) {
    if (!today || !noteSegmentId) return;
    const next = updateNonWorkSegment(today, noteSegmentId, { note: note.trim() || null });
    setNoteSegmentId(null);
    applySegments(next);
  }

  function removeSegment() {
    if (!today || !deleteSegmentId) return;
    const next = deleteNonWorkSegment(today, deleteSegmentId);
    setDeleteSegmentId(null);
    applySegments(next);
  }

  function applyCommute(preset: TravelPreset) {
    setLastPresetId(preset.id ?? '');
    setSelectedPresetId(preset.id ?? '');
    void run(
      () =>
        patch({
          morning_overhead_minutes: preset.morningOverheadMinutes,
          morning_productive_commute_minutes: preset.morningProductiveCommuteMinutes,
          evening_overhead_minutes: preset.eveningOverheadMinutes,
          evening_productive_commute_minutes: preset.eveningProductiveCommuteMinutes,
        }),
      t('Saved'),
    );
  }

  const expectedToday = expectedMinutesForDate(config, now);
  const editingSegment = segmentDialog?.id
    ? (segments.find((segment) => segment.id === segmentDialog.id) ?? null)
    : null;

  return (
    <div className="space-y-4">
      {!today ? (
        <Card>
          <CardContent className="text-center">
            <div className="mx-auto grid h-12 w-12 place-items-center rounded-full bg-primary/10 text-primary">
              <Play className="h-5 w-5" />
            </div>
            <h1 className="mt-3 text-xl font-semibold">{t('Today has not started')}</h1>
            <p className="mt-1 text-sm text-muted-foreground">
              {t('Expected today')}: {formatDurationMinutes(expectedToday)}
              {selectedPreset ? ` · ${selectedPreset.name}` : ''}
            </p>
            <Button className="mt-5 w-full sm:w-auto" onClick={() => setDialog('start')}>
              <Play className="h-4 w-4" />
              {t('Start Day')}
            </Button>
          </CardContent>
        </Card>
      ) : today.endTime == null ? (
        <ActiveDayCard
          log={today}
          now={now}
          leave={leave!}
          lunchActive={lunchActive}
          nonWorkTotal={nonWorkTotal}
          segments={segments}
          showNonWork={prefs.nonWorkEnabled}
          onStartLunch={startLunch}
          onStopLunch={stopLunch}
          onStartNonWork={startNonWork}
          onStopNonWork={stopNonWork}
          onAddSegment={() => setSegmentDialog({ id: null })}
          onEditSegment={(segmentId) => setSegmentDialog({ id: segmentId })}
          onNoteSegment={setNoteSegmentId}
          onDeleteSegment={setDeleteSegmentId}
          onAdjustLunch={() => setDialog('lunch')}
          onAdjustFlex={() => setDialog('flex')}
          onEditNote={() => setDialog('note')}
          onChangeCommute={() => setDialog('commute')}
          onStopDay={() => setDialog('stop')}
        />
      ) : (
        <CompletedDayCard
          log={today}
          onEdit={() => setDialog('edit')}
          onDelete={() => setDialog('delete')}
        />
      )}

      <MyDayTransitCard
        now={now}
        log={today}
        presets={presets}
        config={transitConfig}
        showWeekends={prefs.showWeekends}
        lastPresetId={selectedPresetId}
      />

      <Card>
        <CardHeader title={t('Time bank')} />
        <CardContent>
          <p className={'whitespace-nowrap text-3xl font-semibold ' + overtimeTextClass(timeBank)}>
            {formatSignedMinutes(timeBank)}
          </p>
        </CardContent>
      </Card>

      <StartDayDialog
        open={dialog === 'start'}
        onClose={() => setDialog(null)}
        expectedMinutes={expectedToday}
        presets={presets}
        defaultPresetId={selectedPreset?.id ?? ''}
        defaultFlex={prefs.defaultFlexMinutes}
        defaultLunch={prefs.defaultLunchMinutes}
        showNonWork={prefs.nonWorkEnabled}
        sliderStep={prefs.sliderStepMinutes}
        busy={createLog.isPending}
        onSubmit={startDay}
      />

      {today ? (
        <StopDayDialog
          open={dialog === 'stop'}
          onClose={() => setDialog(null)}
          lunchMinutes={today.lunchMinutes}
          note={today.note ?? ''}
          sliderStep={prefs.sliderStepMinutes}
          busy={updateLog.isPending}
          onSubmit={stopDay}
        />
      ) : null}

      {today ? (
        <>
          <MinutesDialog
            open={dialog === 'lunch'}
            onClose={() => setDialog(null)}
            title={t('Adjust lunch')}
            value={today.lunchMinutes}
            max={240}
            step={prefs.sliderStepMinutes}
            onSave={(minutes) => void run(() => patch({ lunch_minutes: minutes }), t('Saved'))}
          />
          <MinutesDialog
            open={dialog === 'flex'}
            onClose={() => setDialog(null)}
            title={t('Banked time to withdraw')}
            value={today.flexMinutes}
            max={240}
            step={prefs.sliderStepMinutes}
            onSave={(minutes) => void run(() => patch({ flex_minutes: minutes }), t('Saved'))}
          />
          <NoteDialog
            open={dialog === 'note'}
            onClose={() => setDialog(null)}
            value={today.note ?? ''}
            onSave={(note) => void run(() => patch({ note }), t('Saved'))}
          />
          <NonWorkSegmentDialog
            open={segmentDialog != null}
            onClose={() => setSegmentDialog(null)}
            initial={editingSegment}
            busy={updateLog.isPending}
            onSubmit={saveSegment}
            onDelete={
              editingSegment
                ? () => {
                    setSegmentDialog(null);
                    setDeleteSegmentId(editingSegment.id);
                  }
                : undefined
            }
          />
          <NoteDialog
            open={noteSegmentId != null}
            onClose={() => setNoteSegmentId(null)}
            value={segments.find((segment) => segment.id === noteSegmentId)?.note ?? ''}
            onSave={saveSegmentNote}
          />
          <ConfirmDialog
            open={deleteSegmentId != null}
            title={t('Delete non-work segment')}
            description={t('Delete this non-work segment? This cannot be undone.')}
            onClose={() => setDeleteSegmentId(null)}
            busy={updateLog.isPending}
            onConfirm={removeSegment}
          />
          <CommuteDialog
            open={dialog === 'commute'}
            onClose={() => setDialog(null)}
            presets={presets}
            onApply={applyCommute}
          />
          <DayDialog
            open={dialog === 'edit'}
            onClose={() => setDialog(null)}
            initial={today}
            defaultExpectedMinutes={expectedToday}
            onSubmit={editDay}
          />
          <ConfirmDialog
            open={dialog === 'delete'}
            title={t('Delete day')}
            description={t('Permanently delete the entry for {date}? This cannot be undone.', { date: today.date })}
            onClose={() => setDialog(null)}
            busy={deleteLog.isPending}
            onConfirm={() => {
              if (!today.id) return;
              void run(() => deleteLog.mutateAsync(today.id!), t('Saved'));
            }}
          />
        </>
      ) : null}
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* Active day                                                                 */
/* -------------------------------------------------------------------------- */

function ActiveDayCard({
  log,
  now,
  leave,
  lunchActive,
  nonWorkTotal,
  segments,
  showNonWork,
  onStartLunch,
  onStopLunch,
  onStartNonWork,
  onStopNonWork,
  onAddSegment,
  onEditSegment,
  onNoteSegment,
  onDeleteSegment,
  onAdjustLunch,
  onAdjustFlex,
  onEditNote,
  onChangeCommute,
  onStopDay,
}: {
  log: TimeLog;
  now: Date;
  leave: Date;
  lunchActive: number;
  nonWorkTotal: number;
  segments: NonWorkSegment[];
  showNonWork: boolean;
  onStartLunch: () => void;
  onStopLunch: () => void;
  onStartNonWork: () => void;
  onStopNonWork: () => void;
  onAddSegment: () => void;
  onEditSegment: (id: string) => void;
  onNoteSegment: (id: string) => void;
  onDeleteSegment: (id: string) => void;
  onAdjustLunch: () => void;
  onAdjustFlex: () => void;
  onEditNote: () => void;
  onChangeCommute: () => void;
  onStopDay: () => void;
}) {
  const t = useT();
  const start = new Date(`${log.date}T${log.startTime}`);
  const elapsedSeconds = secondsSince(start, now);
  const remainingMinutes = Math.round((leave.getTime() - now.getTime()) / 60_000);
  const isPast = remainingMinutes < 0;
  const netLeave = new Date(leave.getTime() - (lunchActive + nonWorkTotal) * 60_000);
  const netRemaining = Math.round((netLeave.getTime() - now.getTime()) / 60_000);

  return (
    <Card>
      <CardContent>
        <div className="flex items-center justify-between gap-3">
          <h1 className="text-xl font-semibold">
            {isPast ? t("You're free to go!") : t('Day is active')}
          </h1>
          <Badge variant={isPast ? 'success' : 'secondary'}>{isPast ? t('Done') : t('Working')}</Badge>
        </div>

        <p className="mt-3 font-mono text-4xl font-semibold tabular-nums">{formatHms(elapsedSeconds)}</p>
        <p className="mt-1 text-xs text-muted-foreground">
          {t('Started at {time}', { time: log.startTime.slice(0, 5) })}
        </p>

        <div className="mt-5 grid grid-cols-2 gap-4 sm:grid-cols-4">
          <Stat label={t('Leave time')} value={formatClock(leave)} tone="text-primary" />
          <Stat
            label={t('Remaining')}
            value={isPast ? '—' : formatDurationMinutes(remainingMinutes)}
          />
          <Stat label={t('Expected')} value={formatDurationMinutes(log.expectedMinutes)} />
          <Stat label={t('Time bank')} value={formatSignedMinutes(log.overtimeMinutes)} tone="text-muted-foreground" />
        </div>

        {(lunchActive + nonWorkTotal > 0) && !isPast ? (
          <p className="mt-2 text-xs text-muted-foreground">
            {t('net: {value}', { value: netRemaining <= 0 ? t('✓ done') : formatDurationMinutes(netRemaining) })}
          </p>
        ) : null}

        <div className="mt-6 space-y-3">
          <BreakRow
            icon={<Coffee className="h-4 w-4" />}
            label={t('Lunch')}
            minutes={lunchActive}
            active={log.lunchStartedAt != null}
            startedAt={log.lunchStartedAt}
            now={now}
            onStart={onStartLunch}
            onStop={onStopLunch}
            onAdjust={onAdjustLunch}
          />
          {showNonWork ? (
            <NonWorkSection
              segments={segments}
              total={nonWorkTotal}
              now={now}
              onStart={onStartNonWork}
              onStop={onStopNonWork}
              onAdd={onAddSegment}
              onEdit={onEditSegment}
              onNote={onNoteSegment}
              onDelete={onDeleteSegment}
            />
          ) : null}
        </div>

        <div className="mt-5 grid gap-2 sm:grid-cols-2">
          <button
            type="button"
            onClick={onAdjustFlex}
            className="flex items-center justify-between rounded-lg border border-border px-3 py-2 text-sm transition hover:bg-accent"
          >
            <span className="text-muted-foreground">{t('Banked time to withdraw')}</span>
            <span className="font-medium">{formatDurationMinutes(log.flexMinutes)}</span>
          </button>
          <button
            type="button"
            onClick={onEditNote}
            className="flex items-center justify-between rounded-lg border border-border px-3 py-2 text-sm transition hover:bg-accent"
          >
            <span className="flex items-center gap-2 text-muted-foreground">
              <NotebookPen className="h-4 w-4" />
              {t('Note')}
            </span>
            <span className="max-w-40 truncate font-medium">{log.note || t('Add')}</span>
          </button>
        </div>

        <div className="mt-5 flex flex-wrap gap-2">
          <Button variant="outline" onClick={onChangeCommute}>
            <Route className="h-4 w-4" />
            {t('Change commute pattern')}
          </Button>
          <Button variant="destructive" onClick={onStopDay}>
            <Square className="h-4 w-4" />
            {t('Stop Day')}
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}

function NonWorkSection({
  segments,
  total,
  now,
  onStart,
  onStop,
  onAdd,
  onEdit,
  onNote,
  onDelete,
}: {
  segments: NonWorkSegment[];
  total: number;
  now: Date;
  onStart: () => void;
  onStop: () => void;
  onAdd: () => void;
  onEdit: (id: string) => void;
  onNote: (id: string) => void;
  onDelete: (id: string) => void;
}) {
  const t = useT();
  const running = segments.some(segmentIsRunning);

  return (
    <div className="rounded-lg border border-border px-3 py-2" data-testid="non-work-section">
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
            <SegmentRow
              key={segment.id}
              segment={segment}
              now={now}
              onEdit={() => onEdit(segment.id)}
              onNote={() => onNote(segment.id)}
              onDelete={() => onDelete(segment.id)}
            />
          ))}
        </ul>
      ) : (
        <p className="mt-1 text-xs text-muted-foreground">{t('No non-work segments yet')}</p>
      )}

      <div className="mt-2 flex flex-wrap gap-2">
        {running ? (
          <Button size="sm" variant="destructive" onClick={onStop}>
            <Square className="h-3 w-3" />
            {t('Stop')}
          </Button>
        ) : (
          <Button size="sm" variant="secondary" onClick={onStart}>
            <Play className="h-3 w-3" />
            {t('Start')}
          </Button>
        )}
        <Button size="sm" variant="ghost" onClick={onAdd}>
          <Plus className="h-3 w-3" />
          {t('Add segment')}
        </Button>
      </div>
    </div>
  );
}

function SegmentRow({
  segment,
  now,
  onEdit,
  onNote,
  onDelete,
}: {
  segment: NonWorkSegment;
  now: Date;
  onEdit: () => void;
  onNote: () => void;
  onDelete: () => void;
}) {
  const t = useT();
  const running = segmentIsRunning(segment);
  const range = segment.start
    ? `${formatClock(new Date(segment.start))}–${segment.end ? formatClock(new Date(segment.end)) : '…'}`
    : t('Manual');

  return (
    <li className="flex items-center justify-between gap-2 rounded-md bg-muted/40 px-2 py-1 text-sm">
      <div className="flex min-w-0 items-baseline gap-2">
        <span className="font-mono tabular-nums text-muted-foreground">{range}</span>
        <span className={'font-medium ' + (running ? 'text-primary tabular-nums' : '')}>
          {formatDurationMinutes(segmentMinutes(segment, now))}
        </span>
        {segment.note ? (
          <span className="truncate text-xs text-muted-foreground">· {segment.note}</span>
        ) : null}
      </div>
      <div className="flex shrink-0 items-center">
        <Button size="sm" variant="ghost" aria-label={t('Note')} onClick={onNote}>
          <NotebookPen className="h-3 w-3" />
        </Button>
        <Button size="sm" variant="ghost" aria-label={t('Edit')} onClick={onEdit}>
          <Pencil className="h-3 w-3" />
        </Button>
        <Button size="sm" variant="ghost" aria-label={t('Delete')} onClick={onDelete}>
          <Trash2 className="h-3 w-3" />
        </Button>
      </div>
    </li>
  );
}

function BreakRow({
  icon,
  label,
  minutes,
  active,
  startedAt,
  now,
  onStart,
  onStop,
  onAdjust,
}: {
  icon: ReactNode;
  label: string;
  minutes: number;
  active: boolean;
  startedAt?: string | null;
  now: Date;
  onStart: () => void;
  onStop: () => void;
  onAdjust: () => void;
}) {
  const t = useT();
  const elapsed = active && startedAt ? secondsSince(new Date(startedAt), now) : 0;

  return (
    <div
      className={
        'flex flex-col gap-2 rounded-lg border px-3 py-2 sm:flex-row sm:items-center sm:justify-between ' +
        (active ? 'border-primary/40 bg-primary/5' : 'border-border')
      }
    >
      <div className="flex items-center gap-2 text-sm">
        <span className="text-muted-foreground">{icon}</span>
        <span className="font-medium">{label}</span>
      </div>
      <div className="flex items-center justify-between gap-2 sm:justify-end">
        {active ? (
          <span className="font-mono text-sm tabular-nums text-primary">{formatHms(elapsed)}</span>
        ) : (
          <span className="text-sm font-medium">{formatDurationMinutes(minutes)}</span>
        )}
        {active ? (
          <Button size="sm" variant="destructive" onClick={onStop}>
            <Square className="h-3 w-3" />
            {t('Stop')}
          </Button>
        ) : (
          <>
            <Button size="sm" variant="secondary" onClick={onStart}>
              <Play className="h-3 w-3" />
              {t('Start')}
            </Button>
            <Button size="sm" variant="ghost" onClick={onAdjust}>
              <Pencil className="h-3 w-3" />
              {t('Edit')}
            </Button>
          </>
        )}
      </div>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* Completed day                                                              */
/* -------------------------------------------------------------------------- */

function CompletedDayCard({
  log,
  onEdit,
  onDelete,
}: {
  log: TimeLog;
  onEdit: () => void;
  onDelete: () => void;
}) {
  const t = useT();
  const overtime = log.overtimeMinutes;

  return (
    <Card>
      <CardHeader
        title={t('Day completed')}
        description={t('Total: {minutes} min commute', { minutes: overheadMinutes(log) + productiveCommuteMinutes(log) })}
        action={
          <div className="flex gap-2">
            <Button size="sm" variant="outline" onClick={onEdit}>
              <Pencil className="h-3 w-3" />
              {t('Edit')}
            </Button>
            <Button size="sm" variant="ghost" onClick={onDelete}>
              <Trash2 className="h-3 w-3" />
              {t('Delete')}
            </Button>
          </div>
        }
      />
      <CardContent>
        <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
          <Stat label={t('Started')} value={log.startTime.slice(0, 5)} />
          <Stat label={t('Ended')} value={(log.endTime ?? '—').slice(0, 5)} />
          <Stat
            label={overtime < 0 ? t('Undertime') : t('Overtime')}
            value={formatSignedMinutes(overtime)}
            tone={overtimeTextClass(overtime)}
          />
          <Stat label={t('Lunch')} value={formatDurationMinutes(log.lunchMinutes)} />
          {log.nonWorkMinutes > 0 ? (
            <Stat label={t('Non-work')} value={formatDurationMinutes(log.nonWorkMinutes)} />
          ) : null}
          {overheadMinutes(log) > 0 ? (
            <Stat label={t('Overhead')} value={formatDurationMinutes(overheadMinutes(log))} />
          ) : null}
        </div>
        {log.note ? (
          <p className="mt-4 rounded-lg bg-muted px-3 py-2 text-sm text-muted-foreground">{log.note}</p>
        ) : null}
      </CardContent>
    </Card>
  );
}
