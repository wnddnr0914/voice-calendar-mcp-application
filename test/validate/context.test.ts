// V3 일정 맥락·이동 규칙 테스트 (D-22~D-27). 기준 날짜 2026-12-15(화), 기본 규칙
import { describe, expect, it } from 'vitest';
import { DEFAULT_RULES, type CalEvent, type Issue, type TravelGap, type ValidationContext } from '../../src/contracts';
import { runRules } from '../../src/validate';
import { contextRules } from '../../src/validate/rules/context';

const at = (time: string, date = '2026-12-15') => `${date}T${time}:00+09:00`;
const occ = (start: string, end: string, date = '2026-12-15') => [{ start: at(start, date), end: at(end, date) }];

/** 기본: 12-15(화) 15:00~16:00 생성, 그날 다른 일정 없음 */
function ctx(overrides: Partial<ValidationContext> = {}): ValidationContext {
  return {
    action: 'create',
    now: at('09:00', '2026-12-12'),
    rules: { ...DEFAULT_RULES },
    explicit: [],
    proposed: { title: '회의', start: at('15:00'), end: at('16:00') },
    occurrences: occ('15:00', '16:00'),
    occurrences_truncated: false,
    utterance: '화요일 세 시',
    parsed: [],
    day_events: [],
    holidays: [],
    holidays_failed: false,
    travel: {},
    ...overrides,
  };
}

let seq = 0;
const ev = (start: string, end: string, extra: Partial<CalEvent> = {}): CalEvent => ({
  id: `e${++seq}`,
  title: '기존 일정',
  start,
  end,
  all_day: false,
  event_type: 'default',
  untrusted: true,
  ...extra,
});
const allDayEv = (title: string, date = '2026-12-15', next = '2026-12-16') =>
  ev(at('00:00', date), at('00:00', next), { title, all_day: true });

const run = (c: ValidationContext): Issue[] => runRules(contextRules, c).issues;
const codes = (c: ValidationContext) => run(c).map((i) => i.code);
const issue = (c: ValidationContext, code: string) => run(c).find((i) => i.code === code);

const travel = (t: Partial<TravelGap> & ({ ok: true; minutes: number } | { ok: false; reason: 'no_place' | 'api_error' | 'disabled' | 'same_place' })): TravelGap =>
  ({ gap_min: 0, neighbor_id: 'n', ...(t.ok ? { mode: 'car', from_name: 'A', to_name: 'B' } : {}), ...t }) as TravelGap;

describe('공통', () => {
  it('규칙 8개', () => expect(contextRules).toHaveLength(8));
  it('기본 사례는 이슈 없음', () => expect(codes(ctx())).toEqual([]));
  it('delete면 아무것도 없음', () => expect(codes(ctx({ action: 'delete', holidays_failed: true }))).toEqual([]));
  it('occurrences가 비면 아무것도 없음', () => expect(codes(ctx({ occurrences: [], holidays_failed: true }))).toEqual([]));
});

describe('HOLIDAY', () => {
  const xmas = [{ date: '2026-12-25', name: '기독탄신일', substitute: false }];
  it('holidays [12-25 기독탄신일], 새 12-25 → HOLIDAY', () => {
    expect(issue(ctx({ holidays: xmas, occurrences: occ('15:00', '16:00', '2026-12-25') }), 'HOLIDAY')?.data).toEqual({
      name: '기독탄신일',
      date: '2026-12-25',
    });
  });
  it('holidays_failed, holidays [] → HOLIDAY {failed:true}', () => {
    expect(issue(ctx({ holidays_failed: true }), 'HOLIDAY')?.data).toEqual({ failed: true });
  });
  it('종일 새 일정이 공휴일이면 HOLIDAY', () => {
    const c = ctx({
      proposed: { title: '휴식', start: at('00:00', '2026-12-25'), end: at('00:00', '2026-12-26'), all_day: true },
      occurrences: [{ start: at('00:00', '2026-12-25'), end: at('00:00', '2026-12-26') }],
      holidays: xmas,
    });
    expect(codes(c)).toEqual(['HOLIDAY']);
  });
  it('미발생: 종일 새 일정이 공휴일 아님, 반복 일정(RECURRENCE_HOLIDAY 몫)', () => {
    const c = ctx({
      proposed: { title: '휴식', start: at('00:00'), end: at('00:00', '2026-12-16'), all_day: true },
      occurrences: [{ start: at('00:00'), end: at('00:00', '2026-12-16') }],
      holidays: xmas,
      day_events: [ev(at('10:00'), at('11:00'))],
    });
    expect(codes(c)).toEqual([]);
    const r = ctx({
      proposed: { title: 'x', start: at('15:00', '2026-12-25'), end: at('16:00', '2026-12-25'), recurrence: { freq: 'daily', count: 2 } },
      occurrences: occ('15:00', '16:00', '2026-12-25'),
      holidays: xmas,
    });
    expect(codes(r)).not.toContain('HOLIDAY');
  });
});

