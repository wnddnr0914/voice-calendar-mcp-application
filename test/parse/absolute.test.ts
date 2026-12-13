// P4 절대 날짜·서수·기간 추출기 테스트 (D-08). 입력은 정규화된 문장이다
import { describe, expect, it } from 'vitest';
import { DEFAULT_RULES, type ParseContext, type Part } from '../../src/contracts';
import { extractAbsolute } from '../../src/parse/extract/absolute';

const ctx = (now: string): ParseContext => ({
  now,
  rules: { ...DEFAULT_RULES },
  explicit: [],
  lunar: { toSolar: () => null, toLunar: () => null, maxYear: 2050 },
});

const SAT = '2026-12-12T09:00:00+09:00';

const brief = (p: Part) =>
  p.kind === 'date'
    ? { date: p.dates.join(','), ...(p.stated ? { stated: p.stated } : {}) }
    : p.kind === 'time'
      ? { time: p.times.join(',') }
      : { other: p.kind };

const run = (text: string, now = SAT) => extractAbsolute({ text, corrections: [] }, ctx(now)).map(brief);

describe('extractAbsolute: 기준 2026-12-12(토)', () => {
  it.each([
    ['12월 15일', [{ date: '2026-12-15', stated: { month: 12, day: 15 } }]],
    ['15일', [{ date: '2026-12-15', stated: { day: 15 } }]],
    ['10일', [{ date: '2027-01-10', stated: { day: 10 } }]],
    ['12일', [{ date: '2026-12-12', stated: { day: 12 } }]],
    ['1월 3일', [{ date: '2027-01-03', stated: { month: 1, day: 3 } }]],
    ['2027년 1월 3일', [{ date: '2027-01-03', stated: { month: 1, day: 3 } }]],
    ['16일 화요일', [{ date: '2026-12-16', stated: { day: 16, weekday: 'TU' } }]],
    ['12월 16일 수요일', [{ date: '2026-12-16', stated: { month: 12, day: 16, weekday: 'WE' } }]],
    ['이번 달 마지막 금요일', [{ date: '2026-12-25', stated: { weekday: 'FR' } }]],
    ['다음 달 첫째 월요일', [{ date: '2027-01-04', stated: { weekday: 'MO' } }]],
    ['다음 달 첫 번째 수요일', [{ date: '2027-01-06', stated: { weekday: 'WE' } }]],
    ['2월 2번째 토요일', [{ date: '2027-02-13', stated: { weekday: 'SA' } }]],
    ['3일에 3시', [{ date: '2027-01-03', stated: { day: 3 } }]],
    ['1주일 뒤', [{ date: '2026-12-19' }]],
    ['3주일 후', [{ date: '2027-01-02' }]],
    ['이번 달 말일에', [{ date: '2026-12-31' }]],
    ['다음 달 마지막 날', [{ date: '2027-01-31' }]],
    ['2월 말일', [{ date: '2027-02-28' }]],
    ['2028년 2월 말일', [{ date: '2028-02-29' }]],
    // 안전 개선: 매달 말일의 첫 회차, 날짜와 함께 말한 여러 날 낱말
    ['매달 말일', [{ date: '2026-12-31' }]],
    ['매월 마지막 날', [{ date: '2026-12-31' }]],
    ['21일 휴가', [{ date: '2026-12-21', stated: { day: 21 } }]],
    ['2일 화요일 휴가', [{ date: '2027-01-02', stated: { day: 2, weekday: 'TU' } }]],
    ['다음 달 15일', [{ date: '2027-01-15', stated: { day: 15 } }]],
    ['3일 뒤', [{ date: '2026-12-15' }]],
    ['2주 후', [{ date: '2026-12-26' }]],
    ['1달 뒤', [{ date: '2027-01-12' }]],
    ['3시간 뒤', [{ date: '2026-12-12' }, { time: '12:00' }]],
    ['30분 후', [{ date: '2026-12-12' }, { time: '09:30' }]],
    ['2월 30일', []],
    ['발표 2일 전', []],
    // 추가
    ['3일 전', [{ date: '2026-12-09' }]],
    ['내일 2일 뒤', [{ date: '2026-12-14' }]],
    ['6개월 후', [{ date: '2027-06-12' }]],
    ['1년 뒤', [{ date: '2027-12-12' }]],
    ['16시간 후', [{ date: '2026-12-13' }, { time: '01:00' }]],
    ['1시간 반 뒤', [{ date: '2026-12-12' }, { time: '10:30' }]],
    ['3월 둘째 주 화요일', [{ date: '2027-03-09', stated: { weekday: 'TU' } }]],
    ['12월 25일 오후 3시', [{ date: '2026-12-25', stated: { month: 12, day: 25 } }]],
  ] as [string, ReturnType<typeof brief>[]][])('%s', (text, expected) => {
    expect(run(text)).toEqual(expected);
  });

  // '하루에 두 번'은 P1에서 '1일에 2번'이 된다. 날짜(1일)가 아니라 빈도다
  it.each(['1일에 2번', '1일 1회', '매주 3일간', '2일마다', '3일 동안', '5일째'])('빈도·길이는 날짜가 아니다: %s', (text) => {
    expect(run(text)).toEqual([]);
  });

  // `이틀 휴가`(P1: 2일 휴가)는 날짜인지 기간인지 알 수 없다. 날짜로 확정하지 않는다
  it.each(['2일 휴가', '3일 출장', '10일 연차', '15일 여행', '1일 입원'])('기간일 수 있는 날수: %s', (text) => {
    expect(run(text)).toEqual([]);
  });

  // 있는 일정을 옮기는 말은 지금 기준 날짜가 아니다
  it.each(['1시간 뒤로 미뤄 줘', '30분 전으로 당겨 줘', '3일 뒤로 미뤄', '1주 후로 옮겨'])('옮기기는 날짜가 아니다: %s', (text) => {
    expect(run(text)).toEqual([]);
  });

  it('span과 reason', () => {
    const parts = extractAbsolute({ text: '내일 말고 15일 3시', corrections: [] }, ctx(SAT));
    expect(parts).toEqual([
      { kind: 'date', dates: ['2026-12-15'], stated: { day: 15 }, span: [6, 9], reason: 'rule:absolute.day' },
    ]);
    const [d, t] = extractAbsolute({ text: '3시간 뒤', corrections: [] }, ctx(SAT));
    expect(d?.reason).toBe('rule:absolute.offset_time');
    expect(t).toMatchObject({ kind: 'time', ampm_assumed: false, span: [0, 5], reason: 'rule:absolute.offset_time' });
  });
});

describe('월말·연말·윤년 경계', () => {
  it.each([
    ['2027-01-31T09:00:00+09:00', '1달 뒤', '2027-02-28'],
    ['2028-01-31T09:00:00+09:00', '1달 뒤', '2028-02-29'],
    ['2027-02-10T09:00:00+09:00', '31일', '2027-03-31'],
    ['2026-12-31T20:00:00+09:00', '1월 1일', '2027-01-01'],
    ['2026-12-31T20:00:00+09:00', '1일 뒤', '2027-01-01'],
    ['2026-12-31T20:00:00+09:00', '5시간 후', '2027-01-01'],
    ['2028-02-29T09:00:00+09:00', '1년 뒤', '2029-02-28'],
    ['2026-12-12T09:00:00+09:00', '2월 29일', '2028-02-29'],
    ['2026-11-30T09:00:00+09:00', '31일', '2026-12-31'],
    ['2026-12-12T00:30:00+09:00', '12일', '2026-12-12'],
  ])('%s %s → %s', (now, text, expected) => {
    expect(run(text, now)[0]).toMatchObject({ date: expected });
  });
});