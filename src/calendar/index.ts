import { TZDate } from '@date-fns/tz';
import { formatISO } from 'date-fns';
import { ToolFailure, type CalendarPort, type CalendarWrite, type CalEvent } from '../contracts';

export interface GoogleCalendarOptions {
  getAccessToken: () => Promise<string>;
  calendarId?: string;
  evalMode?: boolean;
  fetch?: typeof fetch;
}

/** Keep only a fixed diagnostic category, never Google's response text. */
async function forbidden(response: Response): Promise<ToolFailure> {
  const challenge = response.headers.get('WWW-Authenticate') ?? '';
  const payload = await response.json<{
    error?: { errors?: {reason?: string}[]; details?: {reason?: string}[] };
  }>().catch(() => null);
  const reasons = new Set<string>();
  for (const group of [payload?.error?.errors, payload?.error?.details]) {
    if (Array.isArray(group)) for (const item of group) if (item?.reason) reasons.add(item.reason);
  }
  const has = (...names: string[]) => names.some(name => reasons.has(name));
  const failure = new ToolFailure('E_CALENDAR');
  if (has('SERVICE_DISABLED', 'accessNotConfigured')) return Object.assign(failure, { reason: 'api_disabled' });
  if (has('rateLimitExceeded', 'userRateLimitExceeded', 'quotaExceeded', 'dailyLimitExceeded', 'RATE_LIMIT_EXCEEDED')) {
    return Object.assign(failure, { reason: 'quota' });
  }
  if (has('ACCESS_TOKEN_SCOPE_INSUFFICIENT', 'insufficientPermissions') ||
      /\berror\s*=\s*"?insufficient_scope"?(?:\s|,|$)/i.test(challenge)) {
    return Object.assign(failure, { reason: 'calendar_scope' });
  }
  return failure;
}

const zone = 'Asia/Seoul';
const retryDelays = [300, 900];
type When = { date?: string; dateTime?: string };
interface GoogleEvent {
  id: string;
  status?: string;
  summary?: string;
  start?: When;
  end?: When;
  location?: string;
  eventType?: string;
  recurringEventId?: string;
  recurrence?: string[];
  extendedProperties?: { private?: { vc_group?: string } };
}

function seoul(when?: When): string {
  if (when?.date) return when.date + 'T00:00:00+09:00';
  if (!when?.dateTime) throw new ToolFailure('E_CALENDAR');
  const date = new TZDate(when.dateTime, zone);
  if (!Number.isFinite(date.getTime())) throw new ToolFailure('E_CALENDAR');
  return formatISO(date);
}

function read(event: GoogleEvent): CalEvent {
  if (!event?.id) throw new ToolFailure('E_CALENDAR');
  const type = event.eventType ?? 'default';
  return {
    id: event.id, title: event.summary || '(제목 없음)',
    start: seoul(event.start), end: seoul(event.end), all_day: !!event.start?.date,
    location: event.location,
    event_type: type === 'default' || type === 'outOfOffice' ? type : 'other',
    recurring_event_id: event.recurringEventId, rrule: event.recurrence,
    group_id: event.extendedProperties?.private?.vc_group, untrusted: true,
  };
}

function fields(w: Partial<CalendarWrite>, evalMode = false) {
  const when = (value?: string) => value === undefined ? undefined :
    w.all_day ? { date: value.slice(0, 10) } : { dateTime: value, timeZone: zone };
  return {
    summary: w.title, location: w.location, start: when(w.start), end: when(w.end),
    recurrence: w.rrule,
    extendedProperties: w.group_id !== undefined || evalMode
      ? { private: { vc_group: w.group_id, vc_eval: evalMode ? '1' : undefined } }
      : undefined,
  };
}

