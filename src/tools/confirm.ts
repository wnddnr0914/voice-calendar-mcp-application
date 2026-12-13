import { calendarGuidance } from '../speak/calendar';
import { ConfirmInput, ToolFailure, type CalEvent, type CalendarWrite, type Deps,
  type EventDraft, type HistoryEntry, type PendingAction, type ToolDef } from '../contracts';
import { recur } from '../recur';
import { speak } from '../speak';

function calendarWrite(draft: EventDraft): CalendarWrite {
  const { recurrence, skip_dates, ...fields } = draft;
  return recurrence ? { ...fields, rrule: recur.toGoogle(recurrence, draft.start, skip_dates, draft.all_day) } : fields;
}

function shift(start: string, ms: number) {
  return new Date(Date.parse(start) + ms + 32400000).toISOString().slice(0,19) + '+09:00';
}

async function execute(action: PendingAction, deps: Deps, entry: HistoryEntry) {
  const { calendar } = deps;
  const created = entry.created_ids = [] as string[];
  const before = entry.before = [] as CalEvent[];
  if (action.kind === 'create') {
    if (!action.drafts.length) throw new ToolFailure('E_CALENDAR');
    entry.summary = action.drafts[0]!.title;
    for (const draft of action.drafts) created.push((await calendar.insert(calendarWrite(draft))).id);
    return;
  }

  const target = await calendar.get(action.target_id);
  if (!target) throw new ToolFailure('E_CALENDAR');
  entry.summary = target.title;
  const series = target.recurring_event_id && action.scope !== 'this'
    ? await calendar.get(target.recurring_event_id) : target;
  if (!series) throw new ToolFailure('E_CALENDAR');

  if (action.scope === 'following' && target.recurring_event_id) {
    const parsed = recur.fromGoogle(series.rrule ?? [], series.start);
    if (!parsed) throw new ToolFailure('E_CALENDAR');
    const split = target.start.slice(0,10);
    const until = shift(target.start, -86400000).slice(0,10);
    const prior = { ...parsed.recurrence, count: undefined, until };
    const first = recur.expand(parsed.recurrence, series.start, { limit:1 })[0];
    if (!first) throw new ToolFailure('E_CALENDAR');
    if (first.slice(0,10) >= split) {
      before.push((await calendar.remove(series.id)).before);
    } else {
      const rrule = recur.toGoogle(prior, series.start, parsed.skip_dates.filter(d => d < split), series.all_day);
      before.push((await calendar.update(series.id, { rrule })).before);
    }
    if (action.kind === 'update') {
      const remaining = { ...parsed.recurrence };
      // COUNT는 EXDATE로 빠진 회차도 포함한다.
      if (remaining.count) remaining.count -= recur.count(prior, series.start) ?? 0;
      if (remaining.count !== undefined && remaining.count < 1) throw new ToolFailure('E_CALENDAR');
      const next: EventDraft = {
        title:target.title, start:target.start, end:target.end, location:target.location,
        group_id:target.group_id, all_day:target.all_day, recurrence:remaining,
        skip_dates:parsed.skip_dates.filter(d => d >= split), ...action.changes,
      };
      created.push((await calendar.insert(calendarWrite(next))).id);
    }
    return;
  }
  if (action.kind === 'delete') {
    before.push((await calendar.remove(series.id)).before);
    return;
  }
  const { recurrence, skip_dates, ...values } = action.changes;
  const patch: Partial<CalendarWrite> = { ...values };
  if (series.id !== target.id) {
    for (const key of ['start','end'] as const) {
      if (values[key]) patch[key] = shift(series[key], Date.parse(values[key]) - Date.parse(target[key]));
    }
  }
  if (recurrence) patch.rrule = recur.toGoogle(recurrence, patch.start ?? series.start, skip_dates, series.all_day);
  before.push((await calendar.update(series.id, patch)).before);
}

/** 일회용 확인 토큰에 묶인 변경만 적용하고 복원용 스냅샷을 남긴다. */
export const confirmTool: ToolDef<typeof ConfirmInput> = {
  name:'confirm', schema:ConfirmInput, owner:'T6',
  annotations:{ readOnlyHint:false, destructiveHint:true },
  async handler({confirm_token}, deps) {
    const result = await deps.tokens.consume(confirm_token);
    if (!result.ok) {
      const code = ({ not_found:'E_TOKEN_NOT_FOUND', expired:'E_TOKEN_EXPIRED', tampered:'E_TOKEN_TAMPERED' } as const)[result.reason];
      return { status:'error', speak:speak.error(code), data:{error_code:code} };
    }
    const { action } = result;
    const entry: HistoryEntry = { kind:action.kind, at:deps.clock.now(), id:crypto.randomUUID(), summary:'' };
    const done = speak.done(action.kind);
    try {
      await execute(action, deps, entry);
      await deps.history.push(entry);
    } catch (error) {
      if (entry.created_ids?.length || entry.before?.length) {
        try {
          await deps.calendar.restore(entry.before ?? [], entry.created_ids);
        } catch {
          // 보상 작업도 실패하면 사용자가 undo_last로 재시도할 수 있게 남긴다.
          await deps.history.push(entry);
        }
      }
      const code = error instanceof ToolFailure && error.code === 'E_AUTH' ? 'E_AUTH' : 'E_CALENDAR';
      return calendarGuidance(error) ?? {status:'error', speak:speak.error(code), data:{error_code:code}};
    }
    const event_ids = [...(entry.before ?? []).map(e=>e.id), ...(entry.created_ids ?? [])];
    return {status:'ok', speak:done, data:{event_ids}};
  },
};
