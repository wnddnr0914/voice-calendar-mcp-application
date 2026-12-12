// V2 대상·반복·음력 규칙 테스트 (D-10~D-14, D-34)
import { describe, expect, it } from 'vitest';
import { DEFAULT_RULES, type CalEvent, type Issue, type ValidationContext } from '../../src/contracts';
import { runRules } from '../../src/validate';
import { targetRules } from '../../src/validate/rules/target';

const at = (date: string, time = '15:00') => `${date}T${time}:00+09:00`;

function ctx(overrides: Partial<ValidationContext> = {}): ValidationContext {
  return {
    action: 'create',
    now: at('2026-12-12', '09:00'),
    rules: { ...DEFAULT_RULES },
    explicit: [],
    proposed: { title: '회의', start: at('2026-12-15'), end: at('2026-12-15', '16:00') },
    occurrences: [{ start: at('2026-12-15'), end: at('2026-12-15', '16:00') }],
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

const ev = (id: string, start: string, extra: Partial<CalEvent> = {}): CalEvent => ({
  id,
  title: `일정 ${id}`,
  start,
  end: start,
  all_day: false,
  event_type: 'default',
  untrusted: true,
  ...extra,
});

const run = (c: ValidationContext): Issue[] => runRules(targetRules, c).issues;
const codes = (c: ValidationContext) => run(c).map((i) => i.code);
const issue = (c: ValidationContext, code: string) => run(c).find((i) => i.code === code);
const anchor = { query: '발표', offset: '-P14D', keep_time: true };

describe('공통', () => {
  it('규칙 8개', () => expect(targetRules).toHaveLength(8));
  it('기본 create는 이슈 없음', () => expect(codes(ctx())).toEqual([]));
});

describe('ANCHOR_*', () => {
  it('anchor 있고 matches 0 → ANCHOR_NOT_FOUND', () => {
    expect(issue(ctx({ anchor, anchor_matches: [] }), 'ANCHOR_NOT_FOUND')?.data).toEqual({ query: '발표' });
    expect(codes(ctx({ anchor }))).toEqual(['ANCHOR_NOT_FOUND']);
  });
  it('matches 2개 이상 → ANCHOR_AMBIGUOUS, 앞 3개만 data에', () => {
    const matches = ['a', 'b', 'c', 'd'].map((id, i) => ev(id, at(`2026-12-${20 + i}`)));
    const i = issue(ctx({ anchor, anchor_matches: matches }), 'ANCHOR_AMBIGUOUS');
    expect(i?.candidates).toEqual(['a', 'b', 'c', 'd']);
    const data = i?.data as { query: string; matches: unknown[] };
    expect(data.query).toBe('발표');
    expect(data.matches).toHaveLength(3);
    expect(data.matches[0]).toEqual({ id: 'a', title: '일정 a', start: at('2026-12-20') });
  });
  it('미발생: anchor 있음 matches 1개, anchor 없음', () => {
    expect(codes(ctx({ anchor, anchor_matches: [ev('a', at('2026-12-20'))] }))).toEqual([]);
    expect(codes(ctx({ anchor_matches: [] }))).toEqual([]);
  });
});

describe('TARGET_* / RECURRENCE_SCOPE', () => {
  const edit = (overrides: Partial<ValidationContext>) =>
    ctx({ action: 'update', target_query: { query: '회의', date: '2026-12-15' }, ...overrides });
  it('update, target_matches 0 → TARGET_NOT_FOUND', () => {
    expect(issue(edit({ target_matches: [] }), 'TARGET_NOT_FOUND')?.data).toEqual({ query: '회의', date: '2026-12-15' });
  });
  it('delete, target_matches 0 → TARGET_NOT_FOUND', () => {
    expect(codes(edit({ action: 'delete', target_matches: [] }))).toEqual(['TARGET_NOT_FOUND']);
  });
  it('update, target_matches 2개 → AMBIGUOUS_TARGET, 시작 순 candidates 2개', () => {
    const i = issue(edit({ target_matches: [ev('b', at('2026-12-15', '16:00')), ev('a', at('2026-12-15', '10:00'))] }), 'AMBIGUOUS_TARGET');
    expect(i?.candidates).toEqual(['a', 'b']);
    expect(i?.data).toMatchObject({ query: '회의', date: '2026-12-15' });
  });
  it('update, 대상 1개(반복 회차), scope 없음 → RECURRENCE_SCOPE', () => {
    expect(codes(edit({ target_matches: [ev('a_1', at('2026-12-15'), { recurring_event_id: 'a' })] }))).toEqual(['RECURRENCE_SCOPE']);
  });
  it("같은 경우 scope 'this' → 없음", () => {
    expect(codes(edit({ target_matches: [ev('a_1', at('2026-12-15'), { recurring_event_id: 'a' })], scope: 'this' }))).toEqual([]);
  });
  it('미발생: 대상 1개(반복 아님), create인데 target_matches 0', () => {
    expect(codes(edit({ target_matches: [ev('a', at('2026-12-15'))] }))).toEqual([]);
    expect(codes(ctx({ target_matches: [] }))).toEqual([]);
    expect(codes(ctx({ target_matches: [ev('a', at('2026-12-15')), ev('b', at('2026-12-15'))] }))).toEqual([]);
  });
});

describe('RECURRENCE_HOLIDAY / RECURRENCE_NO_END', () => {
  // 격주 목요일 12-17 ~ 03-25 (8회)
  const occurrences = Array.from({ length: 8 }, (_, i) => {
    const d = new Date(Date.UTC(2026, 11, 17) + i * 14 * 86_400_000).toISOString().slice(0, 10);
    return { start: at(d, '09:00'), end: at(d, '10:00') };
  });
  const proposed = {
    title: '스탠드업',
    start: at('2026-12-17', '09:00'),
    end: at('2026-12-17', '10:00'),
    recurrence: { freq: 'weekly' as const, interval: 2, by_weekday: ['TH' as const], until: '2027-03-31' },
  };
  const holidays = [
    { date: '2026-12-25', name: '기독탄신일', substitute: false },
    { date: '2026-12-31', name: '임시공휴일', substitute: false },
  ];
  it("격주 목요일, holidays [12-25(금), 12-31(목)] → dates ['2026-12-31']", () => {
    expect(issue(ctx({ proposed, occurrences, holidays }), 'RECURRENCE_HOLIDAY')?.data).toEqual({
      dates: ['2026-12-31'],
      names: ['임시공휴일'],
    });
  });
  it('여러 날짜는 날짜 순으로 전부', () => {
    const more = [...holidays, { date: '2027-03-25', name: '가짜', substitute: false }, { date: '2027-01-28', name: '가짜2', substitute: false }];
    expect(issue(ctx({ proposed, occurrences, holidays: more }), 'RECURRENCE_HOLIDAY')?.data).toMatchObject({
      dates: ['2026-12-31', '2027-01-28', '2027-03-25'],
    });
  });
  it('미발생: 반복 아님, 1년 넘은 회차, delete', () => {
    expect(codes(ctx({ occurrences, holidays }))).toEqual([]);
    const far = [{ start: at('2028-01-06', '09:00'), end: at('2028-01-06', '10:00') }];
    expect(codes(ctx({ proposed, occurrences: far, holidays: [{ date: '2028-01-06', name: 'x', substitute: false }] }))).toEqual([]);
    expect(codes(ctx({ action: 'delete', proposed, occurrences, holidays, target_matches: [ev('a', at('2026-12-17'))] }))).toEqual([]);
  });
  it('매주 월요일, 끝 없음 → RECURRENCE_NO_END', () => {
    const p = { ...proposed, recurrence: { freq: 'weekly' as const, by_weekday: ['MO' as const] } };
    expect(codes(ctx({ proposed: p }))).toEqual(['RECURRENCE_NO_END']);
  });
  it('미발생: until 있음, count 있음, delete', () => {
    expect(codes(ctx({ proposed }))).toEqual([]);
    expect(codes(ctx({ proposed: { ...proposed, recurrence: { freq: 'daily', count: 5 } } }))).toEqual([]);
    const p = { ...proposed, recurrence: { freq: 'weekly' as const, by_weekday: ['MO' as const] } };
    expect(codes(ctx({ action: 'delete', proposed: p, target_matches: [ev('a', at('2026-12-17'))] }))).toEqual([]);
  });
});

describe('LUNAR_OUT_OF_RANGE', () => {
  it('requested [2045..2054], max 2050 → LUNAR_OUT_OF_RANGE', () => {
    const requested_years = Array.from({ length: 10 }, (_, i) => 2045 + i);
    expect(issue(ctx({ lunar: { requested_years, max_year: 2050 } }), 'LUNAR_OUT_OF_RANGE')?.data).toEqual({
      max_year: 2050,
      requested_years,
    });
  });
  it('미발생: [2027..2036], 정확히 2050까지', () => {
    expect(codes(ctx({ lunar: { requested_years: Array.from({ length: 10 }, (_, i) => 2027 + i), max_year: 2050 } }))).toEqual([]);
    expect(codes(ctx({ lunar: { requested_years: [2049, 2050], max_year: 2050 } }))).toEqual([]);
  });
});
