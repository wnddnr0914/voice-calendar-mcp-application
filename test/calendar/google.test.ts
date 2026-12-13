import { describe, expect, it, vi } from 'vitest';
import { createGoogleCalendar } from '../../src/calendar';
import { timed, day, series, cancelled } from './fixtures/events.json';

const { recurrence, ...base } = series;
const instance = { ...base, id: 'd4', recurringEventId: series.id };
const from = '2026-12-13T00:00:00+09:00';
const to = '2026-12-16T00:00:00+09:00';
const draft = { title: '예시', start: from, end: to };

function mock(responses: unknown[], evalMode = false) {
  const calls: { method?: string; url: URL; body: Record<string, unknown> }[] = [];
  const api = createGoogleCalendar({
    getAccessToken: async () => 'test-token',
    calendarId: evalMode ? 'a/b@example.org' : undefined, evalMode,
    fetch: async (input, init) => {
      const url = new URL(String(input));
      expect(new Headers(init?.headers).get('Authorization')).toBe('Bearer test-token');
      if (init?.method !== 'GET') expect(url.searchParams.get('sendUpdates')).toBe('none');
      calls.push({ method: init?.method, url, body: JSON.parse(String(init?.body ?? '{}')) });
      const item = responses.shift();
      if (item === undefined) throw new Error('unexpected call');
      if (item instanceof Response) return item;
      if (item instanceof Error) throw item;
      return typeof item === 'number' ? new Response(null, { status: item }) : Response.json(item);
    },
  });
  return { api, calls };
}