describe('VACATION / CONFLICT', () => {
  it("기존 종일 '연차' → VACATION, CONFLICT 없음", () => {
    const c = ctx({ day_events: [allDayEv('연차')] });
    expect(codes(c)).toEqual(['VACATION']);
    expect(issue(c, 'VACATION')?.data).toEqual({ title: '연차', date: '2026-12-15', count: 1 });
  });
  it('기존 outOfOffice 13:00~18:00 → VACATION', () => {
    const c = ctx({ day_events: [ev(at('13:00'), at('18:00'), { title: '외근', event_type: 'outOfOffice' })] });
    expect(codes(c)).toEqual(['VACATION']);
  });
  it('미발생: 휴가가 다른 시간, 키워드 없음', () => {
    expect(codes(ctx({ day_events: [ev(at('09:00'), at('11:00'), { title: '오전 반차' })] }))).toEqual([]);
    expect(codes(ctx({ day_events: [allDayEv('생일')] }))).toEqual([]);
  });
  it("새 15:00~16:00, 기존 15:30~16:30 '디자인 리뷰' → CONFLICT", () => {
    const c = ctx({ day_events: [ev(at('15:30'), at('16:30'), { title: '디자인 리뷰' })] });
    expect(issue(c, 'CONFLICT')?.data).toEqual({ title: '디자인 리뷰', start: at('15:30'), end: at('16:30'), count: 1 });
  });
  it('반복은 회차마다 보고 겹친 회차 수를 센다', () => {
    const c = ctx({
      occurrences: [...occ('15:00', '16:00'), ...occ('15:00', '16:00', '2026-12-22'), ...occ('15:00', '16:00', '2026-12-29')],
      day_events: [ev(at('15:30', '2026-12-22'), at('16:30', '2026-12-22')), ev(at('14:00', '2026-12-29'), at('15:30', '2026-12-29'))],
    });
    expect(issue(c, 'CONFLICT')?.data).toMatchObject({ start: at('15:30', '2026-12-22'), count: 2 });
  });
  it('새 15:00~16:00, 기존 16:00~17:00 → CONFLICT 없음, NO_BUFFER(after, 0)', () => {
    const c = ctx({ day_events: [ev(at('16:00'), at('17:00'))] });
    expect(codes(c)).toEqual(['NO_BUFFER']);
    expect(issue(c, 'NO_BUFFER')?.data).toEqual({ side: 'after', gap_min: 0 });
  });
});

describe('OUTSIDE_RULES', () => {
  it("새 12:30~13:30 → ['lunch']", () => {
    expect(issue(ctx({ occurrences: occ('12:30', '13:30') }), 'OUTSIDE_RULES')?.data).toEqual({ kinds: ['lunch'] });
  });
  it("새 19:00~20:00 화요일 → ['work_hours']", () => {
    expect(issue(ctx({ occurrences: occ('19:00', '20:00') }), 'OUTSIDE_RULES')?.data).toEqual({ kinds: ['work_hours'] });
  });
  it('집중 시간과 겹침', () => {
    const rules = { ...DEFAULT_RULES, focus_blocks: [{ weekday: 'TU' as const, start: '14:00', end: '16:00' }] };
    expect(issue(ctx({ rules }), 'OUTSIDE_RULES')?.data).toEqual({ kinds: ['focus'] });
  });
  it('미발생: 새 19:00~20:00 토요일, 근무 시간 안', () => {
    expect(codes(ctx({ occurrences: occ('19:00', '20:00', '2026-12-19') }))).toEqual([]);
    expect(codes(ctx())).toEqual([]);
  });
});

