import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { exchange } from '../../src/auth/google';
import { createGoogleCalendar } from '../../src/calendar';
import type { CalEvent, Deps, Recurrence, ToolName, ToolResult } from '../../src/contracts';
import { createFixtureHolidays } from '../../src/kr/holidays';
import { createLunar } from '../../src/kr/lunar';
import { recur } from '../../src/recur';
import { createHistoryStore, createRulesStore, createTokenStore } from '../../src/store';
import { TOOLS } from '../../src/tools';
import { createFixtureTravel, createKakaoTravel } from '../../src/travel';
import { describeCalendarContract, FixedClock, MemoryKv } from '../fakes';

const clientId = process.env.GOOGLE_CLIENT_ID?.trim();
const clientSecret = process.env.GOOGLE_CLIENT_SECRET?.trim();
const refreshToken = process.env.GOOGLE_EVAL_REFRESH_TOKEN?.trim();
const calendarId = process.env.EVAL_CALENDAR_ID?.trim();
const kakaoKey = process.env.KAKAO_REST_API_KEY?.trim();
const configured = Boolean(clientId && clientSecret && refreshToken && calendarId);
const safeCalendar = /^[^\s@/]+@group\.calendar\.google\.com$/.test(calendarId ?? '');
const tokenEnv = { GOOGLE_CLIENT_ID: clientId, GOOGLE_CLIENT_SECRET: clientSecret } as Env;
const marker = 'VCI2' + crypto.randomUUID().replaceAll('-', '').slice(0, 10);

let token: { value: string; expiresAt: number } | undefined;

async function getAccessToken(): Promise<string> {
  if (!configured || !safeCalendar || !refreshToken) throw new Error('전용 Google 테스트 캘린더 설정이 필요합니다.');
  if (token && token.expiresAt > Date.now() + 60_000) return token.value;
  try {
    const result = await exchange(tokenEnv, { grant_type: 'refresh_token', refresh_token: refreshToken });
    token = { value: result.access_token, expiresAt: Date.now() + result.expires_in * 1000 };
    return token.value;
  } catch {
    throw new Error('Google 테스트 계정 인증 실패');
  }
}

const boundedFetch: typeof fetch = (input, init) =>
  fetch(input, { ...init, signal: AbortSignal.timeout(15_000) });
const calendar = createGoogleCalendar({ calendarId, getAccessToken, evalMode: true, fetch: boundedFetch });

interface TaggedPage {
  items?: Array<{ id: string; extendedProperties?: { private?: { vc_eval?: string } } }>;
  nextPageToken?: string;
}

async function clearTaggedEvents(): Promise<void> {
  const token = await getAccessToken();
  const headers = { Authorization: 'Bearer ' + token };
  const root = 'https://www.googleapis.com/calendar/v3/calendars/' + encodeURIComponent(calendarId!) + '/events';
  const listUrl = new URL(root);
  listUrl.search = new URLSearchParams({
    privateExtendedProperty: 'vc_eval=1', singleEvents: 'false', maxResults: '2500',
    fields: 'nextPageToken,items(id,extendedProperties)',
  }).toString();
  const ids = new Set<string>();
  const seen = new Set<string>();
  for (;;) {
    const response = await boundedFetch(listUrl.href, { headers });
    if (!response.ok) throw new Error('평가 일정 조회 실패 (HTTP ' + response.status + ')');
    const page = await response.json<TaggedPage>();
    for (const event of page.items ?? []) {
      if (event.extendedProperties?.private?.vc_eval === '1' && event.id && !['.', '..'].includes(event.id)) {
        ids.add(event.id);
      }
    }
    if (!page.nextPageToken) break;
    if (seen.has(page.nextPageToken)) throw new Error('Google Calendar 페이지 토큰이 반복되었습니다.');
    seen.add(page.nextPageToken);
    listUrl.searchParams.set('pageToken', page.nextPageToken);
  }
  const failures: number[] = [];
  for (const id of ids) {
    const response = await boundedFetch(root + '/' + encodeURIComponent(id) + '?sendUpdates=none', {
      method: 'DELETE', headers,
    });
    if (!response.ok && response.status !== 404 && response.status !== 410) failures.push(response.status);
  }
  if (failures.length) throw new Error('평가 일정 정리 실패 (HTTP ' + [...new Set(failures)].join(', ') + ')');
}

