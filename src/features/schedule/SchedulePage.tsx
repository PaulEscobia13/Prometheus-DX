import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useMemo, useState, type CSSProperties } from 'react';
import { Controller, useFieldArray, useForm } from 'react-hook-form';
import { useSearchParams } from 'react-router-dom';
import {
  MemberScheduleSchema,
  UpdateScheduleRequestSchema,
  WEEKDAYS,
  clockTimeToMinutes,
  type ScheduleBlockInput,
  type TeamScheduleResponse,
  type UpdateScheduleRequest,
  type Weekday,
} from '../../../shared/contracts/schedule';
import type {
  WorkSession,
  WorkSessionHistoryResponse,
} from '../../../shared/contracts/work-session';
import { apiFetch } from '../../lib/api';
import { useAuth } from '../auth/auth-context';
import { formatHours, formatManilaDateTime } from '../work-sessions/work-session-format';
import {
  memberWorkSessionHistoryQuery,
  teamWorkSummaryQuery,
} from '../work-sessions/work-session-queries';
import { formatClock } from './schedule-format';
import { EditableTeamCalendar } from './EditableTeamCalendar';
import {
  EDITOR_END_MINUTES,
  EDITOR_START_MINUTES,
  editorClock,
  generateInitialSchedule,
  initialRestDays,
  isValidEditorPlacement,
} from './schedule-editor';
import {
  myScheduleQuery,
  scheduleKeys,
  teamScheduleQuery,
} from './schedule-queries';
import './schedule.css';

const DAY_LABELS: Record<Weekday, string> = {
  MONDAY: 'Monday',
  TUESDAY: 'Tuesday',
  WEDNESDAY: 'Wednesday',
  THURSDAY: 'Thursday',
  FRIDAY: 'Friday',
  SATURDAY: 'Saturday',
  SUNDAY: 'Sunday',
};

const CALENDAR_START_MINUTES = EDITOR_START_MINUTES;
const CALENDAR_END_MINUTES = 24 * 60;
const CALENDAR_ROW_HEIGHT = 44;

function minutesToClock(minutes: number): string {
  if (minutes === 24 * 60) return '00:00';
  return (
    String(Math.floor(minutes / 60)).padStart(2, '0') +
    ':' +
    String(minutes % 60).padStart(2, '0')
  );
}

function currentWeekDateLabels(): Record<Weekday, string> {
  const manilaParts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Manila',
    year: 'numeric',
    month: 'numeric',
    day: 'numeric',
  }).formatToParts(new Date());
  const part = (type: Intl.DateTimeFormatPartTypes) =>
    Number(manilaParts.find((item) => item.type === type)?.value ?? 0);
  const today = new Date(
    Date.UTC(part('year'), part('month') - 1, part('day'), 12),
  );
  const mondayOffset = (today.getUTCDay() + 6) % 7;
  const monday = new Date(today);
  monday.setUTCDate(today.getUTCDate() - mondayOffset);
  const label = new Intl.DateTimeFormat('en-US', {
    timeZone: 'UTC',
    month: 'short',
    day: 'numeric',
  });

  return Object.fromEntries(
    WEEKDAYS.map((weekday, index) => {
      const date = new Date(monday);
      date.setUTCDate(monday.getUTCDate() + index);
      return [weekday, label.format(date)];
    }),
  ) as Record<Weekday, string>;
}

function currentMondayYmd(): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Manila',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date());
  const year = Number(parts.find((part) => part.type === 'year')?.value ?? 0);
  const month = Number(parts.find((part) => part.type === 'month')?.value ?? 1);
  const day = Number(parts.find((part) => part.type === 'day')?.value ?? 1);
  const date = new Date(Date.UTC(year, month - 1, day, 12));
  const mondayOffset = (date.getUTCDay() + 6) % 7;
  date.setUTCDate(date.getUTCDate() - mondayOffset);
  return date.toISOString().slice(0, 10);
}

