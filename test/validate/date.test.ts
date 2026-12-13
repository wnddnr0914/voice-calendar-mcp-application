// V1 날짜·해석 규칙 테스트 (D-03, D-28~D-32)
import { describe, expect, it } from 'vitest';
import { DEFAULT_RULES, type Issue, type ValidationContext } from '../../src/contracts';
import { createLunar } from '../../src/kr/lunar';
import { parse } from '../../src/parse';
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

// 오등록 방지: 같은 날 시각 후보가 여럿이면 모델이 하나를 골라도 확인으로 넘기지 않는다(data.reason 'time')
describe('PARSER_DISAGREE: 같은 날 시각 고르기', () => {
  const cand = (date: string, time: string | undefined, extra: Record<string, unknown> = {}) => ({
    date,
    ...(time ? { time } : {}),
    ampm_assumed: false,
    confidence: 0.5,
    reason: 'rule:x',
    ...extra,
  });
  const two = [cand('2026-12-15', '15:00', { ampm_assumed: true }), cand('2026-12-15', '16:00', { ampm_assumed: true })];

  it.each(['15:00', '16:00', '17:00'])('후보 15:00·16:00, 모델 %s → time 차단', (time) => {
    const end = `${String(Number(time.slice(0, 2)) + 1).padStart(2, '0')}:00`;
    const c = ctx({ parsed: two, occurrences: occ('2026-12-15', time, end) });
    expect(issue(c, 'PARSER_DISAGREE')).toMatchObject({
      severity: 'block',
      candidates: ['2026-12-15T15:00', '2026-12-15T16:00'],
      data: { reason: 'time', date: '2026-12-15', times: ['15:00', '16:00'] },
    });
    // 오전·오후 추정 경고는 후보가 하나일 때만이다
    expect(codes(c)).not.toContain('AMPM_ASSUMED');
  });

  it('반복 후보도 시각이 둘이면 고르게 한다(12회 날짜가 같아도)', () => {
    const dates = ['2026-12-15'];
    const parsed = two.map((x) => ({ ...x, recurrence: { freq: 'weekly' as const, by_weekday: ['TU' as const] }, occurrence_dates: dates }));
    expect(issue(ctx({ parsed, model_occurrence_dates: dates }), 'PARSER_DISAGREE')?.data).toMatchObject({ reason: 'time' });
  });

  it('날짜가 다른 후보는 기존 규칙(week_start)이 먼저다', () => {
    const c = ctx({
      parsed: [cand('2026-12-15', '15:00', { reason: 'rule:relative.week_start' }), cand('2026-12-22', '16:00', { reason: 'rule:relative.week_start' })],
    });
    expect(issue(c, 'PARSER_DISAGREE')?.data).toEqual({ reason: 'week_start' });
  });

  it('요일 불일치가 있으면 그 질문 하나만', () => {
    const parsed = [
      cand('2026-12-16', '15:00', { stated: { day: 16, weekday: 'TU' } }),
      cand('2026-12-16', '16:00', { stated: { day: 16, weekday: 'TU' } }),
    ];
    expect(codes(ctx({ parsed, occurrences: occ('2026-12-16', '15:00', '16:00') }))).toEqual(['WEEKDAY_MISMATCH', 'CONFUSABLE_DAY']);
  });

  it('미발생: 후보 하나(구간·정정), 시각 같은 후보 중복', () => {
    expect(codes(ctx({ parsed: [cand('2026-12-15', '15:00', { duration_min: 60 })] }))).toEqual([]);
    expect(codes(ctx({ parsed: [cand('2026-12-15', '15:00'), cand('2026-12-15', '15:00')] }))).toEqual([]);
  });

  it('날짜를 말하지 않은 시각만 답하면(implicit_date) 제안 날짜가 다를 때 재질문', () => {
    const answer = [cand('2026-12-12', '15:00', { reason: 'rule:combine.implicit_date,rule:time.ampm_default', ampm_assumed: true, confidence: 1 })];
    expect(codes(ctx({ parsed: answer, occurrences: occ('2026-12-13', '15:00', '16:00') }))).toContain('PARSER_DISAGREE');
    expect(issue(ctx({ parsed: answer, occurrences: occ('2026-12-13', '16:00', '17:00') }), 'PARSER_DISAGREE')?.data).toEqual({ reason: 'mismatch', date_required: true });
    // 날짜를 말한 후보는 그대로 날짜도 비교한다
    const said = [cand('2026-12-12', '15:00', { reason: 'rule:relative.day_word', confidence: 1 })];
    expect(issue(ctx({ parsed: said, occurrences: occ('2026-12-13', '15:00', '16:00') }), 'PARSER_DISAGREE')?.data).toEqual({ reason: 'mismatch' });
  });
});