function time(date: string, hour = '00:00') {
  return date + 'T' + hour + ':00+09:00';
}

function toolClient() {
  const clock = new FixedClock(time('2026-12-13', '09:00'));
  const kv = new MemoryKv(clock);
  const uid = 'u_integration';
  const deps: Deps = {
    calendar, clock, lunar: createLunar(), holidays: createFixtureHolidays([]),
    travel: kakaoKey ? createKakaoTravel({ apiKey: kakaoKey, enabled: true, places: {} }) : createFixtureTravel([
      { from: '서울역', to: '시청역', mode: 'car', minutes: 10 },
    ]),
    rules: createRulesStore(kv, uid), tokens: createTokenStore(kv, clock, uid), history: createHistoryStore(kv, uid, clock),
    eval_mode: true, log() {},
  };
  async function run(name: ToolName, input: unknown = {}): Promise<ToolResult> {
    const tool = TOOLS.find((entry) => entry.name === name)!;
    return tool.handler(tool.schema.parse(input), deps);
  }
  async function confirm(prepared: ToolResult) {
    expect(prepared.status).toBe('needs_confirmation');
    expect(prepared.confirm_token).toBeDefined();
    const result = await run('confirm', { confirm_token: prepared.confirm_token });
    expect(result.status).toBe('ok');
    return result;
  }
  return { run, confirm };
}

function snapshot(events: CalEvent[]) {
  return events.map(({ title, start, end, all_day }) => ({ title, start, end, all_day }));
}

