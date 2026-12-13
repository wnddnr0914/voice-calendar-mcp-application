// P5 반복·끝 조건 추출기 테스트 (D-09). 결과는 모두 RecurrenceSchema를 통과해야 한다
import { describe, expect, it } from 'vitest';
import { DEFAULT_RULES, RecurrenceSchema, type ParseContext, type Recurrence } from '../../src/contracts';
import { extractRecur } from '../../src/parse/extract/recur';

const ctx: ParseContext = {
  now: '2026-12-12T09:00:00+09:00',
  rules: { ...DEFAULT_RULES },
  explicit: [],
  lunar: { toSolar: () => null, toLunar: () => null, maxYear: 2050 },
};

const recurOf = (text: string): Recurrence | null => {
  const parts = extractRecur({ text, corrections: [] }, ctx);
  expect(parts.length).toBeLessThanOrEqual(1);
  const p = parts[0];
  if (!p) return null;
  if (p.kind !== 'recur') throw new Error('recur 조각이 아님');
  expect(p.reason).toMatch(/^rule:recur\./);
  RecurrenceSchema.parse(p.recurrence);
  return p.recurrence;
};

const WEEKDAYS_ALL: Recurrence = { freq: 'weekly', by_weekday: ['MO', 'TU', 'WE', 'TH', 'FR'] };

describe('반복 표현', () => {
  it.each([
    ['매일', { freq: 'daily' }],
    ['2일마다', { freq: 'daily', interval: 2 }],
    ['매주 화요일', { freq: 'weekly', by_weekday: ['TU'] }],
    ['목요일마다', { freq: 'weekly', by_weekday: ['TH'] }],
    ['매주 월수금', { freq: 'weekly', by_weekday: ['MO', 'WE', 'FR'] }],
    ['월, 수, 금마다', { freq: 'weekly', by_weekday: ['MO', 'WE', 'FR'] }],
    ['격주 목요일', { freq: 'weekly', interval: 2, by_weekday: ['TH'] }],
    ['2주마다 목요일', { freq: 'weekly', interval: 2, by_weekday: ['TH'] }],
    ['3주일마다 월요일', { freq: 'weekly', interval: 3, by_weekday: ['MO'] }],
    ['매월 첫 번째 월요일', { freq: 'monthly', by_set_pos: 1, by_weekday: ['MO'] }],
    ['매달 2번째 주 수요일', { freq: 'monthly', by_set_pos: 2, by_weekday: ['WE'] }],
    ['평일마다', WEEKDAYS_ALL],
    ['주중 매일', WEEKDAYS_ALL],
    ['주말마다', { freq: 'weekly', by_weekday: ['SA', 'SU'] }],
    ['매달 15일', { freq: 'monthly', by_month_day: 15 }],
    ['매월 1일', { freq: 'monthly', by_month_day: 1 }],
    ['매월 마지막 금요일', { freq: 'monthly', by_set_pos: -1, by_weekday: ['FR'] }],
    ['매달 둘째 화요일', { freq: 'monthly', by_set_pos: 2, by_weekday: ['TU'] }],
    ['매월 둘째 주 화요일', { freq: 'monthly', by_set_pos: 2, by_weekday: ['TU'] }],
    ['매년', { freq: 'yearly' }],
    ['해마다', { freq: 'yearly' }],
    ['매주 금요일 일정', { freq: 'weekly', by_weekday: ['FR'] }],
    ['매주 화요일이랑 목요일 오후 3시', { freq: 'weekly', by_weekday: ['TU', 'TH'] }],
  ] as [string, Recurrence][])('%s', (text, expected) => {
    expect(recurOf(text)).toEqual(expected);
  });
});

describe('끝 조건 (기준 2026-12-12)', () => {
  it.each([
    ['매주 화요일 3월까지', { freq: 'weekly', by_weekday: ['TU'], until: '2027-03-31' }],
    ['매주 화요일 12월까지', { freq: 'weekly', by_weekday: ['TU'], until: '2026-12-31' }],
    ['매주 화요일 2028년 2월까지', { freq: 'weekly', by_weekday: ['TU'], until: '2028-02-29' }],
    ['매일 연말까지', { freq: 'daily', until: '2026-12-31' }],
    ['매일 올해까지', { freq: 'daily', until: '2026-12-31' }],
    ['매주 화요일 1월 15일까지', { freq: 'weekly', by_weekday: ['TU'], until: '2027-01-15' }],
    ['매주 화요일 2028년 2월 29일까지', { freq: 'weekly', by_weekday: ['TU'], until: '2028-02-29' }],
    // 안전 개선: 요일 범위 반복
    ['월요일부터 금요일까지 매일 9시', { freq: 'weekly', by_weekday: ['MO', 'TU', 'WE', 'TH', 'FR'] }],
    ['토요일부터 월요일까지 매일', { freq: 'weekly', by_weekday: ['MO', 'SA', 'SU'] }],
    ['매주 화요일 10번', { freq: 'weekly', by_weekday: ['TU'], count: 10 }],
    ['매일 5회', { freq: 'daily', count: 5 }],
    ['매주 월요일 3번만', { freq: 'weekly', by_weekday: ['MO'], count: 3 }],
    ['격주 목요일 9시 스탠드업 3월까지', { freq: 'weekly', interval: 2, by_weekday: ['TH'], until: '2027-03-31' }],
    ['매주 월요일 다음 학기 전까지', { freq: 'weekly', by_weekday: ['MO'] }],
    ['2027년 6월까지 매주 금요일', { freq: 'weekly', by_weekday: ['FR'], until: '2027-06-30' }],
  ] as [string, Recurrence][])('%s', (text, expected) => {
    expect(recurOf(text)).toEqual(expected);
  });

  it.each(['3월까지', '10번', '다음 주 화요일 3시', '2번째 회의', '1일에 2번', '월요일부터 수요일까지 출장', '매달 5번째 화요일'])('반복이 없으면 조각 없음: %s', (text) => {
    expect(recurOf(text)).toBeNull();
  });

  it('span은 반복 표현과 끝 조건을 모두 덮는다', () => {
    const text = '격주 목요일 9시 스탠드업 3월까지';
    const [p] = extractRecur({ text, corrections: [] }, ctx);
    expect(p).toMatchObject({ span: [0, text.length], reason: 'rule:recur.weekly,rule:recur.until' });
    expect(p?.expressionSpans.map(([start, end]) => text.slice(start, end))).toEqual(['격주 목요일', '3월까지']);
  });
});