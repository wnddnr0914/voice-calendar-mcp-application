// P2 시각 추출기 테스트 (D-04, D-05). 입력은 정규화된 문장이다
import { describe, expect, it } from 'vitest';
import { DEFAULT_RULES, type ParseContext, type Part, type Rules } from '../../src/contracts';
import { extractTime } from '../../src/parse/extract/time';

const ctx = (rules: Partial<Rules> = {}): ParseContext => ({
  now: '2026-12-12T09:00:00+09:00',
  rules: { ...DEFAULT_RULES, ...rules },
  explicit: [],
  lunar: { toSolar: () => null, toLunar: () => null, maxYear: 2050 },
});

const run = (text: string, rules?: Partial<Rules>) => extractTime({ text, corrections: [] }, ctx(rules));

/** 비교용 요약: span·reason을 빼고 핵심 값만 */
const brief = (p: Part) =>
  p.kind === 'time'
    ? { time: p.times[0], assumed: p.ampm_assumed, ...(p.next_day ? { next_day: true } : {}) }
    : p.kind === 'duration'
      ? { duration: p.minutes }
      : { other: p.kind };

type Brief = ReturnType<typeof brief>;
const t = (time: string, assumed = false, next_day = false): Brief => ({ time, assumed, ...(next_day ? { next_day } : {}) });
const d = (duration: number): Brief => ({ duration });

const SPEC: [string, Brief[]][] = [
  ['3시', [t('15:00', true)]],
  ['오후 3시', [t('15:00')]],
  ['오전 9시', [t('09:00')]],
  ['9시', [t('09:00', true)]],
  ['7시', [t('07:00', true)]],
  ['6시', [t('18:00', true)]],
  ['12시 반', [t('12:30')]],
  ['오후 2시 10분', [t('14:10')]],
  ['3시 반', [t('15:30', true)]],
  ['정오', [t('12:00')]],
  ['자정', [t('00:00', false, true)]],
  ['밤 12시', [t('00:00', false, true)]],
  ['낮 12시', [t('12:00')]],
  ['새벽 2시', [t('02:00')]],
  ['밤 11시', [t('23:00')]],
  ['저녁 7시', [t('19:00')]],
  ['아침 9시', [t('09:00')]],
  ['저녁에 보자', [t('19:00')]],
  ['퇴근 후 운동', [t('18:30')]],
  ['15시', [t('15:00')]],
  ['3시부터 5시까지', [t('15:00', true), d(120)]],
  ['2시부터 3시 반까지', [t('14:00', true), d(90)]],
  ['11시부터 1시까지', [t('11:00', true), d(120)]],
  ['1시간 반 동안', [d(90)]],
  ['30분짜리', [d(30)]],
  ['3시간 뒤', []],
  ['이번 주 금요일', []],
];

// 1~12시 전부(기본 ampm_default: 1~6 오후, 7~11 오전)
const HOURS: [string, Brief[]][] = Array.from({ length: 12 }, (_, i) => {
  const h = i + 1;
  const expected = h === 12 ? t('12:00') : h <= 6 ? t(`${String(h + 12)}:00`, true) : t(`${String(h).padStart(2, '0')}:00`, true);
  return [`${h}시`, [expected]];
});

// time_words 기본 항목 전부
const TIME_WORDS: [string, Brief[]][] = Object.entries(DEFAULT_RULES.time_words).map(([word, time]) => [
  `${word}에 만나`,
  [t(time)],
]);

const EXTRA: [string, Brief[]][] = [
  ['내일 오후 3시 회의', [t('15:00')]],
  ['오전 12시 15분', [t('00:15')]],
  ['오후 12시 15분', [t('12:15')]],
  ['밤 1시', [t('01:00', false, true)]],
  ['새벽 1시', [t('01:00')]],
  ['30분 앞당겨 줘', []],
  ['30분 일찍 시작', []],
  ['1시간 늦게 시작', []],
  ['15분 늦춰 줘', []],
  ['새벽 12시', [t('00:00', false, true)]],
  ['24시', [t('00:00', false, true)]],
  ['10시30분', [t('10:30', true)]],
  ['오전 11시부터 오후 1시까지', [t('11:00'), d(120)]],
  ['밤 11시부터 새벽 2시까지', [t('23:00'), d(180)]],
  ['2시간 동안 회의', [d(120)]],
  ['1시간 15분', [d(75)]],
  ['10분 전에 알림', []],
  ['2시간마다', []],
  ['저녁 먹고 8시', [t('08:00', true)]],
];

describe('extractTime', () => {
  it.each([...SPEC, ...HOURS, ...TIME_WORDS, ...EXTRA])('%s', (text, expected) => {
    expect(run(text).map(brief)).toEqual(expected);
  });

  it('규칙을 바꾸면 따른다: 1~12시 모두 오후 → 9시 = 21:00', () => {
    expect(run('9시', { ampm_default: [{ from: 1, to: 12, ampm: 'pm' }] }).map(brief)).toEqual([t('21:00', true)]);
  });

  it('span과 reason', () => {
    const [p] = run('내일 오후 3시 회의');
    expect(p).toMatchObject({ span: [3, 8], reason: 'rule:time.marker' });
    const [q, r] = run('3시부터 5시까지');
    expect(q).toMatchObject({ span: [0, 2], reason: 'rule:time.ampm_default' });
    expect(r).toMatchObject({ span: [5, 9], reason: 'rule:time.range' });
    for (const part of [p, q, r]) expect(part?.reason).toMatch(/^rule:time\./);
  });
});

// 뜻이 둘인 시각은 times 2개로 낸다(같은 날 시각 후보 2개 → V1이 고르게 한다)
describe('뜻이 둘인 시각', () => {
  it.each([
    ['오전 12시', ['00:00', '12:00']],
    ['오전 12시 15분', ['00:15', '12:15']],
    ['3시 10분 전에 도착', ['15:10', '14:50']],
    ['오후 5시 5분 전', ['17:05', '16:55']],
    ['3시 30분 전', ['15:30', '14:30']],
    // 30분을 넘는 'M분 전'은 '되기 전'으로 쓰지 않는다
    ['3시 40분 전', ['15:40']],
    ['3시 10분', ['15:10']],
    ['오후 12시', ['12:00']],
  ] as [string, string[]][])('%s', (text, times) => {
    const parts = run(text).filter((p) => p.kind === 'time');
    expect(parts.map((p) => (p.kind === 'time' ? p.times : []))).toEqual([times]);
  });

  it('`3시 10분 전`은 시각 조각이 `전`까지 차지한다(P4의 `10분 전` 기간보다 길다)', () => {
    const [p] = run('3시 10분 전에');
    expect(p?.span).toEqual([0, 8]);
  });
});