function addDaysYmd(ymd: string, days: number): string {
  const date = new Date(ymd + 'T12:00:00.000Z');
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

function weekRangeLabel(weekStart: string): string {
  const start = new Date(weekStart + 'T12:00:00.000Z');
  const end = new Date(start);
  end.setUTCDate(start.getUTCDate() + 6);
  const sameMonth = start.getUTCMonth() === end.getUTCMonth();
  const month = new Intl.DateTimeFormat('en-US', {
    month: 'short',
    timeZone: 'UTC',
  });
  if (sameMonth) return month.format(start) + ' ' + start.getUTCDate() + '–' + end.getUTCDate();
  return (
    month.format(start) +
    ' ' +
    start.getUTCDate() +
    ' – ' +
    month.format(end) +
    ' ' +
    end.getUTCDate()
  );
}

function weekDateLabels(weekStart: string): Record<Weekday, string> {
  const label = new Intl.DateTimeFormat('en-US', {
    month: 'short',
    day: 'numeric',
    timeZone: 'UTC',
  });
  return Object.fromEntries(
    WEEKDAYS.map((weekday, index) => {
      const date = new Date(weekStart + 'T12:00:00.000Z');
      date.setUTCDate(date.getUTCDate() + index);
      return [weekday, label.format(date)];
    }),
  ) as Record<Weekday, string>;
}

function formatMinutes(minutes: number): string {
  const hours = Math.floor(minutes / 60);
  const remainder = minutes % 60;
  return remainder ? hours + 'h ' + remainder + 'm' : hours + 'h';
}

function formatSignedHours(seconds: number): string {
  if (!seconds) return '0h';
  const sign = seconds > 0 ? '+' : '−';
  return sign + formatHours(Math.abs(seconds));
}

function defaultFormValues(
  schedule: TeamScheduleResponse['members'][number]['schedule'],
): UpdateScheduleRequest {
  return schedule
    ? {
        targetWeeklyMinutes: schedule.targetWeeklyMinutes,
        blocks: schedule.blocks.map(({ weekday, startTime, endTime, ventureId, roleName }) => ({weekday,startTime,endTime,ventureId,roleName})),
      }
    : { targetWeeklyMinutes: 1_200, blocks: [] };
}

function weekMinutes(
  blocks: Array<{ startTime: string; endTime: string }>,
): number {
  return blocks.reduce(
    (total, block) =>
      total +
      Math.max(
        0,
        clockTimeToMinutes(block.endTime) - clockTimeToMinutes(block.startTime),
      ),
    0,
  );
}

const SHIFT_DAY_MS = 24 * 60 * 60 * 1_000;

function historyDayWindow(
  history: WorkSessionHistoryResponse,
  weekday: Weekday,
): { startMs: number; endMs: number } {
  const weekdayIndex = WEEKDAYS.indexOf(weekday);
  const startMs = Date.parse(history.weekStart) + weekdayIndex * SHIFT_DAY_MS;
  return { startMs, endMs: startMs + SHIFT_DAY_MS };
}

function sessionEffectiveEndMs(session: WorkSession): number {
  const startMs = Date.parse(session.timeIn);
  if (session.timeOut) return Date.parse(session.timeOut);
  return startMs + session.durationSeconds * 1_000;
}

function sessionDayOverlap(
  session: WorkSession,
  history: WorkSessionHistoryResponse,
  weekday: Weekday,
): { dayStartMs: number; startMs: number; endMs: number } | null {
  const { startMs: dayStartMs, endMs: dayEndMs } = historyDayWindow(
    history,
    weekday,
  );
  const startMs = Math.max(Date.parse(session.timeIn), dayStartMs);
  const endMs = Math.min(sessionEffectiveEndMs(session), dayEndMs);
  return endMs > startMs ? { dayStartMs, startMs, endMs } : null;
}

function dayActualSeconds(
  history: WorkSessionHistoryResponse | undefined,
  weekday: Weekday,
): number {
  if (!history) return 0;
  return history.sessions.reduce((total, session) => {
    const overlap = sessionDayOverlap(session, history, weekday);
    return (
      total +
      (overlap ? Math.floor((overlap.endMs - overlap.startMs) / 1_000) : 0)
    );
  }, 0);
}

function scheduleOverlapSeconds(
  history: WorkSessionHistoryResponse | undefined,
  schedule: TeamScheduleResponse['members'][number]['schedule'],
): number {
  if (!history || !schedule) return 0;
  const overlapMinutes = WEEKDAYS.reduce((weekTotal, weekday) => {
    const planned = schedule.blocks
      .filter((block) => block.weekday === weekday)
      .map((block) => ({
        startMinutes: clockTimeToMinutes(block.startTime),
        endMinutes: clockTimeToMinutes(block.endTime),
      }));
    return (
      weekTotal +
      actualTimelineSegments(history, weekday).reduce(
        (dayTotal, actual) =>
          dayTotal +
          planned.reduce(
            (segmentTotal, block) =>
              segmentTotal +
              Math.max(
                0,
                Math.min(actual.endMinutes, block.endMinutes) -
                  Math.max(actual.startMinutes, block.startMinutes),
              ),
            0,
          ),
        0,
      )
    );
  }, 0);
  return Math.round(overlapMinutes * 60);
}

type ShiftTimelineSegment = {
  startMinutes: number;
  endMinutes: number;
  status?: WorkSession['status'];
};

const SHIFT_TIMELINE_MINUTES = 24 * 60;
const SHIFT_TIMELINE_TICKS = [
  { minutes: 0, label: '12 AM' },
  { minutes: 360, label: '6 AM' },
  { minutes: 720, label: '12 PM' },
  { minutes: 1080, label: '6 PM' },
  { minutes: 1440, label: '12 AM' },
] as const;

function plannedTimelineSegments(
  schedule: TeamScheduleResponse['members'][number]['schedule'],
  weekday: Weekday,
): ShiftTimelineSegment[] {
  return (schedule?.blocks ?? [])
    .filter((block) => block.weekday === weekday)
    .map((block) => ({
      startMinutes: clockTimeToMinutes(block.startTime),
      endMinutes: clockTimeToMinutes(block.endTime),
    }))
    .filter((segment) => segment.endMinutes > segment.startMinutes);
}

function actualTimelineSegments(
  history: WorkSessionHistoryResponse | undefined,
  weekday: Weekday,
): ShiftTimelineSegment[] {
  if (!history) return [];
  return history.sessions.flatMap((session) => {
    const overlap = sessionDayOverlap(session, history, weekday);
    if (!overlap) return [];
    return [
      {
        startMinutes: (overlap.startMs - overlap.dayStartMs) / 60_000,
        endMinutes: (overlap.endMs - overlap.dayStartMs) / 60_000,
        status: session.status,
      },
    ];
  });
}

function SchedulePageSkeleton() {
  const hours = Array.from(
    { length: (CALENDAR_END_MINUTES - CALENDAR_START_MINUTES) / 60 },
    (_, index) => CALENDAR_START_MINUTES + index * 60,
  );

  return (
    <section className="schedule-page schedule-loading-page" role="status" aria-label="Loading Team Schedule" aria-busy="true">
      <span className="schedule-visually-hidden">Loading Team Schedule...</span>
      <div aria-hidden="true">
        <header className="schedule-header">
          <div className="schedule-skeleton-heading">
            <span className="schedule-skeleton-line schedule-skeleton-eyebrow" />
            <span className="schedule-skeleton-line schedule-skeleton-title" />
            <span className="schedule-skeleton-line schedule-skeleton-subtitle" />
          </div>
          <div className="schedule-header-actions">
            <span className="schedule-skeleton-line schedule-skeleton-tabs" />
            <span className="schedule-skeleton-line schedule-skeleton-action" />
          </div>
        </header>
        <section className="schedule-filters">
          <div className="schedule-filterbar">
            {['People', 'Venture', 'View', 'Time range'].map((label, index) => (
              <div key={label} className={index === 0 ? 'schedule-people-filter schedule-skeleton-filter' : 'schedule-filter-field schedule-skeleton-filter'}>
                <span className="schedule-filter-control-label">{label}</span>
                <span className="schedule-skeleton-line schedule-skeleton-control" />
              </div>
            ))}
            <div className="schedule-filter-summary schedule-skeleton-filter">
              <span>Showing</span>
              <span className="schedule-skeleton-line schedule-skeleton-summary" />
            </div>
          </div>
        </section>
        <section className="schedule-panel team-panel schedule-skeleton-panel">
          <div className="schedule-panel-heading">
            <div className="schedule-skeleton-heading">
              <span className="schedule-skeleton-line schedule-skeleton-eyebrow" />
              <span className="schedule-skeleton-line schedule-skeleton-panel-title" />
              <span className="schedule-skeleton-line schedule-skeleton-panel-copy" />
            </div>
            <span className="schedule-skeleton-line schedule-skeleton-legend" />
          </div>
          <div className="schedule-calendar-scroll">
            <div className="schedule-calendar-stage">
              <div className="schedule-calendar-head-row">
                <div className="schedule-calendar-time-head">Time</div>
                {WEEKDAYS.map((day) => (
                  <div className="schedule-calendar-day-head" key={day}>
                    <strong>{DAY_LABELS[day]}</strong>
                    <span className="schedule-skeleton-line schedule-skeleton-date" />
                  </div>
                ))}
              </div>
              <div className="schedule-calendar-body">
                <div className="schedule-time-axis">
                  {hours.map((minutes) => (
                    <div key={minutes}>{formatClock(minutesToClock(minutes))}</div>
                  ))}
                </div>
                {WEEKDAYS.map((day, index) => (
                  <div className="schedule-calendar-day schedule-skeleton-day" key={day}>
                    {[0, 2, 4].includes(index) && (
                      <span className={'schedule-skeleton-line schedule-skeleton-ghost schedule-skeleton-ghost-' + index} />
                    )}
                  </div>
                ))}
              </div>
            </div>
          </div>
          <div className="compact-team-week schedule-skeleton-compact-week">
            {WEEKDAYS.map((day) => (
              <article key={day}>
                <header>
                  <strong>{DAY_LABELS[day]}</strong>
                  <span className="schedule-skeleton-line schedule-skeleton-date" />
                </header>
                <div>
                  <span className="schedule-skeleton-line schedule-skeleton-compact-bar" />
                </div>
              </article>
            ))}
          </div>
        </section>
      </div>
    </section>
  );
}

export function SchedulePage() {
  const { member, session } = useAuth();
  const queryClient = useQueryClient();
  const [searchParams, setSearchParams] = useSearchParams();
  const requestedMemberId = searchParams.get('member');
  const requestedView = searchParams.get('view');
  const [view, setView] = useState<'team' | 'shifts'>(() =>
    requestedView === 'shifts' ? 'shifts' : 'team',
  );
  const [configuring, setConfiguring] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [selectedMemberId, setSelectedMemberId] = useState(
    () => requestedMemberId ?? member?.id ?? '',
  );
  const [selectedPeopleIds, setSelectedPeopleIds] = useState<string[] | null>(null);
  const [ventureId, setVentureId] = useState('');
  const [weekParam, setWeekParam] = useState<string | undefined>(undefined);
  const [selectedDay, setSelectedDay] = useState<Weekday | null>(null);
  const [selectedBlockIndex, setSelectedBlockIndex] = useState<number | null>(null);
  const [restDays, setRestDays] = useState<Set<Weekday>>(() => new Set(['SATURDAY', 'SUNDAY']));
  const [restDayCount, setRestDayCount] = useState<number | null>(2);
  const [dailyHours, setDailyHours] = useState(4);
  const [editorMessage, setEditorMessage] = useState('');

  const teamQuery = useQuery(teamScheduleQuery(session?.access_token));
  const mineQuery = useQuery(myScheduleQuery(session?.access_token));
  const selectedMember = useMemo(
    () =>
      teamQuery.data?.members.find((item) => item.id === selectedMemberId) ??
      teamQuery.data?.members.find((item) => item.id === member?.id) ??
      teamQuery.data?.members[0],
    [member?.id, selectedMemberId, teamQuery.data?.members],
  );
  const historyQuery = useQuery({
    ...memberWorkSessionHistoryQuery(
      session?.access_token,
      selectedMember?.id,
      member?.id,
      weekParam,
    ),
    enabled: view === 'shifts' && Boolean(session?.access_token && selectedMember?.id),
    refetchInterval: view === 'shifts' ? 5_000 : false,
  });
  const teamWorkQuery = useQuery({
    ...teamWorkSummaryQuery(session?.access_token, weekParam),
    enabled: view === 'shifts',
  });

  const form = useForm<UpdateScheduleRequest>({
    defaultValues: defaultFormValues(null),
  });
  const blocks = useFieldArray({ control: form.control, name: 'blocks' });
  const watchedBlocks = form.watch('blocks');
  const targetMinutes = form.watch('targetWeeklyMinutes');

  useEffect(() => {
    if (!mineQuery.isPending && !configuring) {
      form.reset(defaultFormValues(mineQuery.data?.schedule ?? null));
    }
  }, [configuring, form, mineQuery.data, mineQuery.isPending]);

  useEffect(() => {
    if (requestedMemberId) {
      setSelectedMemberId(requestedMemberId);
      setView('shifts');
      return;
    }
    if (member?.id) setSelectedMemberId((current) => current || member.id);
  }, [member?.id, requestedMemberId]);

  const mutation = useMutation({
    mutationFn: (input: UpdateScheduleRequest) =>
      apiFetch('/schedule/me', MemberScheduleSchema, {
        accessToken: session?.access_token,
        method: 'PUT',
        body: input,
      }),
    onSuccess: async (saved) => {
      queryClient.setQueryData(scheduleKeys.mine, { schedule: saved });
      await queryClient.invalidateQueries({ queryKey: scheduleKeys.team });
      void queryClient.invalidateQueries({queryKey:['ghrr']});
      setConfiguring(false);
      setSelectedBlockIndex(null);
      setEditorMessage('');
    },
  });

  const selectedWorkMember = teamWorkQuery.data?.members.find(
    (item) => item.id === selectedMember?.id,
  );

  const enterConfiguration = () => {
    setView('team');
    setSelectedMemberId(member?.id ?? '');
    const saved = mineQuery.data?.schedule ?? null;
    form.reset(defaultFormValues(saved));
    const savedRestDays = saved?.restDays ?? initialRestDays(saved?.blocks ?? []);
    setRestDays(new Set(savedRestDays));
    setRestDayCount(savedRestDays.length);
    setDailyHours(4);
    setSelectedBlockIndex(null);
    setEditorMessage('');
    setFormError(null);
    mutation.reset();
    setConfiguring(true);
  };

  const submitSchedule = (input: UpdateScheduleRequest) => {
    if (mutation.isPending) return;
    const payload: UpdateScheduleRequest = {
      ...input,
      restDays: WEEKDAYS.filter((day) => restDays.has(day)),
    };
    if (payload.blocks.some((block) => restDays.has(block.weekday))) {
      setFormError('A rest day cannot contain your schedule blocks. Mark it as a workday first.');
      return;
    }
    const parsed = UpdateScheduleRequestSchema.safeParse(payload);
    if (!parsed.success) {
      setFormError(parsed.error.issues[0]?.message ?? 'Check the schedule values.');
      return;
    }
    setFormError(null);
    mutation.mutate(parsed.data);
  };

  const setDraftBlocks = (
    next: ScheduleBlockInput[],
    nextRestDays?: ReadonlySet<Weekday>,
  ) => {
    form.setValue('blocks', next, { shouldDirty: true, shouldValidate: true });
    const allowedRestDays = new Set(nextRestDays ?? restDays);
    for (const block of next) allowedRestDays.delete(block.weekday);
    setRestDays(allowedRestDays);
    setRestDayCount(allowedRestDays.size);
    setFormError(null);
  };

  const applyRestDayCount = (count: number) => {
    const bounded = Math.max(0, Math.min(6, Math.trunc(count)));
    let next = new Set(restDays);

    if (next.size > bounded) {
      const kept = bounded === 0
        ? []
        : WEEKDAYS.filter((day) => next.has(day)).slice(-bounded);
      next = new Set(kept);
    } else if (next.size < bounded) {
      for (const day of [...WEEKDAYS].reverse()) {
        if (!next.has(day)) next.add(day);
        if (next.size === bounded) break;
      }
    }

    const nextBlocks = watchedBlocks.filter((block) => !next.has(block.weekday));
    form.setValue('blocks', nextBlocks, { shouldDirty: true, shouldValidate: true });
    setRestDays(next);
    setRestDayCount(bounded);
    setSelectedBlockIndex(null);
    setFormError(null);
    setEditorMessage(
      bounded === 0
        ? 'Rest days cleared. All seven days are available for scheduling.'
        : 'Rest days set to ' + bounded + '. Blocks on rest days were removed from the draft.',
    );
  };

  const generateWeek = () => {
    const target = Math.max(60, Math.min(7_140, Number.isFinite(targetMinutes) ? targetMinutes : 60));
    // Generation uses the selected number of rest days and starts with the
    // trailing days of the week; manual header toggles can then refine them.
    const count = Math.max(0, Math.min(6, restDayCount ?? 0));
    const generatedRest = new Set<Weekday>(count === 0 ? [] : WEEKDAYS.slice(7 - count));
    setRestDays(generatedRest);
    setRestDayCount(count);
    const result = generateInitialSchedule(target, dailyHours * 60, generatedRest);
    blocks.replace(result.blocks);
    setSelectedBlockIndex(result.blocks.length ? 0 : null);
    setFormError(null);
    setEditorMessage(
      result.remainingMinutes
        ? 'Generated the base week. ' + formatMinutes(result.remainingMinutes) + ' remain unscheduled; adjust or extend your blocks.'
        : 'Generated ' + result.blocks.length + ' work blocks. You can now drag and resize them.',
    );
  };

  const toggleRestDay = (day: Weekday) => {
    if (mutation.isPending) return;
    const next = new Set(restDays);
    if (next.has(day)) {
      next.delete(day);
      if (!watchedBlocks.some((block) => block.weekday === day)) {
        const duration = Math.max(
          60,
          Math.min(
            16 * 60,
            dailyHours * 60,
            EDITOR_END_MINUTES - EDITOR_START_MINUTES,
          ),
        );
        const start = Math.max(
          EDITOR_START_MINUTES,
          Math.min(14 * 60, EDITOR_END_MINUTES - duration),
        );
        setDraftBlocks([...watchedBlocks, {
          weekday: day,
          startTime: editorClock(start),
          endTime: editorClock(start + duration),
        }], next);
      } else {
        setRestDays(next);
        setRestDayCount(next.size);
      }
      setEditorMessage(DAY_LABELS[day] + ' is now a workday.');
    } else {
      if (next.size >= 6) {
        setEditorMessage('A schedule needs at least one workday, so at most six days can be marked as rest.');
        return;
      }
      next.add(day);
      const nextBlocks = watchedBlocks.filter((block) => block.weekday !== day);
      if (selectedBlockIndex !== null && watchedBlocks[selectedBlockIndex]?.weekday === day) {
        setSelectedBlockIndex(null);
      } else if (selectedBlockIndex !== null) {
        const selected = watchedBlocks[selectedBlockIndex];
        setSelectedBlockIndex(selected ? nextBlocks.indexOf(selected) : null);
      }
      setDraftBlocks(nextBlocks, next);
      setEditorMessage(DAY_LABELS[day] + ' is now a rest day. Redistribute those hours to another workday.');
    }
    setFormError(null);
  };

  const adjustSelected = (operation: 'earlier' | 'later' | 'shorter' | 'longer') => {
    if (mutation.isPending || selectedBlockIndex === null) return;
    const block = watchedBlocks[selectedBlockIndex];
    if (!block) return;
    const start = clockTimeToMinutes(block.startTime);
    const end = clockTimeToMinutes(block.endTime);
    const duration = end - start;
    const nextStart = operation === 'earlier'
      ? Math.max(EDITOR_START_MINUTES, start - 60)
      : operation === 'later'
        ? Math.min(EDITOR_END_MINUTES - duration, start + 60)
        : start;
    const nextEnd = operation === 'shorter'
      ? Math.max(start + 60, end - 60)
      : operation === 'longer'
        ? Math.min(EDITOR_END_MINUTES, end + 60)
        : nextStart + duration;
    const proposed = {
      ...block,
      startTime: editorClock(nextStart),
      endTime: editorClock(nextEnd),
    };
    if (!isValidEditorPlacement(watchedBlocks, selectedBlockIndex, proposed)) {
      setEditorMessage('Cannot move or resize this block: it would overlap another of your blocks.');
      return;
    }
    const next = watchedBlocks.map((item) => ({ ...item }));
    next[selectedBlockIndex] = proposed;
    setDraftBlocks(next);
    setEditorMessage('');
  };

  const selectedBlock =
    selectedBlockIndex === null ? null : watchedBlocks[selectedBlockIndex] ?? null;

  if (teamQuery.isPending || mineQuery.isPending) {
    return <SchedulePageSkeleton />;
  }

  if (teamQuery.isError || mineQuery.isError) {
    return (
      <section className="schedule-state error" role="alert">
        <h1>Schedule could not be loaded</h1>
        <p>{(teamQuery.error ?? mineQuery.error)?.message}</p>
        <button
          className="schedule-button primary"
          onClick={() => void Promise.all([teamQuery.refetch(), mineQuery.refetch()])}
        >
          Try again
        </button>
      </section>
    );
  }

  const members = teamQuery.data?.members ?? [];
  const ownMember = members.find((item) => item.id === member?.id);
  const ownSchedule = mineQuery.data?.schedule ?? ownMember?.schedule ?? null;
  // Rest preferences are not persisted independently. Infer only unscheduled
  // days for the signed-in member, never hard-code weekends as rest.
  const displayedRestDays = new Set(
    ownSchedule?.restDays ?? initialRestDays(ownSchedule?.blocks ?? []),
  );
  const ventures = Array.from(
    new Map(members.flatMap((item) => (item.ventures?.length ? item.ventures : item.venture ? [item.venture] : []).map(v => [v.id, v] as const))).values(),
  ).sort((left, right) => left.name.localeCompare(right.name));
  const peopleIds = selectedPeopleIds ?? members.map((item) => item.id);
  const filteredMembers = members.filter(
    (item) =>
      peopleIds.includes(item.id) &&
      (!ventureId || (item.ventures?.some(v => v.id === ventureId) || item.venture?.id === ventureId)),
  );
  const visibleBlockCount = filteredMembers.reduce(
    (total, item) => total + (item.schedule?.blocks.length ?? 0),
    0,
  );

  const togglePerson = (memberId: string) => {
    const currentIds = selectedPeopleIds ?? members.map((item) => item.id);
    const nextIds = currentIds.includes(memberId)
      ? currentIds.filter((id) => id !== memberId)
      : [...currentIds, memberId];
    setSelectedPeopleIds(nextIds.length === members.length ? null : nextIds);
  };

  const currentWeek = weekParam ?? currentMondayYmd();
  const currentRange = weekRangeLabel(currentWeek);
  const shiftsDateLabels = weekDateLabels(currentWeek);
  const scheduledMinutes = selectedWorkMember?.scheduledMinutes ?? 0;
  const workedSeconds =
    historyQuery.data?.totalDurationSeconds ?? selectedWorkMember?.actualWorkedSeconds ?? 0;
  const varianceSeconds = workedSeconds - scheduledMinutes * 60;
  const overlapSeconds = scheduleOverlapSeconds(
    historyQuery.data,
    selectedMember?.schedule ?? null,
  );

  const shiftWeek = (days: number) => {
    const next = addDaysYmd(currentWeek, days);
    setWeekParam(next === currentMondayYmd() ? undefined : next);
    setSelectedDay(null);
  };

  return (
    <section className="schedule-page" aria-labelledby="schedule-title">
      <header className="schedule-header">
        <div>
          <p className="page-kicker">COMPANY AVAILABILITY</p>
          <h1 id="schedule-title">Schedule</h1>
          <p>Chosen startup duty hours in one merged weekly calendar.</p>
        </div>
        <div className="schedule-header-actions">
          <div className="schedule-tabs" role="tablist" aria-label="Schedule view">
            <button
              role="tab"
              aria-selected={view === 'team'}
              className={view === 'team' ? 'active' : ''}
              onClick={() => setView('team')}
            >
              Team Schedule
            </button>
            <button
              role="tab"
              aria-selected={view === 'shifts'}
              className={view === 'shifts' ? 'active' : ''}
              onClick={() => {
                setConfiguring(false);
                setView('shifts');
              }}
            >
              Shifts
            </button>
          </div>
          {!configuring && (ownSchedule || view === 'shifts') && (
            <button className="schedule-button primary" onClick={enterConfiguration}>
              Configure My Schedule
            </button>
          )}
        </div>
      </header>

      {view === 'shifts' ? (
        <section className="shifts-workspace" aria-label="Shifts">
          <span className="schedule-compat-label">Weekly work history</span>
          <div className="shift-filter-card">
            <div>
              <p className="page-kicker">SHIFT FILTERS</p>
              <strong>Member work history</strong>
              <p>Compare scheduled commitment and actual sessions one week at a time.</p>
            </div>
            <div className="shift-filter-controls">
              <label className="schedule-select-field">
                <span>Member</span>
                <select
                  value={selectedMember?.id ?? ''}
                  onChange={(event) => {
                    const nextMemberId = event.target.value;
                    setSelectedMemberId(nextMemberId);
                    setSelectedDay(null);
                    setSearchParams((current) => {
                      const next = new URLSearchParams(current);
                      next.set('view', 'shifts');
                      next.set('member', nextMemberId);
                      return next;
                    }, { replace: true });
                  }}
                >
                  {members.map((item) => (
                    <option key={item.id} value={item.id}>
                      {item.fullName}
                    </option>
                  ))}
                </select>
              </label>
              <div className="shift-week-picker">
                <span>Week</span>
                <div>
                  <button type="button" aria-label="Previous week" onClick={() => shiftWeek(-7)}>
                    ‹
                  </button>
                  <strong>{currentRange}</strong>
                  <button type="button" aria-label="Next week" onClick={() => shiftWeek(7)}>
                    ›
                  </button>
                </div>
              </div>
            </div>
          </div>

          <div className="shift-stat-grid">
            <ShiftStat label="Scheduled" value={formatMinutes(scheduledMinutes)} note="Effective planned hours" />
            <ShiftStat label="Worked" value={formatHours(workedSeconds)} note="Recorded Time In / Out" />
            <ShiftStat label="Variance" value={formatSignedHours(varianceSeconds)} note="Worked minus scheduled" />
            <ShiftStat
              label="Schedule overlap"
              value={historyQuery.isSuccess ? formatHours(overlapSeconds) : '—'}
              note="Worked inside planned windows"
            />
          </div>

          {historyQuery.isError && (
            <p role="alert">
              Work history unavailable. <button type="button" onClick={() => void historyQuery.refetch()}>Retry</button>
            </p>
          )}

          <section className="shift-week-card">
            <header>
              <div>
                <strong>Week comparison</strong>
                <p>Click any day to inspect its schedule and actual sessions.</p>
              </div>
              {scheduledMinutes > 0 && workedSeconds >= scheduledMinutes * 60 && (
                <span className="fulfilled-pill">Commitment fulfilled ✓</span>
              )}
            </header>
            <div className="shift-timeline-axis" aria-hidden="true">
              <span />
              <div className="shift-timeline-axis-track">
                {SHIFT_TIMELINE_TICKS.map((tick) => (
                  <span
                    key={tick.minutes}
                    style={{ left: (tick.minutes / SHIFT_TIMELINE_MINUTES) * 100 + '%' }}
                  >
                    {tick.label}
                  </span>
                ))}
              </div>
              <span />
            </div>
            <div className="shift-day-list">
              {WEEKDAYS.map((weekday) => {
                const plannedSegments = plannedTimelineSegments(
                  selectedMember?.schedule ?? null,
                  weekday,
                );
                const planned = plannedSegments.reduce(
                  (total, segment) => total + segment.endMinutes - segment.startMinutes,
                  0,
                );
                const hasActualTimeline = historyQuery.isSuccess;
                const actualSegments = hasActualTimeline
                  ? actualTimelineSegments(historyQuery.data, weekday)
                  : [];
                const actual = hasActualTimeline
                  ? dayActualSeconds(historyQuery.data, weekday)
                  : 0;
                return (
                  <button
                    type="button"
                    className={'shift-day-row' + (selectedDay === weekday ? ' selected' : '')}
                    key={weekday}
                    onClick={() => setSelectedDay(weekday)}
                  >
                    <div className="shift-day-label">
                      <strong>{DAY_LABELS[weekday]}</strong>
                      <span>{shiftsDateLabels[weekday]}</span>
                    </div>
                    <div className="shift-day-bars">
                      <TimelineBar
                        label="Planned"
                        segments={plannedSegments}
                        variant="planned"
                      />
                      <TimelineBar
                        label="Actual"
                        segments={actualSegments}
                        variant="actual"
                        unavailable={!hasActualTimeline}
                      />
                    </div>
                    <strong className="shift-day-total">
                      {formatHours(actual)} / {formatMinutes(planned)}
                    </strong>
                  </button>
                );
              })}
            </div>
          </section>

          {selectedDay && (
            <DayInspector
              weekday={selectedDay}
              schedule={selectedMember?.schedule ?? null}
              history={historyQuery.data}
              dateLabel={shiftsDateLabels[selectedDay]}
            />
          )}
        </section>
      ) : (
        <>
          <section className="schedule-filters" aria-label="Schedule filters">
            <div className="schedule-filterbar">
              <details className="schedule-people-filter">
                <summary>
                  <span className="schedule-filter-control-label">People</span>
                  <span className="schedule-filter-control">
                    {peopleIds.length === members.length
                      ? 'All ' + members.length + ' members'
                      : peopleIds.length + ' selected'}
                    <span aria-hidden="true">⌄</span>
                  </span>
                </summary>
                <div className="schedule-people-menu">
                  {members.map((item) => (
                    <label key={item.id}>
                      <input
                        type="checkbox"
                        aria-label={item.fullName}
                        checked={peopleIds.includes(item.id)}
                        onChange={() => togglePerson(item.id)}
                      />
                      <span aria-hidden="true" data-label={item.fullName} />
                    </label>
                  ))}
                </div>
              </details>

              <label className="schedule-filter-field">
                <span>Venture</span>
                <select
                  aria-label="Venture"
                  value={ventureId}
                  onChange={(event) => setVentureId(event.target.value)}
                >
                  <option value="">All ventures</option>
                  {ventures.map((venture) => (
                    <option key={venture.id} value={venture.id}>
                      {venture.name}
                    </option>
                  ))}
                </select>
              </label>

              <div className="schedule-filter-field">
                <span>View</span>
                <div className="schedule-static-value">Merged week</div>
              </div>

              <div className="schedule-filter-field">
                <span>Time range</span>
                <div className="schedule-static-value">7:00 AM – 12:00 AM</div>
              </div>

              <div className="schedule-filter-summary">
                <span>Showing</span>
                <strong>Merged schedule · {filteredMembers.length} visible</strong>
              </div>
            </div>
          </section>

          {configuring && (
            <form
              className="schedule-config-drawer"
              aria-busy={mutation.isPending}
              onSubmit={form.handleSubmit(submitSchedule)}
            >
              <div className="schedule-config-topline">
                <div>
                  <p className="page-kicker">PERSONAL SCHEDULE</p>
                  <h2>Configure My Schedule</h2>
                  <p>Set your initial workload, then shape the week directly on the calendar.</p>
                </div>
                <div className={'schedule-balance' + (weekMinutes(watchedBlocks) === targetMinutes ? ' matched' : ' unmatched')} aria-label="Weekly schedule progress">
                  <span className="schedule-balance-label">WEEKLY PROGRESS</span>
                  <strong>Scheduled {formatMinutes(weekMinutes(watchedBlocks))} / Target {formatMinutes(targetMinutes)}</strong>
                </div>
              </div>
              <div className="schedule-config-toolbar">
                <label>
                  <span>Hours per week</span>
                  <input
                    aria-label="Hours per week"
                    type="number"
                    min="1"
                    max="119"
                    step="1"
                    value={targetMinutes === 0 ? '' : targetMinutes / 60}
                    onChange={(event) => {
                      // Keep the field empty while the user replaces its value.
                      // Clamping each intermediate keystroke turns "20" into
                      // "119" when the previous value was cleared to 1.
                      if (event.target.value === '') {
                        form.setValue('targetWeeklyMinutes', 0, { shouldDirty: true });
                        return;
                      }
                      const hours = Math.max(
                        1,
                        Math.min(119, Math.round(Number(event.target.value) || 1)),
                      );
                      form.setValue('targetWeeklyMinutes', hours * 60, { shouldDirty: true });
                    }}
                    onBlur={() => {
                      if (!targetMinutes) {
                        form.setValue('targetWeeklyMinutes', 60, { shouldDirty: true });
                      }
                    }}
                  />
                </label>
                <label>
                  <span>Initial hours per day</span>
                  <input
                    aria-label="Initial hours per day"
                    type="number"
                    min="1"
                    max="16"
                    step="1"
                    value={dailyHours}
                    onChange={(event) =>
                      setDailyHours(
                        Math.max(1, Math.min(16, Math.round(Number(event.target.value) || 1))),
                      )
                    }
                  />
                </label>
                <label>
                  <span>Rest days</span>
                  <input
                    aria-label="Rest days"
                    type="number"
                    min="0"
                    max="6"
                    step="1"
                    value={restDayCount ?? ''}
                    onChange={(event) => {
                      if (event.target.value === '') {
                        setRestDayCount(null);
                        return;
                      }
                      applyRestDayCount(Number(event.target.value));
                    }}
                    onBlur={() => {
                      if (restDayCount === null) applyRestDayCount(0);
                    }}
                  />
                </label>
                <button type="button" className="schedule-button primary" disabled={mutation.isPending} onClick={generateWeek}>
                  Generate initial schedule
                </button>
              </div>
              <div className="schedule-selected-tools">
                <div className="schedule-selected-summary">
                  <span className="schedule-editor-eyebrow">SELECTED BLOCK</span>
                  <strong>
                    {selectedBlock
                      ? DAY_LABELS[selectedBlock.weekday] + ' · ' + formatClock(selectedBlock.startTime) +
                        '–' + formatClock(selectedBlock.endTime) + ' · ' +
                        formatMinutes(clockTimeToMinutes(selectedBlock.endTime) - clockTimeToMinutes(selectedBlock.startTime))
                      : 'Select one of your schedule blocks.'}
                  </strong>
                  {selectedBlock && selectedBlockIndex !== null && (
                    <div className="schedule-block-assignment">
                      <label>Venture for this block
                        <select value={selectedBlock.ventureId ?? ''} onChange={event => { form.setValue(`blocks.${selectedBlockIndex}.ventureId`, event.target.value || null, {shouldDirty:true}); form.setValue(`blocks.${selectedBlockIndex}.roleName`, null, {shouldDirty:true}); }}>
                          <option value="">Unassigned</option>
                          {ownMember?.ventures?.map(v=><option key={v.id} value={v.id}>{v.name}</option>)}
                        </select>
                      </label>
                      {selectedBlock.ventureId && <label>Work role (optional)
                        <select value={selectedBlock.roleName ?? ''} onChange={event => form.setValue(`blocks.${selectedBlockIndex}.roleName`,event.target.value || null,{shouldDirty:true})}>
                          <option value="">Unassigned role</option>
                          {ownMember?.ventures?.find(v=>v.id===selectedBlock.ventureId)?.roles?.map(role=><option key={role} value={role}>{role}</option>)}
                        </select>
                      </label>}
                    </div>
                  )}
                  <p>{selectedBlock ? 'Adjust the selected block or drag it in the calendar.' : 'Choose your own block below to adjust its time.'}</p>
                </div>
                <div className="schedule-selected-actions" aria-label="Adjust selected schedule block">
                  <button type="button" className="schedule-button" disabled={!selectedBlock || mutation.isPending} onClick={() => adjustSelected('earlier')}>Earlier</button>
                  <button type="button" className="schedule-button" disabled={!selectedBlock || mutation.isPending} onClick={() => adjustSelected('later')}>Later</button>
                  <button type="button" className="schedule-button" disabled={!selectedBlock || mutation.isPending} onClick={() => adjustSelected('shorter')}>− 1 hour</button>
                  <button type="button" className="schedule-button" disabled={!selectedBlock || mutation.isPending} onClick={() => adjustSelected('longer')}>+ 1 hour</button>
                </div>
              </div>
              {editorMessage && <p className="schedule-editor-message" role="status">{editorMessage}</p>}
              <div className="schedule-config-advanced">
                <details>
                  <summary>Fine-tune blocks using time inputs</summary>
                  <div className="schedule-block-editor">
                    <button
                      className="schedule-button"
                      type="button"
                      onClick={() => {
                        if (mutation.isPending) return;
                        const day = WEEKDAYS.find((item) => !restDays.has(item) && !watchedBlocks.some((block) => block.weekday === item && clockTimeToMinutes(block.startTime) < 17 * 60 && clockTimeToMinutes(block.endTime) > 14 * 60));
                        if (!day) {
                          setEditorMessage('No free 2 PM–5 PM workday is available. Adjust an existing block or unmark a rest day.');
                          return;
                        }
                        blocks.append({ weekday: day, startTime: '14:00', endTime: '17:00' });
                        setSelectedBlockIndex(watchedBlocks.length);
                      }}
                    >
                      Add Block
                    </button>
                    {blocks.fields.map((field, index) => (
                      <div className="schedule-block-row" key={field.id}>
                        <label>
                          <span>Day</span>
                          <select
                            aria-label={'Day ' + (index + 1)}
                            {...form.register(`blocks.${index}.weekday`)}
                          >
                            {WEEKDAYS.map((day) => (
                              <option key={day} value={day} disabled={restDays.has(day)}>
                                {DAY_LABELS[day]}{restDays.has(day) ? ' (rest day)' : ''}
                              </option>
                            ))}
                          </select>
                        </label>
                        <label>
                          <span>Start</span>
                          <input aria-label={index === 0 ? 'Start' : 'Start ' + (index + 1)} type="time" {...form.register(`blocks.${index}.startTime`)} />
                        </label>
                        <label>
                          <span>End</span>
                          <Controller
                            control={form.control}
                            name={`blocks.${index}.endTime`}
                            render={({ field }) => (
                              <input
                                {...field}
                                aria-label={index === 0 ? 'End' : 'End ' + (index + 1)}
                                type="time"
                                value={field.value === '24:00' ? '00:00' : field.value ?? ''}
                                onChange={(event) => field.onChange(
                                  event.target.value === '00:00' ? '24:00' : event.target.value,
                                )}
                              />
                            )}
                          />
                        </label>
                        <button
                          type="button"
                          className="schedule-remove"
                          aria-label={'Remove block ' + (index + 1)}
                          onClick={() => {
                            blocks.remove(index);
                            setSelectedBlockIndex((selected) => selected === null ? null : selected === index ? null : selected > index ? selected - 1 : selected);
                          }}
                        >×</button>
                      </div>
                    ))}
                  </div>
                </details>
              </div>
              {formError && <p className="schedule-message error" role="alert">{formError}</p>}
              {mutation.isError && <p className="schedule-message error" role="alert">{mutation.error.message}</p>}
              <div className="schedule-config-footer">
                <span>Your edits remain a draft until you finish.</span>
                <div className="schedule-form-actions">
                  <button type="button" className="schedule-button" disabled={mutation.isPending} onClick={() => {
                  const saved = mineQuery.data?.schedule ?? null;
                  form.reset(defaultFormValues(saved));
                  const savedRestDays = saved?.restDays ?? initialRestDays(saved?.blocks ?? []);
                  setRestDays(new Set(savedRestDays));
                  setRestDayCount(savedRestDays.length);
                  setDailyHours(4);
                  setSelectedBlockIndex(null);
                  setEditorMessage('');
                  mutation.reset();
                  setConfiguring(false);
                  setFormError(null);
                  }}>Cancel</button>
                  <button type="submit" className="schedule-button primary" disabled={mutation.isPending}>
                    {mutation.isPending ? 'Saving...' : 'Done configuring'}
                  </button>
                </div>
              </div>
            </form>
          )}

          {!ownSchedule && !configuring && (
            <section className="schedule-empty hero schedule-setup-notice" aria-labelledby="schedule-setup-heading" role="status">
              <div className="schedule-empty-icon" aria-hidden="true">↔</div>
              <div className="schedule-setup-copy">
                <p className="page-kicker">YOUR AVAILABILITY</p>
                <h2 id="schedule-setup-heading">You haven't set your schedule yet</h2>
                <p>
                  Add your weekly hours and rest days so teammates know when you're available.
                  You can still Time In without a schedule.
                </p>
              </div>
              <button type="button" className="schedule-button primary" onClick={enterConfiguration}>
                Configure My Schedule
              </button>
            </section>
          )}

          <section className="schedule-panel team-panel">
            <div className="schedule-panel-heading">
              <div>
                <p className="page-kicker">MERGED WEEK</p>
                <h2>Team Schedule</h2>
                <p>
                  Each horizontal band is one hour. Your selected viewer&apos;s blocks
                  stay visible alongside the rest of the team.
                </p>
              </div>
              <div className="schedule-legend" aria-label="Schedule legend">
                <span><i className="mine" />Your movable schedule</span>
                <span><i className="team" />Team schedule</span>
                <span><i className="rest" />Your rest day</span>
              </div>
            </div>

            {configuring ? (
              <EditableTeamCalendar
                members={filteredMembers}
                currentMemberId={member?.id}
                currentMemberName={member?.fullName ?? 'You'}
                dateLabels={currentWeekDateLabels()}
                blocks={watchedBlocks}
                restDays={restDays}
                selectedIndex={selectedBlockIndex}
                onSelect={setSelectedBlockIndex}
                onChange={setDraftBlocks}
                onToggleRest={toggleRestDay}
                onMessage={setEditorMessage}
                disabled={mutation.isPending}
              />
            ) : (
              <TeamCalendar
                members={filteredMembers}
                currentMemberId={member?.id}
                dateLabels={currentWeekDateLabels()}
                restDays={displayedRestDays}
              />
            )}

            {!configuring && visibleBlockCount === 0 && (
              <div className="schedule-calendar-empty">
                No schedule blocks match these filters.
              </div>
            )}
          </section>

          <aside className="schedule-note">
            <span aria-hidden="true">↔</span>
            <div>
              <strong>Redistribute hours instead of forcing identical days.</strong>
              <p>
                Generate a base schedule, mark rest days, then move your own blocks
                while keeping the weekly target visible.
              </p>
            </div>
          </aside>
        </>
      )}
    </section>
  );
}

function ShiftStat({
  label,
  value,
  note,
}: {
  label: string;
  value: string;
  note: string;
}) {
  return (
    <article className="shift-stat">
      <span>{label}</span>
      <strong>{value}</strong>
      <small>{note}</small>
    </article>
  );
}

function TimelineBar({
  label,
  segments,
  variant,
  unavailable = false,
}: {
  label: string;
  segments: ShiftTimelineSegment[];
  variant: 'planned' | 'actual';
  unavailable?: boolean;
}) {
  return (
    <div className="timeline-row">
      <span>{label}</span>
      <div
        className={'timeline-track' + (unavailable ? ' unavailable' : '')}
        aria-label={label + ' timeline'}
      >
        {segments.map((segment, index) => {
          const start = Math.max(
            0,
            Math.min(SHIFT_TIMELINE_MINUTES, segment.startMinutes),
          );
          const end = Math.max(
            start,
            Math.min(SHIFT_TIMELINE_MINUTES, segment.endMinutes),
          );
          return (
            <i
              key={index}
              className={variant === 'actual' && segment.status === 'OPEN' ? 'active' : variant}
              data-start-minutes={start}
              data-end-minutes={end}
              style={{
                left: (start / SHIFT_TIMELINE_MINUTES) * 100 + '%',
                width: ((end - start) / SHIFT_TIMELINE_MINUTES) * 100 + '%',
              }}
            />
          );
        })}
      </div>
    </div>
  );
}

function DayInspector({
  weekday,
  schedule,
  history,
  dateLabel,
}: {
  weekday: Weekday;
  schedule: TeamScheduleResponse['members'][number]['schedule'];
  history?: WorkSessionHistoryResponse;
  dateLabel: string;
}) {
  const planned = schedule?.blocks.filter((block) => block.weekday === weekday) ?? [];
  const actual = history
    ? history.sessions.filter((session) =>
        Boolean(sessionDayOverlap(session, history, weekday)),
      )
    : [];

  return (
    <section className="day-inspector">
      <header>
        <div>
          <p className="page-kicker">DAY INSPECTOR</p>
          <h3>{DAY_LABELS[weekday]} · {dateLabel}</h3>
        </div>
        <span>Schedule overrides are not configured yet.</span>
      </header>
      <div className="day-inspector-columns">
        <div>
          <strong>Planned schedule</strong>
          {planned.length ? (
            planned.map((block) => (
              <p key={block.id}>{formatClock(block.startTime)} – {formatClock(block.endTime)}</p>
            ))
          ) : (
            <p>Rest day</p>
          )}
        </div>
        <div>
          <strong>Actual sessions</strong>
          {actual.length ? (
            actual.map((item) => (
              <p key={item.id}>
                {formatManilaDateTime(item.timeIn)}
                {item.timeOut ? ' – ' + formatManilaDateTime(item.timeOut) : ' – Working now'}
                <span className={item.status === 'OPEN' ? 'session-active-label' : 'session-completed-label'}>
                  {item.status === 'OPEN' ? ' · Ongoing' : item.status === 'NEEDS_CORRECTION' ? ' · Needs correction' : ' · Completed'}
                </span>
                {item.summary && <span className="day-inspector-summary">Summary: {item.summary}</span>}
              </p>
            ))
          ) : (
            <p>No recorded session.</p>
          )}
        </div>
      </div>
    </section>
  );
}

function TeamCalendar({
  members,
  currentMemberId,
  dateLabels,
  restDays,
}: {
  members: TeamScheduleResponse['members'];
  currentMemberId?: string;
  dateLabels: Record<Weekday, string>;
  restDays: ReadonlySet<Weekday>;
}) {
  const hours = Array.from(
    { length: (CALENDAR_END_MINUTES - CALENDAR_START_MINUTES) / 60 },
    (_, index) => CALENDAR_START_MINUTES + index * 60,
  );

  return (
    <>
      <div className="schedule-calendar-scroll">
        <div className="schedule-calendar-stage">
          <div className="schedule-calendar-head-row">
            <div className="schedule-calendar-time-head">Time</div>
            {WEEKDAYS.map((day) => (
              <div
                className={
                  'schedule-calendar-day-head' +
                  (restDays.has(day) ? ' rest-day' : '')
                }
                key={day}
              >
                <strong>{DAY_LABELS[day]}</strong>
                <small>{dateLabels[day]}</small>
                {restDays.has(day) && <span title="Inferred from your unscheduled days">Rest</span>}
              </div>
            ))}
          </div>
          <div className="schedule-calendar-body">
            <div className="schedule-time-axis">
              {hours.map((minutes) => (
                <div key={minutes}>{formatClock(minutesToClock(minutes))}</div>
              ))}
              <div className="schedule-day-end">12:00 AM</div>
            </div>
            {WEEKDAYS.map((day) => (
              <CalendarDay
                day={day}
                members={members}
                currentMemberId={currentMemberId}
                restDays={restDays}
                key={day}
              />
            ))}
          </div>
        </div>
      </div>
      <div className="compact-team-week">
        {WEEKDAYS.map((day) => {
          const dayEntries = members.flatMap((calendarMember) =>
            (calendarMember.schedule?.blocks ?? [])
              .filter((block) => block.weekday === day)
              .map((block) => ({ calendarMember, block })),
          );
          return (
            <article key={day}>
              <header>
                <strong>{DAY_LABELS[day]}</strong>
                <span>{dateLabels[day]}</span>
              </header>
              <div>
                {dayEntries.length ? (
                  dayEntries.map(({ calendarMember, block }) => (
                    <div
                      className={calendarMember.id === currentMemberId ? 'mine' : ''}
                      key={calendarMember.id + ':' + block.id}
                    >
                      <strong aria-label={calendarMember.fullName} data-label={calendarMember.fullName} />
                      <span
                        aria-label={formatClock(block.startTime) + ' - ' + formatClock(block.endTime)}
                        data-label={formatClock(block.startTime) + ' - ' + formatClock(block.endTime)}
                      />
                    </div>
                  ))
                ) : (
                  <p>No shared availability</p>
                )}
              </div>
            </article>
          );
        })}
      </div>
    </>
  );
}

function CalendarDay({
  day,
  members,
  currentMemberId,
  restDays,
}: {
  day: Weekday;
  members: TeamScheduleResponse['members'];
  currentMemberId?: string;
  restDays: ReadonlySet<Weekday>;
}) {
  const entries = members
    .flatMap((calendarMember) =>
      (calendarMember.schedule?.blocks ?? [])
        .filter((block) => block.weekday === day)
        .map((block) => ({
          calendarMember,
          block,
          start: clockTimeToMinutes(block.startTime),
          end: clockTimeToMinutes(block.endTime),
        })),
    )
    .filter(
      (entry) =>
        entry.end > CALENDAR_START_MINUTES &&
        entry.start < CALENDAR_END_MINUTES,
    )
    .sort(
      (left, right) =>
        left.start -
          right.start ||
        left.end -
          right.end ||
        left.calendarMember.fullName.localeCompare(right.calendarMember.fullName),
    );

  const laneEnds: number[] = [];
  const positioned = entries.map((entry) => {
    let lane = laneEnds.findIndex((end) => end <= entry.start);
    if (lane === -1) lane = laneEnds.length;
    laneEnds[lane] = entry.end;
    return { ...entry, lane };
  });
  const laneCount = Math.max(1, laneEnds.length);

  return (
    <div
      className={
        'schedule-calendar-day' +
        (entries.length === 0 ? ' empty' : '') +
        (restDays.has(day) ? ' rest-day' : '')
      }
      aria-label={DAY_LABELS[day]}
    >
      {positioned.map(({ calendarMember, block, start, end, lane }) => {
        const visibleStart = Math.max(start, CALENDAR_START_MINUTES);
        const visibleEnd = Math.min(end, CALENDAR_END_MINUTES);
        const top =
          ((visibleStart - CALENDAR_START_MINUTES) / 60) * CALENDAR_ROW_HEIGHT;
        const height = ((visibleEnd - visibleStart) / 60) * CALENDAR_ROW_HEIGHT;
        const width = 100 / laneCount;
        // Inset every edge so the block border and selection outline stay
        // wholly inside the day, even at 7 AM or at the end of the grid.
        const style = {
          top: top + 6,
          height: Math.max(12, height - 12),
          left: 'calc(' + lane * width + '% + 6px)',
          width: 'calc(' + width + '% - 12px)',
        } satisfies CSSProperties;

        return (
          <div
            className={
              'schedule-calendar-block' +
              (calendarMember.id === currentMemberId ? ' mine' : '') +
              (width < 34 ? ' thin' : '')
            }
            key={block.id}
            style={style}
            title={
              calendarMember.fullName +
              ': ' +
              formatClock(block.startTime) +
              ' - ' +
              formatClock(block.endTime)
            }
          >
            <strong>{calendarMember.fullName}</strong>
            <small>{formatClock(block.startTime)} - {formatClock(block.endTime)}</small>
          </div>
        );
      })}
    </div>
  );
}
