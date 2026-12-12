// C0 검증 실행기 테스트: 집계·중복 제거·severity 고정·정렬
import { describe, expect, it } from 'vitest';
import { DEFAULT_RULES, type Rule, type ValidationContext } from '../../src/contracts';
import { runRules } from '../../src/validate';

const ctx: ValidationContext = {
  action: 'create',
  now: '2026-12-12T09:00:00+09:00',
  rules: { ...DEFAULT_RULES },
  explicit: [],
  occurrences: [{ start: '2026-12-15T15:00:00+09:00', end: '2026-12-15T16:00:00+09:00' }],
  occurrences_truncated: false,
  parsed: [],
  day_events: [],
  holidays: [],
  holidays_failed: false,
  travel: {},
};

describe('runRules', () => {
  it('규칙이 없으면 ok', () => {
    expect(runRules([], ctx)).toEqual({ status: 'ok', issues: [] });
  });
  it('경고만 있으면 warn', () => {
    const r: Rule = () => [{ code: 'HOLIDAY', severity: 'warn', detail: '성탄절' }];
    expect(runRules([r], ctx).status).toBe('warn');
  });
  it('차단이 하나라도 있으면 blocked, 순서는 ISSUE_CODES 순', () => {
    const warn: Rule = () => [{ code: 'CONFLICT', severity: 'warn', detail: '' }];
    const block: Rule = () => [{ code: 'PAST_TIME', severity: 'block', detail: '' }];
    const res = runRules([warn, block], ctx);
    expect(res.status).toBe('blocked');
    expect(res.issues.map((i) => i.code)).toEqual(['PAST_TIME', 'CONFLICT']);
  });
  it('같은 코드는 하나만, severity는 표 값으로 덮어쓴다', () => {
    const r: Rule = () => [
      { code: 'HOLIDAY', severity: 'block', detail: 'a' },
      { code: 'HOLIDAY', severity: 'warn', detail: 'b' },
    ];
    const res = runRules([r], ctx);
    expect(res.issues).toHaveLength(1);
    expect(res.issues[0]).toMatchObject({ code: 'HOLIDAY', severity: 'warn', detail: 'a' });
    expect(res.status).toBe('warn');
  });
  it('info는 상태에 영향이 없다', () => {
    const r: Rule = () => [{ code: 'TRAVEL_UNKNOWN', severity: 'info', detail: '' }];
    expect(runRules([r], ctx).status).toBe('ok');
  });
});
