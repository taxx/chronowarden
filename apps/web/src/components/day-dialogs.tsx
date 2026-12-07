import { zodResolver } from '@hookform/resolvers/zod';
import { Trash2 } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useForm } from 'react-hook-form';
import { z } from 'zod';

import { useT } from '../i18n';
import { formatClock } from '../lib/date';
import { segmentIsRunning, segmentMinutes, type NonWorkSegment } from '../lib/domain/time-log';
import type { TravelPreset } from '../lib/domain/travel-preset';
import { formatDurationMinutes } from '../lib/format';
import { CommuteSummary } from './CommuteSummary';
import { MinutesSliderField } from './MinutesSliderField';
import {
  Button,
  Form,
  FormControl,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
  Input,
  Modal,
  SelectField,
  Slider,
  Textarea,
  TimePicker,
} from './ui';

const NUM_RE = /^\d+$/;

function numberField(t: (key: string) => string) {
  return z.string().regex(NUM_RE, t('Enter a number'));
}

/* -------------------------------------------------------------------------- */
/* Start Day                                                                  */
/* -------------------------------------------------------------------------- */

export interface StartDayValues {
  startTime: string;
  expectedMinutes: number;
  lunchMinutes: number;
  nonWorkMinutes: number;
  flexMinutes: number;
  presetId: string;
  note: string;
}

function makeStartSchema(t: (key: string) => string) {
  return z.object({
    startTime: z.string().min(1, t('Required')),
    expectedMinutes: numberField(t),
    presetId: z.string(),
    lunchMinutes: numberField(t),
    nonWorkMinutes: numberField(t),
    flexMinutes: numberField(t),
    note: z.string(),
  });
}

export function StartDayDialog({
  open,
  onClose,
  expectedMinutes,
  presets,
  defaultPresetId,
  defaultFlex,
  defaultLunch,
  showNonWork,
  busy,
  sliderStep = 5,
  onSubmit,
}: {
  open: boolean;
  onClose: () => void;
  expectedMinutes: number;
  presets: TravelPreset[];
  defaultPresetId: string;
  defaultFlex: number;
  defaultLunch: number;
  showNonWork: boolean;
  busy?: boolean;
  sliderStep?: number;
  onSubmit: (values: StartDayValues) => void;
}) {
  const t = useT();
  const form = useForm<z.infer<ReturnType<typeof makeStartSchema>>>({
    resolver: zodResolver(makeStartSchema(t)),
    defaultValues: {
      startTime: '08:00',
      expectedMinutes: String(expectedMinutes),
      presetId: defaultPresetId,
      lunchMinutes: String(defaultLunch ?? 0),
      nonWorkMinutes: '0',
      flexMinutes: String(defaultFlex ?? 0),
      note: '',
    },
  });

  // Reset only when the dialog opens, so presets arriving mid-dialog cannot
  // wipe a selection the user has already made (the last-used preset bug).
  const wasOpen = useRef(false);
  useEffect(() => {
    if (!open) {
      wasOpen.current = false;
      return;
    }
    if (!wasOpen.current) {
      wasOpen.current = true;
      const now = new Date();
      form.reset({
        startTime: `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`,
        expectedMinutes: String(expectedMinutes),
        presetId: defaultPresetId,
        lunchMinutes: String(defaultLunch ?? 0),
        nonWorkMinutes: '0',
        flexMinutes: String(defaultFlex ?? 0),
        note: '',
      });
      return;
    }
    const current = form.getValues('presetId');
    if (presets.length > 0 && !presets.some((preset) => preset.id === current)) {
      form.setValue('presetId', defaultPresetId || presets[0]!.id || '');
    }
  }, [open, presets, defaultPresetId, expectedMinutes, defaultLunch, defaultFlex, form]);

  const watchedPresetId = form.watch('presetId');
  const selectedPreset = presets.find((preset) => preset.id === watchedPresetId) ?? presets[0] ?? null;

  const submit = form.handleSubmit((values) =>
    onSubmit({
      startTime: values.startTime,
      expectedMinutes: Number(values.expectedMinutes) || 0,
      lunchMinutes: Number(values.lunchMinutes) || 0,
      nonWorkMinutes: Number(values.nonWorkMinutes) || 0,
      flexMinutes: Number(values.flexMinutes) || 0,
      presetId: values.presetId,
      note: values.note,
    }),
  );

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={t('Start Day')}
      description={t('Adjust if needed:')}
      footer={
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={onClose}>
            {t('Cancel')}
          </Button>
          <Button type="button" onClick={submit} disabled={busy}>
            {t('Start Day')}
          </Button>
        </div>
      }
    >
      <Form {...form}>
        <form id="start-day-form" onSubmit={submit} className="grid gap-4 sm:grid-cols-2">
          <FormField
            control={form.control}
            name="startTime"
            render={({ field }) => (
              <FormItem>
                <FormLabel>{t('Start time')}</FormLabel>
                <FormControl>
                  <TimePicker value={field.value} onChange={field.onChange} />
                </FormControl>
                <FormMessage />
              </FormItem>
            )}
          />
          <FormField
            control={form.control}
            name="expectedMinutes"
            render={({ field }) => (
              <FormItem>
                <FormLabel>{t('Expected minutes')}</FormLabel>
                <FormControl>
                  <Input type="number" inputMode="numeric" {...field} />
                </FormControl>
                <FormMessage />
              </FormItem>
            )}
          />
          {presets.length > 0 ? (
            <div className="sm:col-span-2">
              <FormField
                control={form.control}
                name="presetId"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>{t('Travel preset')}</FormLabel>
                    <FormControl>
                      <SelectField
                        value={field.value}
                        onValueChange={field.onChange}
                        options={presets.map((preset) => ({
                          value: preset.id ?? '',
                          label: preset.name,
                        }))}
                      />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />
            </div>
          ) : null}
          <div className="sm:col-span-2">
            <CommuteSummary
              morningOverhead={selectedPreset?.morningOverheadMinutes ?? 0}
              morningProductive={selectedPreset?.morningProductiveCommuteMinutes ?? 0}
              eveningOverhead={selectedPreset?.eveningOverheadMinutes ?? 0}
              eveningProductive={selectedPreset?.eveningProductiveCommuteMinutes ?? 0}
            />
          </div>
          <MinutesSliderField
            control={form.control}
            name="lunchMinutes"
            label={t('Lunch minutes')}
            step={sliderStep}
          />
          {showNonWork ? (
            <MinutesSliderField
              control={form.control}
              name="nonWorkMinutes"
              label={t('Non-work minutes')}
              step={sliderStep}
            />
          ) : null}
          <MinutesSliderField
            control={form.control}
            name="flexMinutes"
            label={t('Banked time to withdraw')}
            max={480}
            step={sliderStep}
          />
          <div className="sm:col-span-2">
            <FormField
              control={form.control}
              name="note"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>{t('Note')}</FormLabel>
                  <FormControl>
                    <Textarea placeholder={t('Optional note...')} {...field} />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />
          </div>
        </form>
      </Form>
    </Modal>
  );
}