/** Google Calendar v3의 단일 일정 및 반복 원본에 접근하는 포트를 만든다. */
export function createGoogleCalendar(opts: GoogleCalendarOptions): CalendarPort {
  const root = 'https://www.googleapis.com/calendar/v3/calendars/' +
    encodeURIComponent(opts.calendarId ?? 'primary') + '/events';
  const send = opts.fetch ?? fetch;

  async function request(method: string, id?: string, body?: object, query?: URLSearchParams) {
    if (id === '' || id === '.' || id === '..') throw new ToolFailure('E_CALENDAR');
    const url = new URL(id === undefined ? root : root + '/' + encodeURIComponent(id));
    if (query) url.search = query.toString();
    if (method !== 'GET') url.searchParams.set('sendUpdates', 'none');
    for (let attempt = 0; ; attempt++) {
      const token = await opts.getAccessToken();
      const headers = new Headers({ Authorization: 'Bearer ' + token });
      if (body) headers.set('Content-Type', 'application/json');
      const response = await send(url.href, { method, headers, body: JSON.stringify(body) })
        .catch(() => { throw new ToolFailure('E_CALENDAR'); });
      if (response.ok) return response;
      if (response.status === 403) throw await forbidden(response);
      await response.body?.cancel();
      if (response.status === 401) throw new ToolFailure('E_AUTH');
      if (response.status === 410 || response.status === 404) return response;
      // 생성이 이미 반영된 뒤 5xx가 올 수 있어 POST는 자동으로 반복하지 않는다.
      const delay = method === 'POST' ? undefined : retryDelays[attempt];
      if (delay === undefined || (response.status !== 429 && response.status < 500)) {
        throw new ToolFailure('E_CALENDAR');
      }
      await new Promise(resolve => setTimeout(resolve, delay));
    }
  }

  async function json<T>(response: Response): Promise<T> {
    if (!response.ok) throw new ToolFailure('E_CALENDAR');
    try {
      return await response.json() as T;
    } catch {
      throw new ToolFailure('E_CALENDAR');
    }
  }

  async function get(id: string) {
    const response = await request('GET', id);
    if (!response.ok) return null;
    const event = await json<GoogleEvent>(response);
    // 취소된 회차에는 시작·종료 시각이 없을 수 있다.
    return event.status === 'cancelled' ? null : read(event);
  }

  async function required(id: string) {
    const event = await get(id);
    if (!event) throw new ToolFailure('E_CALENDAR');
    return event;
  }

  async function save(id: string | undefined, body: object) {
    const response = await request(id === undefined ? 'POST' : 'PATCH', id, body);
    return read(await json<GoogleEvent>(response));
  }

  const insert = (w: CalendarWrite) => save(undefined, fields(w, opts.evalMode));

  return {
    get, insert,
    async list(q) {
      const limit = Math.min(q.max ?? 250, 250);
      const params = new URLSearchParams({
        timeMin: q.from, timeMax: q.to, singleEvents: 'true',
        orderBy: 'startTime', timeZone: zone, maxResults: '250',
      });
      if (q.query) params.set('q', q.query);
      const events: CalEvent[] = [];
      const seen = new Set<string>();
      while (events.length < limit) {
        const page = await json<{ items?: GoogleEvent[]; nextPageToken?: string }>(
          await request('GET', undefined, undefined, params));
        for (const item of page.items ?? []) {
          if (item.status !== 'cancelled') events.push(read(item));
          if (events.length >= limit) break;
        }
        if (!page.nextPageToken) break;
        if (seen.has(page.nextPageToken)) throw new ToolFailure('E_CALENDAR');
        seen.add(page.nextPageToken);
        params.set('pageToken', page.nextPageToken);
      }
      return events.sort((a, b) => Number(b.all_day) - Number(a.all_day) || a.start.localeCompare(b.start));
    },
    async update(id, change) {
      const before = await required(id);
      const patch = { ...change, all_day: change.all_day ?? before.all_day };
      if (patch.all_day !== before.all_day) {
        patch.start ??= before.start;
        patch.end ??= before.end;
      }
      return { before, after: await save(id, fields(patch, opts.evalMode)) };
    },
    async remove(id) {
      const before = await required(id);
      const response = await request('DELETE', id);
      if (!response.ok && response.status !== 410) throw new ToolFailure('E_CALENDAR');
      return { before };
    },
    async restore(before, removeIds = []) {
      for (const id of removeIds) await request('DELETE', id);
      const restored_ids: string[] = [];
      for (const snapshot of before) {
        const current = await get(snapshot.id);
        if (!current && !snapshot.recurring_event_id) {
          restored_ids.push((await insert(snapshot)).id);
          continue;
        }
        const patch = fields(snapshot, opts.evalMode);
        const restored = await save(snapshot.id, {
          ...patch, location: snapshot.location ?? '',
          recurrence: snapshot.recurring_event_id ? undefined : snapshot.rrule ?? (current?.rrule ? [] : undefined),
          status: current ? undefined : 'confirmed',
        });
        restored_ids.push(restored.id);
      }
      return { restored_ids };
    },
  };
}
