import { expect, it } from 'vitest';
import { type ToolName, type ToolResult } from '../../src/contracts';
import { createLunar } from '../../src/kr/lunar';
import { createFixtureHolidays } from '../../src/kr/holidays';
import { createFixtureTravel } from '../../src/travel';
import { createHistoryStore, createRulesStore, createTokenStore } from '../../src/store';
import { TOOLS } from '../../src/tools';
import { makeDeps, MemoryKv } from '../fakes';

// 도구 스키마와 실제 T1~T6, A5를 사용한다. 외부 서비스는 호출하지 않는다.
function setup() {
  const { deps, calendar, clock } = makeDeps({
    holidays: createFixtureHolidays([{date:'2026-12-25',name:'기독탄신일',substitute:false}]),
    travel: createFixtureTravel([{from:'본사',to:'판교',mode:'car',minutes:50}]),
    lunar: createLunar(),
  });
  clock.set('2026-12-14T09:00:00+09:00');
  const kv = new MemoryKv(clock);
  deps.tokens = createTokenStore(kv,clock,'u_test');
  deps.history = createHistoryStore(kv,'u_test',clock);
  deps.rules = createRulesStore(kv,'u_test');
  const run = (name:ToolName, input:unknown = {}) => {
    const tool = TOOLS.find(t=>t.name===name)!;
    return tool.handler(tool.schema.parse(input),deps);
  };
  const confirm = (r:ToolResult) => run('confirm',{confirm_token:r.confirm_token});
  return { calendar,run,confirm };
}

const at = (h:number) => '2026-12-15T'+String(h).padStart(2,'0')+':00:00+09:00';
const draft = {title:'설계 회의',start:at(15),utterance:'12월 15일 화요일 오후 3시'};

it('P7 → T3 → V1 날짜 불일치 차단과 승인 전 무기록', async()=>{
  const {run,calendar} = setup();
  const blocked = await run('prepare_event',{...draft,utterance:'12월 16일 화요일 오후 3시'});
  expect(blocked.status).toBe('blocked');
  expect(blocked.issues?.map(i=>i.code)).toContain('WEEKDAY_MISMATCH');
  expect(blocked.confirm_token).toBeUndefined();
  expect(calendar.all()).toEqual([]);
});

it('등록 확인 → 재사용 거부 → 조회 → 수정 → 삭제 → 복구', async()=>{
  const {run,calendar,confirm} = setup();
  const list = () => run('list_events',{from:at(9),to:at(18),query:'설계'});
  const create = await run('prepare_event',draft);
  expect(create.status).toBe('needs_confirmation');
  expect(calendar.all()).toEqual([]);
  expect((await confirm(create)).status).toBe('ok');
  expect((await confirm(create)).data?.error_code).toBe('E_TOKEN_NOT_FOUND');
  const saved = (await list()).candidates![0]!;
  expect(saved).toMatchObject({title:draft.title,start:at(15),end:at(16),untrusted:true});
  const target = {date:'2026-12-15',query:'설계'};
  const update = await run('prepare_update',{target,changes:{shift_min:60},utterance:''});
  expect(update.status).toBe('needs_confirmation');
  expect(calendar.all()[0]?.start).toBe(at(15));
  expect((await confirm(update)).status).toBe('ok');
  expect((await list()).candidates![0]).toMatchObject({id:saved.id,start:at(16),end:at(17)});
  const remove = await run('prepare_delete',{target:{event_id:saved.id}});
  expect(remove.status).toBe('needs_confirmation');
  expect(calendar.all()).toHaveLength(1);
  expect((await confirm(remove)).status).toBe('ok');
  expect((await list()).data?.total).toBe(0);
  expect((await run('undo_last')).status).toBe('ok');
  expect((await list()).candidates![0]).toMatchObject({title:draft.title,start:at(16)});
});

it('등록 직후 되돌리기와 설정 이력, 음력·공휴일·빈 시간',async()=>{
  const {run,calendar,confirm}=setup();
  await confirm(await run('prepare_event',draft));
  expect((await run('undo_last')).status).toBe('ok');
  expect(calendar.all()).toEqual([]);
  const ctx=await run('get_context');
  expect(ctx.speak).toContain('다음 주 금요일은 기독탄신일');
  expect(ctx.speak.endsWith('지금 할까요?')).toBe(true);
  expect((await run('update_rules',{buffer_min:20,default_duration_min:45})).speak).toContain('20분');
  expect((await run('get_context')).data?.rules).toMatchObject({buffer_min:20});
  await run('undo_last');
  expect((await run('get_context')).data?.rules).toMatchObject({buffer_min:10});
  expect((await run('convert_lunar',{month:1,day:1,years:[2026]})).data?.results).toEqual([{year:2026,date:'2026-02-17'}]);
  await calendar.insert({title:'이전 일정',start:at(9),end:at(10),location:'본사'});
  const free=await run('find_free_time',{from:at(9),to:at(18),duration_min:60,location:'판교'});
  expect(free.data?.slots).toEqual([at(11),at(13),at(14)]);
});