/* -------------------------------------------------------------------------- */
/* Stop Day                                                                   */
/* -------------------------------------------------------------------------- */

export interface StopDayValues {
  endTime: string;
  lunchMinutes: number;
  note: string;
}

function makeStopSchema(t: (key: string) => string, startTime: string) {
  return z
    .object({
      endTime: z.string().min(1, t('Required')),
      lunchMinutes: numberField(t),
      note: z.string(),
    })
    .refine((values) => values.endTime >= startTime, {
      path: ['endTime'],
      message: t('End time must be after start time'),
    });
}

export function StopDayDialog({
  open,
  onClose,
  startTime,
  lunchMinutes,
  note,
  busy,
  sliderStep = 5,
  onSubmit,
}: {
  open: boolean;
  onClose: () => void;
  /** "HH:MM" of the day's start time. */
  startTime: string;
  lunchMinutes: number;
  note: string;
  busy?: boolean;
  sliderStep?: number;
  onSubmit: (values: StopDayValues) => void;
}) {
  const t = useT();
  const form = useForm<z.infer<ReturnType<typeof makeStopSchema>>>({
    resolver: zodResolver(makeStopSchema(t, startTime)),
    defaultValues: {
      endTime: '16:00',
      lunchMinutes: String(lunchMinutes),
      note,
    },
  });

  useEffect(() => {
    if (!open) return;
    const now = new Date();
    form.reset({
      endTime: `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`,
      lunchMinutes: String(lunchMinutes),
      note,
    });
  }, [open, lunchMinutes, note, form]);

  const submit = form.handleSubmit((values) =>
    onSubmit({
      endTime: values.endTime,
      lunchMinutes: Number(values.lunchMinutes) || 0,
      note: values.note,
    }),
  );

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={t('Stop Day')}
      description={t('Adjust if needed:')}
      footer={
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={onClose}>
            {t('Cancel')}
          </Button>
          <Button type="button" onClick={submit} variant="destructive" disabled={busy}>
            {t('Stop Day')}
          </Button>
        </div>
      }
    >
      <Form {...form}>
        <form id="stop-day-form" onSubmit={submit} className="grid gap-4 sm:grid-cols-2">
          <FormField
            control={form.control}
            name="endTime"
            render={({ field }) => (
              <FormItem>
                <FormLabel>{t('End time')}</FormLabel>
                <FormControl>
                  <TimePicker value={field.value} onChange={field.onChange} />
                </FormControl>
                <FormMessage />
              </FormItem>
            )}
          />
          <MinutesSliderField
            control={form.control}
            name="lunchMinutes"
            label={t('Lunch minutes')}
            step={sliderStep}
          />
          <div className="sm:col-span-2">
            <FormField
              control={form.control}
              name="note"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>{t('Note')}</FormLabel>
                  <FormControl>
                    <Textarea placeholder={t('Optional note...')} {...field} />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />
          </div>
        </form>
      </Form>
    </Modal>
  );
}

