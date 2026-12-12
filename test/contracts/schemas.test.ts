// C0 계약 테스트: 기획서 예시가 스키마를 통과하고, 잘못된 입력은 거부되는지 확인한다
import { describe, expect, it } from 'vitest';
import {
  ConfirmInput,
  DEFAULT_RULES,
  ISSUE_CODES,
  ISSUE_OWNER,
  ISSUE_SEVERITY,
  PrepareEventInput,
  PrepareUpdateInput,
  RulesPatchSchema,
  RulesSchema,
  TOOL_NAMES,
} from '../../src/contracts';

describe('규칙 스키마', () => {
  it('기본 규칙은 유효하다', () => {
    expect(RulesSchema.safeParse(DEFAULT_RULES).success).toBe(true);
  });
  it('부분 변경은 최상위 키 일부만 받는다', () => {
    expect(RulesPatchSchema.safeParse({ buffer_min: 10 }).success).toBe(true);
    expect(RulesPatchSchema.safeParse({}).success).toBe(false);
    expect(RulesPatchSchema.safeParse({ timezone: 'Asia/Seoul' }).success).toBe(false);
    expect(RulesPatchSchema.safeParse({ unknown_key: 1 }).success).toBe(false);
  });
  it('근무 종료가 시작보다 이르면 거부한다', () => {
    expect(RulesPatchSchema.safeParse({ work_hours: { start: '18:00', end: '09:00' } }).success).toBe(false);
  });
});

describe('prepare_event 입력', () => {
  it('기획서 단건 예시', () => {
    const r = PrepareEventInput.safeParse({
      title: '민준 님과 미팅',
      start: '2026-12-15T15:00:00+09:00',
      duration_min: 60,
      location: '판교',
      utterance: '다음 주 화요일 세 시',
    });
    expect(r.success).toBe(true);
  });
  it('기획서 반복 예시', () => {
    const r = PrepareEventInput.safeParse({
      title: '스탠드업',
      start: '2026-12-17T09:00:00+09:00',
      duration_min: 15,
      recurrence: { freq: 'weekly', interval: 2, by_weekday: ['TH'], until: '2027-03-31' },
      utterance: '격주 목요일 아침 아홉 시, 3월까지',
    });
    expect(r.success).toBe(true);
  });
  it('기획서 역산 예시', () => {
    const r = PrepareEventInput.safeParse({
      title: '발표 리허설',
      anchor: { query: '발표', offset: '-P14D', keep_time: true },
      duration_min: 60,
      utterance: '발표 2주 전에',
    });
    expect(r.success).toBe(true);
  });
  it('음력 기념일', () => {
    const r = PrepareEventInput.safeParse({
      title: '엄마 생신',
      lunar: { month: 3, day: 15, leap: false, years: 10 },
      utterance: '음력 3월 15일',
    });
    expect(r.success).toBe(true);
  });
  it('start·anchor·lunar 중 정확히 하나', () => {
    expect(PrepareEventInput.safeParse({ title: 'x', utterance: '' }).success).toBe(false);
    expect(
      PrepareEventInput.safeParse({
        title: 'x',
        start: '2026-12-15T15:00:00+09:00',
        anchor: { query: '발표', offset: '-P14D', keep_time: true },
        utterance: '',
      }).success,
    ).toBe(false);
  });
  it('오프셋 없는 시각은 거부한다', () => {
    expect(PrepareEventInput.safeParse({ title: 'x', start: '2026-12-15T15:00:00', utterance: '' }).success).toBe(false);
  });
  it('weekly는 by_weekday가 필요하다', () => {
    const r = PrepareEventInput.safeParse({
      title: 'x',
      start: '2026-12-17T09:00:00+09:00',
      recurrence: { freq: 'weekly' },
      utterance: '',
    });
    expect(r.success).toBe(false);
  });
});

describe('prepare_update 입력', () => {
  it('한 시간 뒤로 미루기', () => {
    const r = PrepareUpdateInput.safeParse({
      target: { query: '회의', date: '2026-12-17' },
      changes: { shift_min: 60 },
      utterance: '목요일 회의 한 시간 뒤로',
    });
    expect(r.success).toBe(true);
  });
  it('대상은 event_id 또는 date가 필요하다', () => {
    const r = PrepareUpdateInput.safeParse({ target: { query: '회의' }, changes: { shift_min: 60 }, utterance: '' });
    expect(r.success).toBe(false);
  });
});

describe('확인 토큰 형식', () => {
  it('ct_ + 22자 base64url', () => {
    expect(ConfirmInput.safeParse({ confirm_token: 'ct_' + 'a'.repeat(22) }).success).toBe(true);
    expect(ConfirmInput.safeParse({ confirm_token: 'ct_7Qk2' }).success).toBe(false);
  });
});

describe('이슈 코드 표', () => {
  it('24개이고 모두 severity와 담당 WP가 있다', () => {
    expect(ISSUE_CODES).toHaveLength(24);
    for (const code of ISSUE_CODES) {
      expect(ISSUE_SEVERITY[code]).toBeDefined();
      expect(ISSUE_OWNER[code]).toBeDefined();
    }
    expect(ISSUE_CODES.filter((c) => ISSUE_SEVERITY[c] === 'block')).toHaveLength(10);
    expect(ISSUE_CODES.filter((c) => ISSUE_SEVERITY[c] === 'warn')).toHaveLength(13);
  });
  it('도구는 10개', () => {
    expect(TOOL_NAMES).toHaveLength(10);
  });
});
