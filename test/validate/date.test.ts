// V1 날짜·해석 규칙 테스트 (D-03, D-28~D-32)
import { describe, expect, it } from 'vitest';
import { DEFAULT_RULES, type Issue, type ValidationContext } from '../../src/contracts';
import { runRules } from '../../src/validate';
import { dateRules } from '../../src/validate/rules/date';

const at = (date: string, time: string) => `${date}T${time}:00+09:00`;

/** 기본: now 12-12(토) 09:00, 12-15(화) 15:00~16:00 생성, 원문 있음, 해석 후보 없음 */
function ctx(overrides: Partial<ValidationContext> = {}): ValidationContext {
  return {
    action: 'create',
    now: at('2026-12-12', '09:00'),
    rules: { ...DEFAULT_RULES },
    explicit: [],
    proposed: { title: '회의', start: at('2026-12-15', '15:00'), end: at('2026-12-15', '16:00') },
    occurrences: [{ start: at('2026-12-15', '15:00'), end: at('2026-12-15', '16:00') }],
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

const occ = (date: string, start: string, end: string) => [{ start: at(date, start), end: at(date, end) }];
const run = (c: ValidationContext): Issue[] => runRules(dateRules, c).issues;
const codes = (c: ValidationContext) => run(c).map((i) => i.code);
const issue = (c: ValidationContext, code: string) => run(c).find((i) => i.code === code);

describe('공통', () => {
  it('규칙 8개', () => expect(dateRules).toHaveLength(8));
  it('기본 사례는 이슈 없음', () => expect(codes(ctx())).toEqual([]));
  it('action delete면 아무것도 없음', () => {
    expect(codes(ctx({ action: 'delete', occurrences: occ('2026-12-01', '08:00', '08:00'), utterance: '' }))).toEqual([]);
  });
  it('occurrences가 비면 아무것도 없음', () => expect(codes(ctx({ occurrences: [], utterance: '' }))).toEqual([]));
});

describe('INVALID_RANGE', () => {
  it('end = start', () => expect(codes(ctx({ occurrences: occ('2026-12-15', '15:00', '15:00') }))).toContain('INVALID_RANGE'));
  it('종일 아닌데 24시간 초과', () => {
    expect(codes(ctx({ occurrences: [{ start: at('2026-12-15', '15:00'), end: at('2026-12-16', '16:00') }] }))).toContain('INVALID_RANGE');
  });
  it('종일인데 00:00 경계 아님', () => {
    const c = ctx({
      proposed: { title: 'x', start: at('2026-12-15', '09:00'), end: at('2026-12-16', '00:00'), all_day: true },
      occurrences: [{ start: at('2026-12-15', '09:00'), end: at('2026-12-16', '00:00') }],
    });
    expect(codes(c)).toContain('INVALID_RANGE');
  });
  it('미발생: 정상 1시간, 정상 종일', () => {
    expect(codes(ctx())).not.toContain('INVALID_RANGE');
    const c = ctx({
      proposed: { title: 'x', start: at('2026-12-15', '00:00'), end: at('2026-12-16', '00:00'), all_day: true },
      occurrences: [{ start: at('2026-12-15', '00:00'), end: at('2026-12-16', '00:00') }],
    });
    expect(codes(c)).not.toContain('INVALID_RANGE');
  });
});

describe('PAST_TIME', () => {
  it('now 12-12 09:00, 첫 회차 12-12 08:00 → suggested 12-19', () => {
    expect(issue(ctx({ occurrences: occ('2026-12-12', '08:00', '09:00') }), 'PAST_TIME')).toMatchObject({
      severity: 'block',
      data: { suggested: '2026-12-19' },
    });
  });
  it('종일 12-11은 지남', () => {
    const c = ctx({
      proposed: { title: 'x', start: at('2026-12-11', '00:00'), end: at('2026-12-12', '00:00'), all_day: true },
      occurrences: [{ start: at('2026-12-11', '00:00'), end: at('2026-12-12', '00:00') }],
    });
    const past = issue(c, 'PAST_TIME');
    expect(past).toBeDefined();
    expect(past?.data).toBeUndefined();
  });
  it('미발생: 종일 12-12(오늘 종일은 지나지 않음)', () => {
    const c = ctx({
      proposed: { title: 'x', start: at('2026-12-12', '00:00'), end: at('2026-12-13', '00:00'), all_day: true },
      occurrences: [{ start: at('2026-12-12', '00:00'), end: at('2026-12-13', '00:00') }],
    });
    expect(codes(c)).toEqual([]);
  });
  it('미발생: 오늘 10:00', () => expect(codes(ctx({ occurrences: occ('2026-12-12', '10:00', '11:00') }))).toEqual([]));
});

describe('WEEKDAY_MISMATCH', () => {
  const parsed = [{ date: '2026-12-16', stated: { day: 16, weekday: 'TU' as const }, ampm_assumed: false, confidence: 1, reason: 'rule:absolute.day' }];
  it('16일 화요일(실제 수) → candidates [12-16, 12-15], PARSER_DISAGREE 없음', () => {
    const c = ctx({ parsed, occurrences: occ('2026-12-16', '15:00', '16:00'), utterance: '16일 화요일' });
    expect(issue(c, 'WEEKDAY_MISMATCH')).toMatchObject({
      candidates: ['2026-12-16', '2026-12-15'],
      data: { stated_day: 16, stated_weekday: 'TU', actual_weekday: 'WE' },
    });
    expect(codes(c)).not.toContain('PARSER_DISAGREE');
  });
  it('17일 월요일(실제 목) → 가장 가까운 월요일은 12-14', () => {
    const c = ctx({ parsed: [{ ...parsed[0]!, date: '2026-12-17', stated: { day: 17, weekday: 'MO' } }], occurrences: occ('2026-12-17', '15:00', '16:00') });
    expect(issue(c, 'WEEKDAY_MISMATCH')?.candidates).toEqual(['2026-12-17', '2026-12-14']);
  });
  it('미발생: 16일 수요일, 요일 없이 16일', () => {
    const ok = ctx({ parsed: [{ ...parsed[0]!, stated: { day: 16, weekday: 'WE' } }], occurrences: occ('2026-12-16', '15:00', '16:00') });
    expect(codes(ok)).not.toContain('WEEKDAY_MISMATCH');
    const noWd = ctx({ parsed: [{ ...parsed[0]!, stated: { day: 16 } }], occurrences: occ('2026-12-16', '15:00', '16:00') });
    expect(codes(noWd)).not.toContain('WEEKDAY_MISMATCH');
  });
});

describe('PARSER_DISAGREE', () => {
  const cand = (date: string, time: string | undefined, extra: Record<string, unknown> = {}) => ({
    date,
    ...(time ? { time } : {}),
    ampm_assumed: false,
    confidence: 1,
    reason: 'rule:x',
    ...extra,
  });
  it('후보 12-15 15:00, 첫 회차 12-22 15:00 → mismatch', () => {
    const c = ctx({ parsed: [cand('2026-12-15', '15:00')], occurrences: occ('2026-12-22', '15:00', '16:00') });
    expect(issue(c, 'PARSER_DISAGREE')).toMatchObject({ data: { reason: 'mismatch' }, candidates: ['2026-12-15T15:00'] });
  });
  it('후보 2개 week_start → 모델이 그중 하나여도 차단', () => {
    const c = ctx({
      parsed: [
        cand('2026-12-15', '15:00', { reason: 'rule:relative.week_start', confidence: 0.5 }),
        cand('2026-12-22', '15:00', { reason: 'rule:relative.week_start', confidence: 0.5 }),
      ],
    });
    expect(issue(c, 'PARSER_DISAGREE')).toMatchObject({
      data: { reason: 'week_start' },
      candidates: ['2026-12-15T15:00', '2026-12-22T15:00'],
    });
  });
  it('후보 2개 same_weekday / other', () => {
    const two = (reason: string) =>
      ctx({ parsed: [cand('2026-12-15', undefined, { reason }), cand('2026-12-22', undefined, { reason })] });
    expect(issue(two('rule:relative.same_weekday'), 'PARSER_DISAGREE')?.data).toEqual({ reason: 'same_weekday' });
    expect(issue(two('rule:absolute.day'), 'PARSER_DISAGREE')?.data).toEqual({ reason: 'other' });
  });
  it('후보 15:00 ampm_assumed, 첫 회차 03:00 → ampm, hour 3', () => {
    const c = ctx({ parsed: [cand('2026-12-15', '15:00', { ampm_assumed: true })], occurrences: occ('2026-12-15', '03:00', '04:00') });
    expect(issue(c, 'PARSER_DISAGREE')).toMatchObject({ data: { reason: 'ampm', hour: 3 } });
  });
  it('미발생: parsed []', () => expect(codes(ctx({ parsed: [], utterance: '화요일 세 시' }))).toEqual([]));
  it('미발생: 후보 시각 없음 + 날짜 같음', () => {
    expect(codes(ctx({ parsed: [cand('2026-12-15', undefined)] }))).toEqual([]);
  });
  it('미발생: 역산 후보에 날짜 없음', () => {
    const c = ctx({ parsed: [{ anchor: { query: '발표', offset: '-P14D' }, ampm_assumed: false, confidence: 1, reason: 'rule:anchor.offset' }] });
    expect(codes(c)).toEqual([]);
  });
  it('반복: 12회 날짜가 같으면 없음(규칙 표기는 다름), 다르면 mismatch', () => {
    const dates = Array.from({ length: 12 }, (_, i) => new Date(Date.UTC(2026, 11, 15) + i * 7 * 86_400_000).toISOString().slice(0, 10));
    const parsed = [cand('2026-12-15', '15:00', { recurrence: { freq: 'weekly', by_weekday: ['TU'] }, occurrence_dates: dates })];
    expect(codes(ctx({ parsed, model_occurrence_dates: [...dates] }))).toEqual([]);
    const other = dates.map((d, i) => (i === 11 ? '2027-03-03' : d));
    expect(issue(ctx({ parsed, model_occurrence_dates: other }), 'PARSER_DISAGREE')?.data).toEqual({ reason: 'mismatch' });
  });
});

describe('AMPM_ASSUMED', () => {
  const p = { date: '2026-12-15', time: '15:00', ampm_assumed: true, confidence: 1, reason: 'rule:time.ampm_default' };
  it('후보 15:00 assumed, 첫 회차 15:00 → AMPM_ASSUMED pm만', () => {
    const r = run(ctx({ parsed: [p] }));
    expect(r.map((i) => i.code)).toEqual(['AMPM_ASSUMED']);
    expect(r[0]?.data).toEqual({ ampm: 'pm' });
  });
  it('오전 추정', () => {
    const c = ctx({ parsed: [{ ...p, time: '09:00' }], occurrences: occ('2026-12-15', '09:00', '10:00') });
    expect(issue(c, 'AMPM_ASSUMED')?.data).toEqual({ ampm: 'am' });
  });
  it('미발생: 추정 아님, 후보 2개', () => {
    expect(codes(ctx({ parsed: [{ ...p, ampm_assumed: false }] }))).toEqual([]);
    expect(codes(ctx({ parsed: [p, { ...p, date: '2026-12-22' }] }))).not.toContain('AMPM_ASSUMED');
  });
});

describe('FAR_FUTURE', () => {
  it('첫 회차 2028-01-03 → FAR_FUTURE', () => expect(codes(ctx({ occurrences: occ('2028-01-03', '15:00', '16:00') }))).toContain('FAR_FUTURE'));
  it('정확히 365일 뒤', () => expect(codes(ctx({ occurrences: occ('2027-12-12', '09:00', '10:00') }))).toContain('FAR_FUTURE'));
  it('미발생: 364일 뒤, 다음 주', () => {
    expect(codes(ctx({ occurrences: occ('2027-12-11', '09:00', '10:00') }))).not.toContain('FAR_FUTURE');
    expect(codes(ctx())).not.toContain('FAR_FUTURE');
  });
});

describe('CONFUSABLE_DAY', () => {
  const p = (day: number) => [{ date: `2026-12-${day}`, stated: { day }, ampm_assumed: false, confidence: 1, reason: 'rule:absolute.day' }];
  it('stated.day 14 → CONFUSABLE_DAY', () => {
    expect(issue(ctx({ parsed: p(14), occurrences: occ('2026-12-14', '15:00', '16:00') }), 'CONFUSABLE_DAY')?.data).toEqual({ day: 14 });
  });
  it('stated.day 21 → CONFUSABLE_DAY', () => {
    expect(codes(ctx({ parsed: p(21), occurrences: occ('2026-12-21', '15:00', '16:00') }))).toContain('CONFUSABLE_DAY');
  });
  it('미발생: 10, 30', () => {
    expect(codes(ctx({ parsed: p(10), occurrences: occ('2026-12-10', '15:00', '16:00'), now: at('2026-12-01', '09:00') }))).toEqual([]);
    expect(codes(ctx({ parsed: p(30), occurrences: occ('2026-12-30', '15:00', '16:00') }))).toEqual([]);
  });
});

describe('NO_UTTERANCE', () => {
  it("utterance '' → NO_UTTERANCE만(PARSER_DISAGREE, CONFUSABLE_DAY 검사 안 함)", () => {
    const c = ctx({
      utterance: '',
      parsed: [{ date: '2026-12-14', stated: { day: 14 }, ampm_assumed: false, confidence: 1, reason: 'rule:absolute.day' }],
    });
    expect(codes(c)).toEqual(['NO_UTTERANCE']);
  });
  it('utterance 없음·공백', () => {
    expect(codes(ctx({ utterance: undefined }))).toEqual(['NO_UTTERANCE']);
    expect(codes(ctx({ utterance: '   ' }))).toEqual(['NO_UTTERANCE']);
  });
  it('미발생: 원문 있음', () => expect(codes(ctx({ utterance: '내일' }))).not.toContain('NO_UTTERANCE'));
});
