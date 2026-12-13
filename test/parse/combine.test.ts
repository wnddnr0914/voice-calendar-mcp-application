// P7 조합 테스트 (D-42, D-08, D-03). parse()로 정규화부터 후보까지 전체를 본다
import { describe, expect, it } from 'vitest';
import { DEFAULT_RULES, type Candidate, type ParseContext } from '../../src/contracts';
import { combine } from '../../src/parse/combine';
import { parse } from '../../src/parse';

const ctx = (now = '2026-12-12T09:00:00+09:00'): ParseContext => ({
  now,
  rules: { ...DEFAULT_RULES },
  explicit: [],
  lunar: { toSolar: () => null, toLunar: () => null, maxYear: 2050 },
});

const brief = (c: Candidate) => ({
  ...(c.date ? { date: c.date } : {}),
  ...(c.time ? { time: c.time } : {}),
  ...(c.ampm_assumed ? { assumed: true } : {}),
  ...(c.duration_min ? { duration: c.duration_min } : {}),
  ...(c.recurrence ? { recurrence: c.recurrence } : {}),
  ...(c.anchor ? { anchor: c.anchor } : {}),
  ...(c.stated ? { stated: c.stated } : {}),
});

describe('parse 조합 (기준 2026-12-12 토 09:00)', () => {
  it.each([
    ['다음 주 화요일 세 시', [{ date: '2026-12-15', time: '15:00', assumed: true, stated: { weekday: 'TU' } }]],
    ['내일 열두 시 반 점심', [{ date: '2026-12-13', time: '12:30' }]],
    ['목요일 세 시 아 아니다 네 시 회의', [{ date: '2026-12-17', time: '16:00', assumed: true, stated: { weekday: 'TH' } }]],
    ['16일 화요일에 치과', [{ date: '2026-12-16', stated: { day: 16, weekday: 'TU' } }]],
    [
      '격주 목요일 아홉 시 스탠드업 3월까지',
      [
        {
          date: '2026-12-17',
          time: '09:00',
          assumed: true,
          recurrence: { freq: 'weekly', interval: 2, by_weekday: ['TH'], until: '2027-03-31' },
        },
      ],
    ],
    ['발표 2주 전에 리허설', [{ anchor: { query: '발표', offset: '-P14D' } }]],
    ['세 시에 미팅', [{ date: '2026-12-12', time: '15:00', assumed: true }]],
    ['아침 여덟 시 미팅', [{ date: '2026-12-13', time: '08:00' }]],
    [
      '토요일 오후 세 시',
      [
        { date: '2026-12-12', time: '15:00', stated: { weekday: 'SA' } },
        { date: '2026-12-19', time: '15:00', stated: { weekday: 'SA' } },
      ],
    ],
    ['토요일 오전 여덟 시', [{ date: '2026-12-19', time: '08:00', stated: { weekday: 'SA' } }]],
    ['내일 세 시부터 다섯 시까지 회의', [{ date: '2026-12-13', time: '15:00', assumed: true, duration: 120 }]],
    ['밤 열두 시에 알림', [{ date: '2026-12-13', time: '00:00' }]],
    ['잡아 줘', []],
    // 추가
    ['매월 마지막 금요일 회식', [{ date: '2026-12-25', recurrence: { freq: 'monthly', by_set_pos: -1, by_weekday: ['FR'] } }]],
    ['매주 화요일 1월 15일까지', [{ date: '2026-12-15', recurrence: { freq: 'weekly', by_weekday: ['TU'], until: '2027-01-15' } }]],
    ['회의 1시간 전 오후 2시', [{ time: '14:00', anchor: { query: '회의', offset: '-PT1H' } }]],
    ['세 시간 뒤 알림', [{ date: '2026-12-12', time: '12:00' }]],
    ['내일 밤 한 시에 통화', [{ date: '2026-12-14', time: '01:00' }]],
    ['내일 새벽 한 시에 통화', [{ date: '2026-12-13', time: '01:00' }]],
    // '오전 12시'는 0시와 낮 12시 두 뜻: 같은 날 시각 후보 2개(V1이 묻는다)
    ['내일 오전 열두 시에 알림', [{ date: '2026-12-13', time: '00:00' }, { date: '2026-12-13', time: '12:00' }]],
    ['모레 오후 세 시 아니 오전 열 시 상담', [{ date: '2026-12-14', time: '10:00' }]],
    ['내일 오후 세 시 아니면 네 시', [{ date: '2026-12-13', time: '15:00' }, { date: '2026-12-13', time: '16:00', assumed: true }]],
    ['모레 이틀 뒤 오후 세 시', [{ date: '2026-12-14', time: '15:00' }]],
    ['발표 이 주 전 오후 세 시에 점검', [{ time: '15:00', anchor: { query: '발표', offset: '-P14D' } }]],
    ['교내 행사 일주일 전에 준비', [{ anchor: { query: '교내 행사', offset: '-P7D' } }]],
    ['매주 금요일 1월 8일부터 오후 세 시 2월까지', [
      { date: '2027-01-08', time: '15:00', stated: { month: 1, day: 8 },
        recurrence: { freq: 'weekly', by_weekday: ['FR'], until: '2027-02-28' } },
    ]],
  ] as [string, ReturnType<typeof brief>[]][])('%s', (text, expected) => {
    expect(parse(text, ctx()).map(brief)).toEqual(expected);
  });

  it('신뢰도는 1/후보 수, reason은 규칙을 쉼표로', () => {
    const two = parse('토요일 오후 세 시', ctx());
    expect(two.map((c) => c.confidence)).toEqual([0.5, 0.5]);
    expect(two[0]?.reason).toContain('rule:relative.same_weekday');
    expect(two[0]?.reason).toContain('rule:time.marker');
    const [one] = parse('세 시에 미팅', ctx());
    expect(one).toMatchObject({ confidence: 1 });
    expect(one?.reason.split(',')).toContain('rule:combine.implicit_date');
  });
});

