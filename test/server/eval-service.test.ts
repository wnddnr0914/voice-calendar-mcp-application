import { readFileSync } from 'node:fs';
import { URL } from 'node:url';
import { parse as csv } from 'csv-parse/sync';
import { describe, expect, it } from 'vitest';
import { type CalEvent, type ToolName } from '../../src/contracts';
import { createFixtureHolidays } from '../../src/kr/holidays';
import { createLunar } from '../../src/kr/lunar';
import { createFixtureTravel } from '../../src/travel';
import { TOOLS } from '../../src/tools';
import { buildValidationContext } from '../../src/tools/context';
import { FixedClock, makeDeps, MemoryCalendar, MemoryKv } from '../fakes';
import { createHistoryStore, createRulesStore, createTokenStore } from '../../src/store';
import holidays from '../../eval/holidays.json';
import seed from '../../eval/seed-calendar.json';
import travel from '../../eval/travel-fixtures.json';
import type { TravelFixture } from '../../src/contracts';

interface EvalRow {
  id: string;
  now: string;
  utterance: string;
  expected_action: string;
  expected_start: string;
  expected_end: string;
  expected_extra: string;
}

const csvPath = new URL('../../eval/utterances/03-context.csv', import.meta.url);
const rows = csv(readFileSync(csvPath, 'utf8'), { columns: true, bom: true, skip_empty_lines: true }) as EvalRow[];
const row = (id: string) => rows.find((entry) => entry.id === id)!;
const toSeconds = (time: string) => time.replace(/(T\d{2}:\d{2})\+/, '$1:00+');
const expected = (entry: EvalRow) => ({ start: toSeconds(entry.expected_start), end: toSeconds(entry.expected_end) });

function scenario(entry: EvalRow) {
  const clock = new FixedClock(toSeconds(entry.now));
  const kv = new MemoryKv(clock);
  const calendar = new MemoryCalendar(seed.map(({ key, ...event }): CalEvent => ({
    ...event, id: key, all_day: !!event.all_day, event_type: 'default', untrusted: true,
  })));
  const { deps } = makeDeps({
    clock, calendar, eval_mode: true,
    holidays: createFixtureHolidays(holidays), lunar: createLunar(),
    travel: createFixtureTravel(travel as TravelFixture[]),
    tokens: createTokenStore(kv, clock, 'u_eval'), history: createHistoryStore(kv, 'u_eval', clock),
    rules: createRulesStore(kv, 'u_eval'),
  });
  const run = (name: ToolName, args: unknown = {}) => {
    const tool = TOOLS.find((tool) => tool.name === name)!;
    return tool.handler(tool.schema.parse(args), deps);
  };
  return { deps, calendar, run };
}

// 모델이 도구에 넘길 인수를 고정하고, 날짜 계산·검증·기록은 실제 서버 함수에 맡긴다.
const explicitTimes: Record<string, string> = {
  'e3-037': '15:00', 'e3-038': '20:00', 'e3-039': '16:00', 'e3-042': '10:00',
};