describe('PARSER_DISAGREE: 음력 날짜를 양력 반복으로 보냄', () => {
  const lunarCand = { date: '2027-04-21', lunar: { month: 3, day: 15, leap: false }, ampm_assumed: false, confidence: 1, reason: 'rule:festival.lunar' };
  const solarYearly = ['2027-04-21', '2028-04-21', '2029-04-21'];
  const allDay = {
    proposed: { title: '생신', start: at('2027-04-21', '00:00'), end: at('2027-04-22', '00:00'), all_day: true },
    occurrences: [{ start: at('2027-04-21', '00:00'), end: at('2027-04-22', '00:00') }],
  };
  it('음력 후보 + 모델 양력 매년 반복 → mismatch 차단', () => {
    const c = ctx({ ...allDay, parsed: [lunarCand], model_occurrence_dates: solarYearly });
    expect(issue(c, 'PARSER_DISAGREE')).toMatchObject({ data: { reason: 'mismatch' }, candidates: ['2027-04-21'] });
  });
  it('미발생: 모델이 음력 묶음으로 보냄(ctx.lunar 있음), 반복 없는 한 번', () => {
    expect(codes(ctx({ ...allDay, parsed: [lunarCand], lunar: { requested_years: [2027, 2028], max_year: 2050 } }))).not.toContain('PARSER_DISAGREE');
    expect(codes(ctx({ ...allDay, parsed: [lunarCand] }))).not.toContain('PARSER_DISAGREE');
  });
});

// 실제 해석기로 만든 후보로 본 음성 발화 사례(now 12-12 토 09:00, 내일 = 12-13)
describe('음성 발화 → 확인 단계로 넘어가는지', () => {
  const lunar = createLunar();
  const check = (utterance: string, start: string, end: string, date = '2026-12-13') => {
    const parsed = parse(utterance, { now: at('2026-12-12', '09:00'), rules: { ...DEFAULT_RULES }, explicit: [], lunar });
    const c = ctx({
      utterance,
      parsed,
      proposed: { title: '회의', start: at(date, start), end: at(date, end) },
      occurrences: occ(date, start, end),
    });
    return run(c).filter((i) => i.severity === 'block').map((i) => `${i.code}:${String(i.data?.reason ?? '')}`);
  };
  it.each([
    // 고르지 않은 시각: 모델이 무엇을 골라도 막고 묻는다
    ['내일 세 시 아니면 네 시에 회의', '15:00', '16:00', ['PARSER_DISAGREE:time']],
    ['내일 세 시 아니면 네 시에 회의', '16:00', '17:00', ['PARSER_DISAGREE:time']],
    ['내일 오후 두 시나 다섯 시', '14:00', '15:00', ['PARSER_DISAGREE:time']],
    ['내일 오전 열 시 또는 오후 세 시', '10:00', '11:00', ['PARSER_DISAGREE:time']],
    ['내일 오전 열두 시 알림', '12:00', '13:00', ['PARSER_DISAGREE:time']],
    ['내일 세 시 십 분 전에 도착', '14:50', '15:50', ['PARSER_DISAGREE:time']],
    // 정정·구간·하나를 고른 경우는 정상
    ['내일 세 시 아니 네 시 회의', '16:00', '17:00', []],
    ['내일 세 시 아니야 네 시 회의', '16:00', '17:00', []],
    ['내일 세 시가 아니라 네 시 회의', '16:00', '17:00', []],
    ['내일 세 시부터 네 시까지 회의', '15:00', '16:00', []],
    ['내일 세 시 회의', '15:00', '16:00', []],
    // 오전·오후 추정은 기존 D-03 그대로
    ['내일 세 시 회의', '03:00', '04:00', ['PARSER_DISAGREE:ampm']],
    // 독립 호출에서 날짜가 다르면 차단하고 날짜까지 확인한 답변은 허용한다
    ['세 시로 할게', '15:00', '16:00', ['PARSER_DISAGREE:mismatch']],
    ['네 시로 해 줘', '16:00', '17:00', ['PARSER_DISAGREE:mismatch']],
    ['내일 네 시로 해 줘', '16:00', '17:00', []],
    ['세 시로 할게', '16:00', '17:00', ['PARSER_DISAGREE:mismatch']],
  ] as [string, string, string, string[]][])('%s (모델 %s)', (utterance, start, end, expected) => {
    expect(check(utterance, start, end)).toEqual(expected);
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