describe('Google Calendar A1', () => {
  it('취소 제외, 페이지 이동, 개수 제한, 종일 우선 및 서울 시각 정렬', async () => {
    const { api, calls } = mock([
      { items: [cancelled, instance], nextPageToken: 'next+1' },
      { items: [day, timed, series], nextPageToken: 'unused' },
    ], true);
    const result = await api.list({ from, to, query: '회의 & 점심', max: 3 });
    expect(result.map(e => e.id)).toEqual(['b2', 'a1', 'd4']);
    expect(result[0]).toMatchObject({ title: '(제목 없음)', all_day: true, event_type: 'other',
      start: '2026-12-14T00:00:00+09:00', end: '2026-12-15T00:00:00+09:00' });
    expect(result[1]).toMatchObject({ start: '2026-12-13T01:00:00+09:00', end: '2026-12-13T02:00:00+09:00',
      group_id: 'g1', location: '회의실', untrusted: true, event_type: 'outOfOffice' });
    expect(result[2]).toMatchObject({ recurring_event_id: 'c3', event_type: 'default' });
    expect(calls).toHaveLength(2);
    expect(calls[0]!.url.pathname).toBe('/calendar/v3/calendars/a%2Fb%40example.org/events');
    expect(Object.fromEntries(calls[0]!.url.searchParams)).toEqual({
      timeMin: from, timeMax: to, singleEvents: 'true', orderBy: 'startTime',
      timeZone: 'Asia/Seoul', maxResults: '250', q: '회의 & 점심',
    });
    expect(calls[1]!.url.searchParams.get('pageToken')).toBe('next+1');
  });

  it('원본 반복 규칙과 없는 일정', async () => {
    const { api, calls } = mock([series, 404, 410]);
    expect((await api.get('c3'))?.rrule).toEqual(recurrence);
    expect(calls[0]!.url.href).toBe('https://www.googleapis.com/calendar/v3/calendars/primary/events/c3');
    expect(await api.get('a')).toBeNull();
    expect(await api.get('b')).toBeNull();
  });

  it('종일 반복 및 평가 태그, 일반 시각 등록', async () => {
    const { api, calls } = mock([day, timed], true);
    await api.insert({ ...draft, all_day: true, rrule: recurrence, group_id: 'g' });
    expect(calls[0]!.method).toBe('POST');
    expect(calls[0]!.body).toEqual({ summary: '예시', start: { date: '2026-12-13' },
      end: { date: '2026-12-16' }, recurrence, extendedProperties: { private: { vc_eval: '1', vc_group: 'g' } } });
    await api.insert(draft);
    expect(calls[1]!.body.start).toEqual({ dateTime: from, timeZone: 'Asia/Seoul' });
  });

  it('부분 수정은 기존 종일 유형을 유지하며 변경 전후를 반환한다', async () => {
    const { api, calls } = mock([day, { ...day, summary: '수정' }]);
    const change = await api.update('b2', { title: '수정', start: from, rrule: [] });
    expect(change.before.title).toBe('(제목 없음)');
    expect(change.after.title).toBe('수정');
    expect(calls[1]!.body).toEqual({ summary: '수정', start: { date: '2026-12-13' }, recurrence: [] });
  });

  it.each([204, 410])('삭제 %i 처리', async status => {
    const { api, calls } = mock([timed, status]);
    expect((await api.remove('a1')).before.id).toBe('a1');
    expect(calls.map(c => c.method)).toEqual(['GET', 'DELETE']);
  });

  it('삭제 정리 후 원본 덮어쓰기, 취소 회차 복구, 일반 일정 재생성', async () => {
    const snapshots = await mock([{ items: [series, instance, timed] }]).api.list({ from, to });
    const { api, calls } = mock([404, 410, series, series, cancelled, instance, 404, { ...timed, id: 'new' }]);
    const result = await api.restore(['c3', 'd4', 'a1'].map(id => snapshots.find(s => s.id === id)!), ['x','y']);
    expect(result.restored_ids).toEqual(['c3', 'd4', 'new']);
    expect(calls.map(c => c.method)).toEqual(['DELETE','DELETE','GET','PATCH','GET','PATCH','GET','POST']);
    expect(calls[3]!.body).toMatchObject({ recurrence, location: '' });
    expect(calls[5]!.body.status).toBe('confirmed');
    expect(calls[5]!.body).not.toHaveProperty('recurrence');
    expect(calls[7]!.body).not.toHaveProperty('id');
  });

  it.each([
    ['ACCESS_TOKEN_SCOPE_INSUFFICIENT', 'calendar_scope'],
    ['insufficientPermissions', 'calendar_scope'],
    ['SERVICE_DISABLED', 'api_disabled'],
    ['accessNotConfigured', 'api_disabled'],
    ['rateLimitExceeded', 'quota'],
    ['userRateLimitExceeded', 'quota'],
    ['forbiddenForNonOrganizer', undefined],
    ['forbidden', undefined],
  ])('403 %s는 원문 없이 분류하고 POST를 반복하지 않는다', async (reason, expected) => {
    const group = reason.includes('_') ? 'details' : 'errors';
    const response = Response.json({ error: { [group]: [{reason}], message: 'private input' } }, {status:403});
    const {api,calls} = mock([response]);
    const failure = await api.insert(draft).catch(e => e);
    expect(failure.code).toBe('E_CALENDAR');
    expect(failure.reason).toBe(expected);
    expect(failure.message).toBe('E_CALENDAR');
    expect(calls).toHaveLength(1);
  });

  it('403 본문 없이 Bearer insufficient_scope를 반환하는 경우', async () => {
    const {api} = mock([new Response(null, {status:403, headers:{'WWW-Authenticate':'Bearer error="insufficient_scope"'}})]);
    await expect(api.get('id')).rejects.toMatchObject({code:'E_CALENDAR', reason:'calendar_scope'});
  });

  it.each([401, 403, 400])('오류 %i는 즉시 반환', async status => {
    const { api, calls } = mock([status]);
    await expect(api.get('id')).rejects.toMatchObject({ code: status === 401 ? 'E_AUTH' : 'E_CALENDAR' });
    expect(calls).toHaveLength(1);
  });

  it('생성 응답이 503이면 같은 POST를 재전송하지 않는다', async () => {
    const { api, calls } = mock([503, timed]);
    await expect(api.insert(draft)).rejects.toMatchObject({ code: 'E_CALENDAR' });
    expect(calls.map((call) => call.method)).toEqual(['POST']);
  });

  it('네트워크 오류 메시지에 원문을 노출하지 않는다', async () => {
    await expect(mock([new Error('회의실')]).api.get('x')).rejects.toMatchObject({ message: 'E_CALENDAR' });
  });

  it.each([429, 503])('오류 %i는 300ms, 900ms 뒤에만 재시도', async status => {
    vi.useFakeTimers();
    try {
      const { api, calls } = mock([status, status, status === 429 ? timed : status]);
      const pending = api.get('a1').catch((error: Error) => error.message);
      await vi.advanceTimersByTimeAsync(299);
      expect(calls).toHaveLength(1);
      await vi.advanceTimersByTimeAsync(900);
      expect(calls).toHaveLength(2);
      await vi.advanceTimersByTimeAsync(1);
      expect(await pending).toEqual(status === 429 ? expect.objectContaining({ id: 'a1' }) : 'E_CALENDAR');
      expect(calls).toHaveLength(3);
    } finally {
      vi.useRealTimers();
    }
  });
});
