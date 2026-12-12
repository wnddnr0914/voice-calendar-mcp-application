import { describe, expect, it } from 'vitest';
import { CONFIRM_TOKEN_PATTERN, DEFAULT_RULES, type CalendarPort, type HistoryStore, type RulesStore, type TokenStore } from '../../../src/contracts';

const start = '2026-12-14T09:00:00+09:00';
const end = '2026-12-14T10:00:00+09:00';

/** 전용 테스트 캘린더에서 생성한 일정만 정리한다. */
export function describeCalendarContract(name: string, make: () => CalendarPort) {
  describe(name, () => {
    it('등록, 수정, 삭제, 복구', async () => {
      const c = make();
      let { id } = await c.insert({ title: '계약', start, end });
      try {
        const { before, after } = await c.update(id, { title: '변경' });
        expect(after.title).toBe('변경');
        await c.restore([before]);
        expect((await c.get(id))?.title).toBe('계약');
        await c.remove(id);
        expect(await c.get(id)).toBeNull();
        const result = await c.restore([before]);
        expect(result.restored_ids[0]).not.toBe(id);
        id = result.restored_ids[0]!;
      } finally { await c.restore([], [id]); }
    });
    it('반복 제외일과 예외 회차, 종일 우선, 취소와 복구', async () => {
      const c = make();
      const ids: string[] = [];
      const q = { from: start, to: '2026-12-18T00:00:00+09:00', query: '계약' };
      try {
        const master = await c.insert({ title: '계약', start, end,
          rrule: ['RRULE:FREQ=DAILY;COUNT=3','EXDATE;TZID=Asia/Seoul:20261215T090000'] });
        ids.push(master.id);
        const day = await c.insert({ title: '계약', all_day: true, start: '2026-12-15T00:00:00+09:00', end: '2026-12-16T00:00:00+09:00' });
        ids.push(day.id);
        const events = await c.list(q);
        expect(events.map(e => e.start)).toEqual([day.start, start, '2026-12-16T09:00:00+09:00']);
        const first = events[1]!;
        expect(first.recurring_event_id).toBe(master.id);
        await c.update(first.id, { title: '계약 예외' });
        expect((await c.get(first.id))?.title).toBe('계약 예외');
        await c.remove(first.id);
        expect(await c.list(q)).toHaveLength(2);
        await c.restore([first]);
        expect((await c.get(first.id))?.title).toBe('계약');
      } finally { await c.restore([], ids); }
    });
  });
}

/** 확인 토큰의 외부 계약을 검사한다. */
export function describeTokenStoreContract(name: string, make: () => TokenStore) {
  it(name + ' 단일 소비', async () => {
    const store = make();
    const action = { kind: 'delete', target_id: '1', scope: 'this' } as const;
    const result = await store.issue(action);
    expect(result.token).toMatch(CONFIRM_TOKEN_PATTERN);
    expect(result.expires_in_sec).toBe(300);
    expect(await store.consume(result.token)).toEqual({ ok: true, action });
    expect(await store.consume(result.token)).toEqual({ ok: false, reason: 'not_found' });
  });
}

/** 전달한 기준 시각으로 이력의 최신순과 한도를 검사한다. */
export function describeHistoryStoreContract(name: string, make: () => HistoryStore, at = start) {
  it(name + ' 최근 20건', async () => {
    const store = make();
    for (let i = 0; i < 21; i++) await store.push({ id: String(i), at, kind: 'create', summary: '예시' });
    expect((await store.peekLast())?.id).toBe('20');
    for (let i = 20; i > 0; i--) expect((await store.popLast())?.id).toBe(String(i));
    expect(await store.popLast()).toBeNull();
  });
}

/** 규칙 저장과 변경 전 값, 명시한 키를 검사한다. */
export function describeRulesStoreContract(name: string, make: () => RulesStore) {
  it(name + ' 규칙', async () => {
    const store = make();
    expect(await store.get()).toEqual({ configured: false, rules: DEFAULT_RULES, explicit: [] });
    expect(await store.patch({ buffer_min: 30 })).toEqual({ changed: ['buffer_min'], before: { buffer_min: 10 } });
    expect((await store.patch({ buffer_min: 30 })).changed).toEqual([]);
    expect(await store.get()).toMatchObject({ configured: true, explicit: ['buffer_min'], rules: { buffer_min: 30 } });
  });
}
