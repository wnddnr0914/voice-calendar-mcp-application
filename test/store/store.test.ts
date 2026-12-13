import { expect, it } from 'vitest';
import { CONFIRM_TOKEN_PATTERN, DEFAULT_RULES, type KvStore, type PendingAction } from '../../src/contracts';
import { createHistoryStore, createRulesStore, createTokenStore } from '../../src/store';

function setup() {
  const data = new Map<string, string>();
  const ttl = new Map<string, number | undefined>();
  const kv: KvStore = {
    async get(key) { return data.get(key) ?? null; },
    async delete(key) { data.delete(key); },
    async put(key, value, options) { data.set(key, value); ttl.set(key, options?.expirationTtl); },
  };
  let at = '2026-12-01T12:00:00+09:00';
  const clock = { now: () => at };
  return {
    data, ttl, advance: (time: string) => { at = time; },
    tokens: (id = 'u') => createTokenStore(kv, clock, id),
    history: createHistoryStore(kv, 'u', clock), rules: createRulesStore(kv, 'u'),
    entry: (id: string) => ({ id, at, kind: 'create' as const, summary: 'test' }),
  };
}

const action: PendingAction = {
  kind: 'update', target_id: 'a', scope: 'this', changes: { title: '예시', all_day: true },
};

it('확인 토큰 형식, TTL 및 한 번만 소비', async () => {
  const { tokens, ttl } = setup();
  const { token, expires_in_sec } = await tokens().issue(action);
  expect(token).toMatch(CONFIRM_TOKEN_PATTERN);
  expect(expires_in_sec).toBe(300);
  expect(ttl.get('tok:' + token)).toBe(300);
  expect(await tokens().consume(token)).toEqual({ ok: true, action });
  expect(await tokens().consume(token)).toEqual({ ok: false, reason: 'not_found' });
});

it('300초가 되면 KV에 남은 값도 만료 처리한다', async () => {
  const { tokens, advance } = setup();
  const { token } = await tokens().issue(action);
  advance('2026-12-01T12:05:00+09:00');
  expect(await tokens().consume(token)).toEqual({ ok: false, reason: 'expired' });
});

it('다른 사용자가 소비를 요청해도 발급받은 사용자의 토큰을 보존한다', async () => {
  const { tokens } = setup();
  const { token } = await tokens().issue(action);
  expect(await tokens('other').consume(token)).toEqual({ ok: false, reason: 'tampered' });
  expect(await tokens().consume(token)).toEqual({ ok: true, action });
});

it('중첩 키 순서와 undefined는 해시에 영향을 주지 않고 내용 변조는 거절한다', async () => {
  const { tokens, data } = setup();
  const first = await tokens().issue(action);
  const second = await tokens().issue({ scope: 'this', changes: { location: undefined, all_day: true, title: '예시' },
    target_id: 'a', kind: 'update' });
  expect(first.token).not.toBe(second.token);
  const key = 'tok:' + first.token;
  const record = JSON.parse(data.get(key)!);
  expect(record.hash).toMatch(/^[0-9a-f]{64}$/);
  expect(record.hash).toBe(JSON.parse(data.get('tok:' + second.token)!).hash);
  record.action.changes.title = '변조';
  data.set(key, JSON.stringify(record));
  expect(await tokens().consume(first.token)).toEqual({ ok: false, reason: 'tampered' });
});

it('최근 20건, 조회 후 최신 순서로 꺼내기', async () => {
  const { history, entry, ttl, data } = setup();
  for (let i = 1; i <= 21; i++) await history.push(entry(String(i)));
  expect(ttl.get('hist:u')).toBe(30 * 86400);
  expect(JSON.parse(data.get('hist:u')!)).toHaveLength(20);
  expect(await history.peekLast()).toEqual(entry('21'));
  for (let i = 21; i >= 2; i--) expect(await history.popLast()).toEqual(entry(String(i)));
  expect(await history.popLast()).toBeNull();
});

it('31일 지난 이력을 제거한다', async () => {
  const { history, entry, advance, data } = setup();
  await history.push(entry('old'));
  advance('2027-01-01T12:00:00+09:00');
  expect(await history.peekLast()).toBeNull();
  await history.push(entry('new'));
  expect(JSON.parse(data.get('hist:u')!)).toEqual([entry('new')]);
});

it('기본값은 깊은 복사이며 부분 저장값에도 새 기본 키를 합친다', async () => {
  const { rules, data } = setup();
  const initial = await rules.get();
  expect(initial).toEqual({ rules: DEFAULT_RULES, configured: false, explicit: [] });
  initial.rules.lunch.start = '11:00';
  data.set('rules:u', JSON.stringify({ rules: { buffer_min: 20 } }));
  expect((await rules.get()).rules).toEqual({ ...DEFAULT_RULES, buffer_min: 20 });
  expect(DEFAULT_RULES.lunch.start).toBe('12:00');
});

it('변경 전 값과 사용자가 명시한 키는 구분하고 중복 없이 누적한다', async () => {
  const { rules } = setup();
  expect(await rules.patch({ buffer_min: 15, travel: { check: true, mode: 'car' } }))
    .toEqual({ changed: ['buffer_min'], before: { buffer_min: 10 } });
  expect(await rules.patch({ buffer_min: 15, week_start: 'monday' })).toEqual({ changed: [], before: {} });
  expect(await rules.get()).toMatchObject({
    rules: { buffer_min: 15 }, configured: true, explicit: ['buffer_min', 'travel', 'week_start'],
  });
});