describe('기준 2026-12-13 일 09:00', () => {
  it('다음 주 화요일 세 시에 치과 → 후보 2개 (r001)', () => {
    const r = parse('다음 주 화요일 세 시에 치과', ctx('2026-12-13T09:00:00+09:00'));
    expect(r.map((c) => [c.date, c.time])).toEqual([
      ['2026-12-15', '15:00'],
      ['2026-12-22', '15:00'],
    ]);
    expect(r[0]?.reason).toContain('rule:relative.week_start');
    const sunday = ctx('2026-12-13T09:00:00+09:00');
    expect(parse('이번 주 토요일 오후 세 시', sunday).map((c) => c.date)).toEqual(['2026-12-19']);
    expect(parse('다음 주 화요일 오후 세 시', { ...sunday, explicit: ['week_start'] }).map((c) => c.date))
      .toEqual(['2026-12-15']);
  });
});

describe('combine 겹침 정리', () => {
  it('겹치면 긴 쪽, 같은 길이면 추출기 순서상 앞쪽', () => {
    const c = ctx();
    const r = combine(
      [
        { source: 2, part: { kind: 'date', dates: ['2026-12-20'], span: [0, 6], reason: 'rule:long' } },
        { source: 1, part: { kind: 'date', dates: ['2026-12-19'], span: [0, 3], reason: 'rule:short' } },
        { source: 0, part: { kind: 'time', times: ['10:00'], ampm_assumed: false, span: [7, 10], reason: 'rule:a' } },
        { source: 3, part: { kind: 'time', times: ['11:00'], ampm_assumed: false, span: [7, 10], reason: 'rule:b' } },
      ],
      c,
    );
    expect(r.map((x) => [x.date, x.time])).toEqual([['2026-12-20', '10:00']]);
  });

  it('지난 후보는 이후 후보가 있으면 버리고, 모두 지났으면 남긴다', () => {
    const past = combine([{ source: 1, part: { kind: 'date', dates: ['2026-12-11'], span: [0, 3], reason: 'rule:x' } }], ctx());
    expect(past.map((x) => x.date)).toEqual(['2026-12-11']);
  });
});