describe.skipIf(!configured)('Google Calendar 전용 캘린더', () => {
  beforeAll(async () => {
    if (!safeCalendar) throw new Error('EVAL_CALENDAR_ID에는 별도로 만든 테스트 캘린더의 ID가 필요합니다.');
    await clearTaggedEvents();
  });

  afterAll(async () => {
    if (safeCalendar) await clearTaggedEvents();
  });

  describeCalendarContract('F1 CalendarPort 공통 계약', () => calendar);

  it('등록 → 조회 → 변경 → 삭제 → 복구를 실제 캘린더에서 확인한다', async () => {
    const { run, confirm } = toolClient();
    const day = '2026-12-15';
    const title = marker + ' 치과';
    const query = { from: time(day), to: time('2026-12-16'), query: marker };
    const read = () => calendar.list(query);
    const start = time(day, '15:00');
    const prepare = await run('prepare_event', { title, start, utterance: '12월 15일 화요일 오후 3시' });
    expect(await read()).toEqual([]);
    await confirm(prepare);
    expect((await run('confirm', { confirm_token: prepare.confirm_token })).data?.error_code).toBe('E_TOKEN_NOT_FOUND');

    const listed = await run('list_events', query);
    expect(listed.status).toBe('ok');
    expect(listed.candidates).toHaveLength(1);
    const original = listed.candidates![0]!;
    expect(original).toMatchObject({ title, start, end: time(day, '16:00'), untrusted: true });
    const target = { event_id: original.id };

    const update = await run('prepare_update', { target, changes: { shift_min: 60 }, utterance: '' });
    expect((await calendar.get(original.id))?.start).toBe(start);
    await confirm(update);
    const shifted = time(day, '16:00');
    expect(await calendar.get(original.id)).toMatchObject({ title, start: shifted, end: time(day, '17:00') });

    const remove = await run('prepare_delete', { target });
    expect(await read()).toHaveLength(1);
    await confirm(remove);
    expect(await read()).toEqual([]);

    expect((await run('undo_last')).status).toBe('ok');
    const restored = await read();
    expect(restored).toHaveLength(1);
    expect(restored[0]).toMatchObject({ title, start: shifted, end: time(day, '17:00') });
  });

  const recurrenceCases: Array<{
    label: string; start: string; end: string; recurrence: Recurrence; allDay?: boolean;
  }> = [
    { label: '2주마다 목요일 3월까지', start: time('2026-12-17', '09:00'), end: time('2026-12-17', '10:00'),
      recurrence: { freq: 'weekly', interval: 2, by_weekday: ['TH'], until: '2027-03-31' } },
    { label: '매월 마지막 금요일', start: time('2026-12-25', '11:00'), end: time('2026-12-25', '12:00'),
      recurrence: { freq: 'monthly', by_weekday: ['FR'], by_set_pos: -1, count: 5 } },
    { label: '매월 31일', start: time('2026-12-31', '13:00'), end: time('2026-12-31', '14:00'),
      recurrence: { freq: 'monthly', by_month_day: 31, count: 6 } },
    { label: '매년 종일', start: time('2026-12-24'), end: time('2026-12-25'),
      recurrence: { freq: 'yearly', count: 3 }, allDay: true },
  ];

  it.each(recurrenceCases)('Google 회차와 R1 결과가 일치한다 ($label)', async ({ label, start, end, recurrence, allDay }) => {
    const { run, confirm } = toolClient();
    const title = marker + ' ' + label;
    const { data } = await confirm(await run('prepare_event', { title, start, end, recurrence, all_day: allDay, utterance: '' }));
    const ids = data?.event_ids as string[];
    expect(ids).toHaveLength(1);
    const [masterId] = ids;
    expect((await calendar.get(masterId!))?.rrule).toBeDefined();

    const expected = recur.expand(recurrence, start, { limit: 100 });
    expect(expected.length).toBeGreaterThan(1);
    const actual = (await calendar.list({ from: start, to: time('2029-01-01'), query: marker }))
      .filter((event) => event.recurring_event_id === masterId);
    expect(actual.map((event) => event.start)).toEqual(expected);
    expect(actual.every((event) => event.all_day === Boolean(allDay))).toBe(true);
  });

  it.each(['this', 'all', 'following'] as const)('반복 범위 %s의 변경·삭제 및 되돌리기', async (scope) => {
    const { run, confirm } = toolClient();
    const title = marker + ' 범위 ' + scope;
    const revised = title + ' 변경';
    const first = time('2027-01-07', '12:00');
    await confirm(await run('prepare_event', {
      title, start: first, duration_min: 30, utterance: '', recurrence: { freq: 'weekly', count: 4 },
    }));
    const list = async () => (await calendar.list({ from: first, to: time('2027-02-10'), query: marker }))
      .filter((event) => event.title === title || event.title === revised);
    const original = await list();
    expect(original).toHaveLength(4);
    const originalValues = snapshot(original);
    const selected = (i: number) => scope === 'all' || (scope === 'following' ? i >= 1 : i === 1);
    const second = () => list().then((events) => events[1]!);

    await confirm(await run('prepare_update', {
      target: { event_id: original[1]!.id }, changes: { title: revised }, scope, utterance: '',
    }));
    expect(snapshot(await list())).toEqual(originalValues.map((event, i) => ({
      ...event, title: selected(i) ? revised : event.title,
    })));
    expect((await run('undo_last')).status).toBe('ok');
    expect(snapshot(await list())).toEqual(originalValues);

    await confirm(await run('prepare_delete', { target: { event_id: (await second()).id }, scope }));
    expect(snapshot(await list())).toEqual(originalValues.filter((_event, i) => !selected(i)));
    expect((await run('undo_last')).status).toBe('ok');
    expect(snapshot(await list())).toEqual(originalValues);
  });

  it('prepare_event 20회에서 p95를 측정한다', async () => {
    const { run } = toolClient();
    const day = '2026-12-21';
    await calendar.insert({
      title: marker + ' 이동 기준', location: '서울역', start: time(day, '14:00'), end: time(day, '14:30'),
    });
    const times: number[] = [];
    for (let i = 0; i < 20; i++) {
      const start = performance.now();
      const result = await run('prepare_event', {
        title: marker + ' 성능 측정', start: time(day, '15:00'), utterance: '12월 21일 월요일 오후 3시',
        ...(i % 2 === 0 ? { location: '시청역' } : {}),
      });
      times.push(performance.now() - start);
      expect(result.status).toBe('needs_confirmation');
    }

    const p95 = times.sort((a, b) => a - b)[Math.ceil(times.length * 0.95) - 1]!;
    console.info(`prepare_event p95 ${p95.toFixed(1)}ms (20회, 장소 포함 10회, ${kakaoKey ? '카카오 API' : '이동 시간 고정값'})`);
    expect(p95).toBeLessThanOrEqual(1500);
  });
});