/* -------------------------------------------------------------------------- */
/* Non-work segment                                                           */
/* -------------------------------------------------------------------------- */

export interface NonWorkSegmentValues {
  /** "HH:MM" or empty for a duration-only segment. */
  startTime: string;
  /** "HH:MM" or empty while the segment is still running. */
  endTime: string;
  /** Used when neither start nor end is set. */
  minutes: number;
  note: string;
}

/** Convert "HH:MM" to minutes since midnight. */
function timeToMinutes(value: string): number {
  const [hours, minutes] = value.split(':').map(Number) as [number, number];
  return hours * 60 + minutes;
}

/**
 * Add or edit a single non-work segment. Enter start/end times for a timed
 * segment, or drag the minutes slider for a duration-only one (a start time
 * with no end means "start + slider minutes"). The note can be edited here too.
 */
export function NonWorkSegmentDialog({
  open,
  onClose,
  initial,
  busy,
  sliderStep = 5,
  onSubmit,
  onDelete,
}: {
  open: boolean;
  onClose: () => void;
  initial: NonWorkSegment | null;
  busy?: boolean;
  sliderStep?: number;
  onSubmit: (values: NonWorkSegmentValues) => void;
  onDelete?: () => void;
}) {
  const t = useT();
  const [startTime, setStartTime] = useState('');
  const [endTime, setEndTime] = useState('');
  const [minutes, setMinutes] = useState(0);
  const [note, setNote] = useState('');

  // Initialise only when the dialog opens (or the edited segment changes) —
  // never on a clock tick, or dragging the slider would snap back.
  useEffect(() => {
    if (!open) return;
    setStartTime(initial?.start ? formatClock(new Date(initial.start)) : '');
    setEndTime(initial?.end ? formatClock(new Date(initial.end)) : '');
    setMinutes(initial ? segmentMinutes(initial) : 0);
    setNote(initial?.note ?? '');
  }, [open, initial]);

  // A timed range drives the slider; a still-running segment keeps it read-only.
  const runningEdit = initial != null && segmentIsRunning(initial) && endTime === '';
  const timed = startTime !== '' && endTime !== '';
  const invalidRange = timed && endTime < startTime;
  const sliderDisabled = timed || runningEdit;

  useEffect(() => {
    if (startTime !== '' && endTime !== '' && endTime >= startTime) {
      setMinutes(timeToMinutes(endTime) - timeToMinutes(startTime));
    }
  }, [startTime, endTime]);

  const submit = () => onSubmit({ startTime, endTime, minutes, note });

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={initial ? t('Edit non-work segment') : t('Add non-work segment')}
      footer={
        <div className="flex w-full items-center justify-between gap-2">
          {onDelete ? (
            <Button variant="ghost" className="text-destructive" onClick={onDelete} type="button">
              <Trash2 className="h-4 w-4" />
              {t('Delete')}
            </Button>
          ) : (
            <span />
          )}
          <div className="flex gap-2">
            <Button variant="ghost" onClick={onClose}>
              {t('Cancel')}
            </Button>
            <Button onClick={submit} disabled={busy || invalidRange}>
              {t('Save')}
            </Button>
          </div>
        </div>
      }
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <label className="grid gap-1.5 text-sm font-medium">
          {t('Start time')}
          <TimePicker value={startTime} onChange={setStartTime} placeholder={t('No start time')} />
        </label>
        <label className="grid gap-1.5 text-sm font-medium">
          {t('End time')}
          <TimePicker value={endTime} onChange={setEndTime} placeholder={t('Still running')} />
        </label>
        <p aria-live="polite" className="min-h-4 text-xs text-destructive sm:col-span-2">
          {invalidRange ? t('End time must be after start time') : ''}
        </p>
        <label className="grid gap-1.5 text-sm font-medium sm:col-span-2">
          <div className="flex items-baseline justify-between gap-3">
            <span>{t('Minutes')}</span>
            <span className="text-sm font-medium tabular-nums text-muted-foreground">
              {formatDurationMinutes(minutes)}
            </span>
          </div>
          <Slider
            aria-label={t('Minutes')}
            value={minutes}
            min={0}
            max={720}
            step={sliderStep}
            disabled={sliderDisabled}
            onChange={setMinutes}
          />
        </label>
        <label className="grid gap-1.5 text-sm font-medium sm:col-span-2">
          {t('Note')}
          <Textarea placeholder={t('Optional note...')} value={note} onChange={(event) => setNote(event.target.value)} />
        </label>
      </div>
    </Modal>
  );
}