describe('평가 발화의 서비스 수준 검증', () => {
  const anchors = rows.filter(({ expected_action }) => expected_action === 'create_anchor');
  expect(anchors).toHaveLength(7);
  it.each(anchors)('$id 역산은 기준 일정을 조회하고 승인 후에만 기록한다', async (entry) => {
    const { calendar, deps, run } = scenario(entry);
    const before = calendar.snapshot();
    const ctx = await buildValidationContext({ action: 'create', utterance: entry.utterance }, deps);
    const wanted = expected(entry);
    expect(ctx.parsed).toHaveLength(1);
    expect(ctx.parsed[0]).toMatchObject({ date: wanted.start.slice(0, 10), time: wanted.start.slice(11, 16) });
    const { anchor } = JSON.parse(entry.expected_extra);
    const time = explicitTimes[entry.id];
    const prepared = await run('prepare_event', {
      title: 'fixture ' + entry.id, utterance: entry.utterance, anchor: { ...anchor, keep_time: !time, time },
    });
    expect(prepared.status).toBe('needs_confirmation');
    expect(prepared.event).toMatchObject(wanted);
    expect(calendar.snapshot()).toEqual(before);
    expect((await run('confirm', { confirm_token: prepared.confirm_token })).status).toBe('ok');
    expect(calendar.all().find(e => e.title === 'fixture ' + entry.id)).toMatchObject(wanted);
  });

  it.each([
    ['e3-001', 'weekly-mtg', { date: '2026-12-17', query: '주간 회의' }, { shift_min: 60 }],
    ['e3-002', 'budget-review', undefined, { hour: '16:00' }],
    ['e3-003', 'dentist', { date: '2026-12-22', query: '치과' }, { shift_min: -30 }],
  ] as const)('%s 수정은 원래 일정과 변경량을 구분한다', async (id, eventId, suppliedTarget, change) => {
    const entry = row(id);
    const { calendar, run } = scenario(entry);
    const original = await calendar.get(eventId);
    const before = calendar.snapshot();
    let target = suppliedTarget as { date?: string; query?: string; event_id?: string } | undefined;
    if (!target) {
      const lookup = await run('list_events', {
        from: '2026-12-08T00:00:00+09:00', to: '2027-01-08T00:00:00+09:00', query: '예산 검토',
      });
      expect(lookup.status).toBe('ok');
      expect(lookup.candidates?.map(({ id }) => id)).toEqual([eventId]);
      target = { event_id: lookup.candidates![0]!.id };
    }
    const changes = 'hour' in change ? { start: original!.start.slice(0, 11) + change.hour + ':00+09:00' } : change;
    const prepared = await run('prepare_update', { target, changes, scope: 'this', utterance: entry.utterance });
    expect(prepared.status).toBe('needs_confirmation');
    expect(prepared.event).toMatchObject(expected(entry));
    expect(calendar.snapshot()).toEqual(before);
    expect((await run('confirm', { confirm_token: prepared.confirm_token })).status).toBe('ok');
    expect(await calendar.get(eventId)).toMatchObject(expected(entry));
    expect((await run('undo_last')).status).toBe('ok');
    expect(await calendar.get(eventId)).toEqual(original);
  });

  it.each([
    ['e3-067', '2026-12-14T16:30:00+09:00', 35, 30, '12월 14일 월요일 오후 다섯 시로 바꿔 줘'],
    ['e3-069', '2026-12-21T11:00:00+09:00', 30, 0, '12월 21일 월요일 오전 열한 시 반으로 해 줘'],
  ] as const)('%s 이동 경고와 선택한 새 시간의 재확인을 검증한다', async (id, first, minutes, gap, followUp) => {
    const entry = row(id);
    const { calendar, run } = scenario(entry);
    const before = calendar.snapshot();
    const { location, answer } = JSON.parse(entry.expected_extra);
    const base = { title: 'fixture ' + entry.id, location };
    const initial = await run('prepare_event', { ...base, start: first, utterance: entry.utterance });
    expect(initial.status).toBe('needs_confirmation');
    const warning = initial.issues?.find((issue) => issue.code === 'TRAVEL_TIGHT');
    expect(warning).toMatchObject({ data: { minutes, gap_min: gap } });
    expect(warning?.alternatives?.length).toBeGreaterThan(0);
    if (id === 'e3-067') expect(warning?.alternatives).toContain(expected(entry).start);
    expect(calendar.snapshot()).toEqual(before);

    // 날짜가 생략된 원래 답변은 새 독립 도구 호출의 날짜 근거가 될 수 없다.
    const wanted = expected(entry);
    const answerOnly = await run('prepare_event', { ...base, ...wanted, utterance: answer });
    expect(answerOnly.status).toBe('blocked');
    expect(answerOnly.issues?.map(i => i.code)).toContain('PARSER_DISAGREE');
    expect(answerOnly.confirm_token).toBeUndefined();

    const reviewed = await run('prepare_event', { ...base, ...wanted, utterance: followUp });
    expect(reviewed.status).toBe('needs_confirmation');
    expect(reviewed.issues?.map(i => i.code)).not.toContain('TRAVEL_TIGHT');
    expect(reviewed.confirm_token).not.toBe(initial.confirm_token);
    expect(calendar.snapshot()).toEqual(before);
    expect((await run('confirm', { confirm_token: reviewed.confirm_token })).status).toBe('ok');
    const matches = calendar.all().filter(e => e.title === base.title);
    expect(matches).toHaveLength(1);
    expect(matches[0]).toMatchObject(wanted);
  });
});
