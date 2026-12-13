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
// 안전 개선: 옮기기 요청은 새 값만, 날짜 없으면 추측 안 함. 음력 + 매년. 음성 발화 전체 흐름
describe('오등록 방지 (기준 2026-12-08 화 09:00)', () => {
  const TUE = '2026-12-08T09:00:00+09:00';
  const at = ctx(TUE);
  const run = (text: string) => parse(text, at).map((c) => [c.date ?? null, c.time ?? null]);
  it.each([
    // 옮기기: 날짜를 말하지 않으면 오늘로 채우지 않는다
    ['예산 검토를 오후 네 시로 옮겨 줘', []],
    ['세 시 회의 네 시로 변경', []],
    ['회의를 금요일로 바꿔 줘', [['2026-12-11', null]]],
    ['목요일 회의 금요일 세 시로 옮겨', [['2026-12-11', '15:00']]],
    ['목요일 세 시 회의 금요일로 옮겨', [['2026-12-11', '15:00']]],
    ['내일 세 시로 회의 잡아 줘', [['2026-12-09', '15:00']]],
    ['주간 회의 한 시간 뒤로 미뤄 줘', []],
    // 정정 표현
    ['내일 세 시 아니지 네 시 회의', [['2026-12-09', '16:00']]],
    ['내일 세 시가 아니라 네 시 회의', [['2026-12-09', '16:00']]],
    ['내일 오후 세 시 아니 오전으로 회의', [['2026-12-09', '03:00']]],
    // 고르지 않은 시각은 같은 날 후보 2개(V1이 묻는다)
    ['내일 세 시 아니면 네 시에 회의', [['2026-12-09', '15:00'], ['2026-12-09', '16:00']]],
    ['금요일 오후 두 시나 다섯 시', [['2026-12-11', '14:00'], ['2026-12-11', '17:00']]],
    ['내일 오전 열 시 또는 오후 세 시', [['2026-12-09', '10:00'], ['2026-12-09', '15:00']]],
    ['내일 세 시 십 분 전에 도착', [['2026-12-09', '15:10'], ['2026-12-09', '14:50']]],
    // 일정 구간은 후보 하나
    ['내일 세 시부터 네 시까지 회의', [['2026-12-09', '15:00']]],
    // 주말·N주 뒤 요일
    ['이번 주말 세 시 등산', [['2026-12-12', '15:00'], ['2026-12-13', '15:00']]],
    ['이 주 뒤 화요일 세 시', [['2026-12-22', '15:00']]],
    // 기간 표현은 날짜가 아니다
    ['이틀 휴가', []],
    ['다음 주 월요일부터 이틀 휴가', [['2026-12-14', null]]],
    // 수사 오인
    ['오일 교환 내일 세 시', [['2026-12-09', '15:00']]],
    // 매달 말일 첫 회차
    ['매달 말일 오후 다섯 시 정산', [['2026-12-31', '17:00']]],
  ] as [string, [string | null, string | null][]][])('%s', (text, expected) => {
    expect(run(text)).toEqual(expected);
  });

  it('매년 음력 날짜는 양력 매년 반복이 아니라 음력 후보다', () => {
    const lunarCtx: ParseContext = {
      ...at,
      lunar: { toSolar: (y, m, d) => (y === 2027 && m === 3 && d === 15 ? '2027-04-21' : null), toLunar: () => null, maxYear: 2050 },
    };
    const [c, ...rest] = parse('매년 음력 삼월 십오일 어머니 생신', lunarCtx);
    expect(rest).toEqual([]);
    expect(c).toMatchObject({ date: '2027-04-21', lunar: { month: 3, day: 15, leap: false } });
    expect(c?.recurrence).toBeUndefined();
  });
});
