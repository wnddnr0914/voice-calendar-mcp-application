// P6 명절·음력 추출기 테스트 (D-34). 표에 있는 값만 아는 가짜 LunarPort를 쓴다
import { describe, expect, it } from 'vitest';
import { DEFAULT_RULES, type LunarPort, type ParseContext, type Part } from '../../src/contracts';
import { extractFestival } from '../../src/parse/extract/festival';

/** 가짜 표(음력 → 양력). 값은 테스트 입력일 뿐 실제 변환 정확성은 A3 몫 */
const TABLE: Record<string, string> = {
  '2027-01-01': '2027-02-06',
  '2027-01-15': '2027-02-20',
  '2027-08-15': '2027-09-15',
  '2027-03-15': '2027-04-21',
  '2026-08-15': '2026-09-25',
  '2028-08-15': '2028-10-03',
  '2027-L04-01': '2027-05-27',
};
const pad = (n: number) => String(n).padStart(2, '0');
const fakeLunar: LunarPort = {
  toSolar: (y, m, d, leap) => TABLE[`${y}-${leap ? 'L' : ''}${pad(m)}-${pad(d)}`] ?? null,
  toLunar: () => null,
  maxYear: 2050,
};

const ctx = (now: string): ParseContext => ({ now, rules: { ...DEFAULT_RULES }, explicit: [], lunar: fakeLunar });
const DEC = '2026-12-12T09:00:00+09:00';

const brief = (p: Part) =>
  p.kind === 'date'
    ? { date: p.dates.join(',') }
    : p.kind === 'lunar'
      ? { lunar: { month: p.month, day: p.day, leap: p.leap }, dates: p.dates }
      : { other: p.kind };

const run = (text: string, now = DEC) => extractFestival({ text, corrections: [] }, ctx(now)).map(brief);

describe('extractFestival', () => {
  it.each([
    [DEC, '설날', [{ date: '2027-02-06' }]],
    [DEC, '설 전날', [{ date: '2027-02-05' }]],
    ['2027-02-07T09:00:00+09:00', '설날 다음 날', [{ date: '2027-02-07' }]],
    ['2026-09-26T09:00:00+09:00', '추석 다음 날', [{ date: '2026-09-26' }]],
    ['2026-09-25T09:00:00+09:00', '추석 전날', [{ date: '2027-09-14' }]],
    ['2026-09-25T09:00:00+09:00', '2026년 추석 전날', [{ date: '2026-09-24' }]],
    [DEC, '크리스마스', [{ date: '2026-12-25' }]],
    [DEC, '크리스마스이브', [{ date: '2026-12-24' }]],
    [DEC, '2027년 크리스마스 이브', [{ date: '2027-12-24' }]],
    [DEC, '크리스마스이벤트', []],
    ['2026-12-26T09:00:00+09:00', '성탄절 다음 날', [{ date: '2026-12-26' }]],
    [DEC, '2028년 어린이날', [{ date: '2028-05-05' }]],
    [DEC, '신정 전날', [{ date: '2026-12-31' }]],
    [DEC, '삼일절, 3·1절', [{ date: '2027-03-01' }, { date: '2027-03-01' }]],
    [DEC, '신정동 카페', []],
    [DEC, '대체공휴일에', []],
    // 안전 개선: 기념일 추가
    [DEC, '새해 첫날', [{ date: '2027-01-01' }]],
    [DEC, '노동절', [{ date: '2027-05-01' }]],
    [DEC, '어버이날', [{ date: '2027-05-08' }]],
    [DEC, '스승의 날', [{ date: '2027-05-15' }]],
    [DEC, '제헌절', [{ date: '2027-07-17' }]],
    [DEC, '추석', [{ date: '2027-09-15' }]],
    [DEC, '추석 전날 점심', [{ date: '2027-09-14' }]],
    [DEC, '정월 대보름', [{ date: '2027-02-20' }]],
    [DEC, '음력 3월 15일', [{ lunar: { month: 3, day: 15, leap: false }, dates: ['2027-04-21'] }]],
    ['2026-09-01T09:00:00+09:00', '추석', [{ date: '2026-09-25' }]],
    // 추가
    ['2026-09-25T09:00:00+09:00', '추석', [{ date: '2026-09-25' }]],
    [DEC, '추석 다음 날', [{ date: '2027-09-16' }]],
    [DEC, '설날 3일 전', [{ date: '2027-02-03' }]],
    [DEC, '대보름에 부럼', [{ date: '2027-02-20' }]],
    [DEC, '2028년 추석', [{ date: '2028-10-03' }]],
    [DEC, '음력 윤 4월 1일', [{ lunar: { month: 4, day: 1, leap: true }, dates: ['2027-05-27'] }]],
    [DEC, '단오', []], // 가짜 표에 없음 → 변환 null → 조각 없음
    [DEC, '음력 5월 5일', []],
    [DEC, '2027년 추석', [{ date: '2027-09-15' }]],
    [DEC, '설명회 준비', []],
    [DEC, '설치 기사', []],
  ] as [string, string, ReturnType<typeof brief>[]][])('%s %s', (now, text, expected) => {
    expect(run(text, now)).toEqual(expected);
  });

  it('span과 reason', () => {
    const [p] = extractFestival({ text: '추석 전날 점심', corrections: [] }, ctx(DEC));
    expect(p).toMatchObject({ span: [0, 5], reason: 'rule:festival.chuseok.eve' });
  });
});
describe('음력 기념일 추가', () => {
  it.each([
    ['부처님 오신 날 열 시', 4, 8, '2027-05-13'],
    ['석가탄신일', 4, 8, '2027-05-13'],
    ['칠석에', 7, 7, '2027-08-08'],
  ] as [string, number, number, string][])('%s', (text, month, day, solar) => {
    const lunar: LunarPort = { ...fakeLunar, toSolar: (y, m, d) => (y === 2027 && m === month && d === day ? solar : null) };
    const parts = extractFestival({ text, corrections: [] }, { ...ctx(DEC), lunar });
    expect(parts.map(brief)).toEqual([{ date: solar }]);
  });
});