/* -------------------------------------------------------------------------- */
/* Minute slider                                                              */
/* -------------------------------------------------------------------------- */

export function MinutesDialog({
  open,
  onClose,
  title,
  value,
  min = 0,
  max = 240,
  step = 5,
  onSave,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  value: number;
  min?: number;
  max?: number;
  step?: number;
  onSave: (value: number) => void;
}) {
  const t = useT();
  const [minutes, setMinutes] = useState(value);

  useEffect(() => {
    if (open) setMinutes(value);
  }, [open, value]);

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={title}
      size="sm"
      footer={
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={onClose}>
            {t('Cancel')}
          </Button>
          <Button onClick={() => onSave(minutes)}>{t('Save')}</Button>
        </div>
      }
    >
      <div className="flex items-center gap-4">
        <Slider value={minutes} min={min} max={max} step={step} onChange={setMinutes} />
        <span className="w-20 shrink-0 whitespace-nowrap text-right font-semibold">{minutes} min</span>
      </div>
    </Modal>
  );
}

/* -------------------------------------------------------------------------- */
/* Note                                                                       */
/* -------------------------------------------------------------------------- */

export function NoteDialog({
  open,
  onClose,
  value,
  onSave,
}: {
  open: boolean;
  onClose: () => void;
  value: string;
  onSave: (value: string) => void;
}) {
  const t = useT();
  const [note, setNote] = useState(value);

  useEffect(() => {
    if (open) setNote(value);
  }, [open, value]);

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={t('Note')}
      size="md"
      footer={
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={onClose}>
            {t('Cancel')}
          </Button>
          <Button onClick={() => onSave(note)}>{t('Save')}</Button>
        </div>
      }
    >
      <Textarea
        autoFocus
        className="min-h-32"
        placeholder={t('Optional note...')}
        value={note}
        onChange={(e) => setNote(e.target.value)}
      />
    </Modal>
  );
}

/* -------------------------------------------------------------------------- */
/* Commute pattern                                                            */
/* -------------------------------------------------------------------------- */

export function CommuteDialog({
  open,
  onClose,
  presets,
  onApply,
}: {
  open: boolean;
  onClose: () => void;
  presets: TravelPreset[];
  onApply: (preset: TravelPreset) => void;
}) {
  const t = useT();
  const [presetId, setPresetId] = useState(presets[0]?.id ?? '');

  useEffect(() => {
    if (open) setPresetId(presets[0]?.id ?? '');
  }, [open, presets]);

  const selected = presets.find((preset) => preset.id === presetId) ?? presets[0] ?? null;

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={t('Change commute pattern')}
      footer={
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={onClose}>
            {t('Cancel')}
          </Button>
          <Button disabled={!selected} onClick={() => selected && onApply(selected)}>
            {t('Apply')}
          </Button>
        </div>
      }
    >
      {presets.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t('No travel presets available. Add one in Settings.')}</p>
      ) : (
        <div className="space-y-1.5">
          <label className="text-sm font-medium">{t('Travel preset')}</label>
          <SelectField
            value={presetId}
            onValueChange={setPresetId}
            options={presets.map((preset) => ({ value: preset.id ?? '', label: preset.name }))}
          />
        </div>
      )}
    </Modal>
  );
}
