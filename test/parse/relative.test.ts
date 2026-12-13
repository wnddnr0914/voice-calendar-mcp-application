// P3 상대 날짜 추출기 테스트 (D-02, D-08)
import { describe, expect, it } from 'vitest';
import { DEFAULT_RULES, type ParseContext, type Rules } from '../../src/contracts';
import { extractRelative } from '../../src/parse/extract/relative';

const ctx = (now: string, explicit: (keyof Rules)[] = [], rules: Partial<Rules> = {}): ParseContext => ({
  now,
  rules: { ...DEFAULT_RULES, ...rules },
  explicit,
  lunar: { toSolar: () => null, toLunar: () => null, maxYear: 2050 },
});

const SAT = '2026-12-12T09:00:00+09:00';
const SUN = '2026-12-13T09:00:00+09:00';

const dates = (text: string, c: ParseContext) =>
  extractRelative({ text, corrections: [] }, c).flatMap((p) => (p.kind === 'date' ? [p.dates] : []));

describe('기준 1: 2026-12-12(토)', () => {
  it.each([
    ['오늘', [['2026-12-12']]],
    ['내일', [['2026-12-13']]],
    ['모레', [['2026-12-14']]],
    ['글피', [['2026-12-15']]],
    ['다음 주 화요일', [['2026-12-15']]],
    ['다다음 주 월요일', [['2026-12-21']]],
    ['이번 주 금요일', [['2026-12-11']]],
    ['이번 주 일요일', [['2026-12-13']]],
    ['화요일에', [['2026-12-15']]],
    ['토요일', [['2026-12-12', '2026-12-19']]],
    ['다음 주에', []],
    ['다음 주 화 3시', [['2026-12-15']]],
    ['다음 주 화욜', [['2026-12-15']]],
    ['다음 주 일정', []],
    ['16일 화요일', []],
  ] as [string, string[][]][])('%s', (text, expected) => {
    expect(dates(text, ctx(SAT))).toEqual(expected);
  });

  it('reason과 stated', () => {
    const [p] = extractRelative({ text: '토요일 오후', corrections: [] }, ctx(SAT));
    expect(p).toMatchObject({ reason: 'rule:relative.same_weekday', stated: { weekday: 'SA' }, span: [0, 3] });
    const [q] = extractRelative({ text: '다음 주 화요일', corrections: [] }, ctx(SAT));
    expect(q).toMatchObject({ stated: { weekday: 'TU' }, span: [0, 8] });
  });

  it('now는 Asia/Seoul 날짜로 계산(UTC로는 전날인 시각)', () => {
    expect(dates('오늘', ctx('2026-12-12T00:30:00+09:00'))).toEqual([['2026-12-12']]);
  });
});

describe('기준 2: 2026-12-13(일)', () => {
  it('다음 주 화요일: 두 기준이 다르면 후보 2개, week_start 쪽 먼저', () => {
    const parts = extractRelative({ text: '다음 주 화요일', corrections: [] }, ctx(SUN));
    expect(parts).toHaveLength(1);
    expect(parts[0]).toMatchObject({ dates: ['2026-12-15', '2026-12-22'], reason: 'rule:relative.week_start' });
  });
  it('explicit week_start monday', () => {
    expect(dates('다음 주 화요일', ctx(SUN, ['week_start'], { week_start: 'monday' }))).toEqual([['2026-12-15']]);
  });
  it('explicit week_start sunday', () => {
    expect(dates('다음 주 화요일', ctx(SUN, ['week_start'], { week_start: 'sunday' }))).toEqual([['2026-12-22']]);
  });
  it('이번 주 토요일', () => {
    expect(dates('이번 주 토요일', ctx(SUN))).toEqual([['2026-12-19']]);
  });
});