describe('TOO_MANY_MEETINGS', () => {
  const meetings = (n: number) => Array.from({ length: n }, (_, i) => ev(at(`0${i}:00`), at(`0${i}:30`)));
  it('그날 default 회의 5개 + 종일 1개 → count 5', () => {
    expect(issue(ctx({ day_events: [...meetings(5), allDayEv('워크숍')] }), 'TOO_MANY_MEETINGS')?.data).toEqual({
      count: 5,
      date: '2026-12-15',
    });
  });
  it('미발생: default 회의 4개, outOfOffice는 세지 않음', () => {
    expect(codes(ctx({ day_events: meetings(4) }))).not.toContain('TOO_MANY_MEETINGS');
    const ooo = ev(at('08:00'), at('08:30'), { event_type: 'outOfOffice', title: '외근' });
    expect(codes(ctx({ day_events: [...meetings(4), ooo] }))).not.toContain('TOO_MANY_MEETINGS');
  });
});

describe('NO_BUFFER / TRAVEL_*', () => {
  it('앞 일정과 간격 5분 → NO_BUFFER before', () => {
    expect(issue(ctx({ day_events: [ev(at('14:00'), at('14:55'))] }), 'NO_BUFFER')?.data).toEqual({ side: 'before', gap_min: 5 });
  });
  it('미발생: 간격 10분 이상, 종일 이웃', () => {
    expect(codes(ctx({ day_events: [ev(at('14:00'), at('14:50')), ev(at('16:10'), at('17:00'))] }))).toEqual([]);
    expect(codes(ctx({ day_events: [allDayEv('생일')] }))).toEqual([]);
  });
  it('travel.before {ok, 40분, gap 0} → TRAVEL_TIGHT before, NO_BUFFER 없음', () => {
    const c = ctx({ day_events: [ev(at('14:00'), at('15:00'))], travel: { before: travel({ ok: true, minutes: 40, gap_min: 0 }) } });
    expect(codes(c)).toEqual(['TRAVEL_TIGHT']);
    expect(issue(c, 'TRAVEL_TIGHT')?.data).toEqual({ side: 'before', minutes: 40, gap_min: 0, mode: 'car', from_name: 'A', to_name: 'B' });
  });
  it('TRAVEL_TIGHT가 앞쪽이면 뒤쪽 NO_BUFFER는 그대로', () => {
    const c = ctx({
      day_events: [ev(at('14:00'), at('15:00')), ev(at('16:05'), at('17:00'))],
      travel: { before: travel({ ok: true, minutes: 40, gap_min: 0 }) },
    });
    expect(codes(c)).toEqual(['NO_BUFFER', 'TRAVEL_TIGHT']);
    expect(issue(c, 'NO_BUFFER')?.data).toEqual({ side: 'after', gap_min: 5 });
  });
  it('미발생: 이동 시간이 간격 이하', () => {
    expect(codes(ctx({ travel: { after: travel({ ok: true, minutes: 20, gap_min: 30 }) } }))).toEqual([]);
  });
  it('travel.after {ok:false, no_place} → TRAVEL_UNKNOWN', () => {
    const c = ctx({ travel: { after: travel({ ok: false, reason: 'no_place' }) } });
    expect(run(c)).toEqual([expect.objectContaining({ code: 'TRAVEL_UNKNOWN', severity: 'info', data: { reason: 'no_place' } })]);
  });
  it('미발생: disabled, same_place', () => {
    expect(codes(ctx({ travel: { before: travel({ ok: false, reason: 'disabled' }), after: travel({ ok: false, reason: 'same_place' }) } }))).toEqual([]);
  });
});
