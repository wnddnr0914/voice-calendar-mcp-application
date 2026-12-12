import { expect, it } from 'vitest';
import { describeCalendarContract, describeHistoryStoreContract, describeRulesStoreContract,
  describeTokenStoreContract, makeDeps, MemoryKv, FakeTravel, FakeLunar, FakeHolidays } from './index';

describeCalendarContract('MemoryCalendar', () => makeDeps().calendar);
describeHistoryStoreContract('MemoryHistory', () => makeDeps().history, makeDeps().clock.now());
describeRulesStoreContract('MemoryRules', () => makeDeps().rules);
describeTokenStoreContract('MemoryTokens', () => makeDeps().tokens);

it('기준 시각에 따른 만료', async () => {
  const { tokens, clock, history } = makeDeps();
  const kv = new MemoryKv(clock);
  await kv.put('x', 'y', { expirationTtl: 60 });
  const { token } = await tokens.issue({ kind: 'create', drafts: [] });
  await history.push({ kind: 'create', at: clock.now(), id: '1', summary: '' });
  clock.advance(6);
  expect(await kv.get('x')).toBeNull();
  expect(await tokens.consume(token)).toEqual({ ok: false, reason: 'expired' });
  clock.advance(31 * 1440);
  expect(await history.peekLast()).toBeNull();
});
it('외부 포트 대체', async () => {
  const { deps } = makeDeps({ holidays: new FakeHolidays([], { failed: true }),
    lunar: new FakeLunar({ '2027-1-1': '2027-02-07' }),
    travel: new FakeTravel([{ from: 'a', to: 'b', mode: 'car', minutes: 20 }]) });
  expect((await deps.holidays.between('2027-01-01','2027-01-02')).failed).toBe(true);
  expect(deps.lunar.toLunar('2027-02-07')?.month).toBe(1);
  expect(await deps.travel.estimate('a','b','car')).toMatchObject({ minutes: 20 });
});