// 조합: 말한 요일 7 × 기준 요일 7 × week_start 2 (기대값은 하루씩 세어 직접 계산)
describe('조합 테스트', () => {
  const KO = ['일', '월', '화', '수', '목', '금', '토'];
  const DAY = 86_400_000;
  const base = Date.UTC(2026, 11, 13); // 2026-12-13 일요일
  const iso = (ms: number) => new Date(ms).toISOString().slice(0, 10);

  /** 오늘이 속한 주의 시작일(ms)을 하루씩 거슬러 찾는다 */
  const weekStartOf = (todayMs: number, start: 'monday' | 'sunday') => {
    let ms = todayMs;
    while (new Date(ms).getUTCDay() !== (start === 'monday' ? 1 : 0)) ms -= DAY;
    return ms;
  };
  /** k주 뒤 주에서 그 요일을 하루씩 세어 찾는다 */
  const expectedFor = (todayMs: number, k: number, target: number, start: 'monday' | 'sunday') => {
    let ms = weekStartOf(todayMs, start) + 7 * k * DAY;
    while (new Date(ms).getUTCDay() !== target) ms += DAY;
    return ms;
  };

  const cases: [number, number, 'monday' | 'sunday'][] = [];
  for (let b = 0; b < 7; b++) for (let s = 0; s < 7; s++) for (const ws of ['monday', 'sunday'] as const) cases.push([b, s, ws]);

  it.each(cases)('기준 %i, 요일 %i, %s', (b, s, ws) => {
    const todayMs = base + b * DAY;
    const now = `${iso(todayMs)}T09:00:00+09:00`;
    for (const [word, k] of [['이번', 0], ['다음', 1], ['다다음', 2]] as const) {
      const text = `${word} 주 ${KO[s]}요일`;
      // explicit이면 그 기준 하나
      expect(dates(text, ctx(now, ['week_start'], { week_start: ws }))).toEqual([[iso(expectedFor(todayMs, k, s, ws))]]);
      // explicit이 아니면 두 기준(규칙 쪽 먼저), 지난 것은 버리되 모두 지났으면 남김
      const other = ws === 'monday' ? 'sunday' : 'monday';
      const all = [...new Set([expectedFor(todayMs, k, s, ws), expectedFor(todayMs, k, s, other)])];
      const future = all.filter((ms) => ms >= todayMs);
      expect(dates(text, ctx(now, [], { week_start: ws }))).toEqual([(future.length ? future : all).map(iso)]);
    }
  });
});

// 정확도 개선: N주 뒤 요일, 주말
describe('N주 뒤 요일과 주말', () => {
  const MON = '2026-12-07T09:00:00+09:00';
  it.each([
    [MON, '2주 뒤 화요일', [['2026-12-22']]],
    [MON, '1주일 뒤 수요일', [['2026-12-16']]],
    [MON, '3주 후에 금요일', [['2027-01-01']]],
    // 일요일에는 주 시작에 따라 갈린다(다음 주와 같은 규칙, D-02)
    [SUN, '2주 뒤 화요일', [['2026-12-22', '2026-12-29']]],
    [MON, '이번 주말', [['2026-12-12', '2026-12-13']]],
    [MON, '주말에', [['2026-12-12', '2026-12-13']]],
    [SUN, '이번 주말', [['2026-12-13']]],
    [SUN, '다음 주말에', [['2026-12-19', '2026-12-20']]],
    [MON, '주말마다', []],
  ] as [string, string, string[][]][])('%s %s', (now, text, expected) => {
    expect(dates(text, ctx(now))).toEqual(expected);
  });

  it('N주 뒤 요일은 기간(P4)보다 긴 조각이고 요일만(WEEKDAY) 조각을 따로 내지 않는다', () => {
    const parts = extractRelative({ text: '2주 뒤 화요일 3시', corrections: [] }, ctx(MON));
    expect(parts).toHaveLength(1);
    expect(parts[0]).toMatchObject({ span: [0, 8], stated: { weekday: 'TU' }, reason: 'rule:relative.weeks_later' });
  });
});
