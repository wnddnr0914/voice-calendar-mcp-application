import { it, expect, vi } from 'vitest';
import { buildValidationContext as build, findAnchorMatches, resolveAnchorStart } from '../../src/tools/context';
import { DEFAULT_RULES, type CalEvent, type Deps, type Candidate } from '../../src/contracts';

const { parse, expand } = vi.hoisted(()=>({parse:vi.fn<()=>Candidate[]>(()=>[]),expand:vi.fn()}));
vi.mock('../../src/parse',()=>({parse}));
vi.mock('../../src/recur',()=>({recur:{expand,count:()=>null}}));
const at=(h:number)=>'2026-12-15T'+String(h).padStart(2,'0')+':00:00+09:00';
const event=(h:number,location:string):CalEvent=>({id:String(h),title:location,start:at(h),end:at(h+1),all_day:false,event_type:'default',untrusted:true,location});
const proposed=event(14,'판교');
function setup(events:CalEvent[],check=true) {
  const list=vi.fn(async()=>events);
  const between=vi.fn(async()=>({holidays:[],failed:false}));
  const estimate=vi.fn(async()=>({ok:true,minutes:20}));
  const deps={clock:{now:()=>at(9)},calendar:{list},holidays:{between},travel:{estimate},lunar:{maxYear:2050},
    rules:{get:async()=>({rules:{...DEFAULT_RULES,aliases:{피티:'발표'},travel:{mode:'car',check}},explicit:[]})}} as unknown as Deps;
  return {deps,list,between,estimate};
}
it('첫 회차 양쪽 이동과 조회 상한, 대상 시리즈 제외',async()=>{
  const target={...proposed,recurring_event_id:'series'};
  const {deps,list,between,estimate}=setup([event(12,'본사'),target,{...target,id:'other'},event(16,'강남'),event(9,'집')]);
  const ctx=await build({action:'update',proposed,target_matches:[target],exclude_event_id:target.id},deps);
  expect(ctx.day_events.map(e=>e.id)).toEqual(['12','16','9']);
  expect(ctx.travel.before).toMatchObject({gap_min:60,neighbor_id:'12'});
  expect(estimate.mock.calls).toEqual([['본사','판교','car'],['판교','강남','car']]);
  expect(list).toHaveBeenCalledOnce();
  expect(between.mock.calls).toEqual([['2026-12-15','2026-12-15']]);
});
it('이동 불필요, 종일 및 부재중 제외',async()=>{
  for(const [place,check] of [['판 교',true],['',true],['강남',false]] as const) {
    const {deps,estimate}=setup([event(12,place),{...event(16,'집'),all_day:true},{...event(17,'본사'),event_type:'outOfOffice'}],check);
    await build({action:'create',proposed},deps);
    expect(estimate).not.toHaveBeenCalled();
  }
});
it('12회 전개와 31일 창, 후보 날짜',async()=>{
  const {deps,list}=setup([]);
  const starts=Array.from({length:12},(_,i)=>new Date(Date.UTC(2026,11,15+i*7,14)).toISOString().slice(0,19)+'+09:00');
  expand.mockReturnValue(starts);
  const recurrence={freq:'weekly' as const,by_weekday:['TU' as const]};
  parse.mockReturnValueOnce([{date:'2026-12-15',time:'14:00',recurrence,ampm_assumed:false,confidence:1,reason:'test'}]);
  const ctx=await build({action:'create',proposed:{...proposed,recurrence},utterance:'매주 화요일'},deps);
  expect(ctx.occurrences_truncated).toBe(true);
  expect(ctx.occurrences).toHaveLength(12);
  expect(ctx.occurrences[0]?.end).toBe(at(15));
  expect(ctx.parsed[0]?.occurrence_dates).toEqual(ctx.model_occurrence_dates);
  expect(list).toHaveBeenCalledTimes(3);
});
it('별칭과 역산, 고정 시각 및 일반 후보 보존',async()=>{
  const anchor=event(14,'분기 발 표');
  const {deps}=setup([anchor]);
  expect(await findAnchorMatches('피 티',deps)).toEqual([anchor]);
  expect(resolveAnchorStart(anchor,{query:'발표',offset:'-P1W',keep_time:false,time:'09:30'})).toBe('2026-12-08T09:30:00+09:00');
  const plain={date:'2026-12-15',ampm_assumed:false,confidence:1,reason:'test'};
  parse.mockReturnValueOnce([plain,{...plain,date:undefined,anchor:{query:'발표',offset:'-PT90M'}}]);
  const ctx=await build({action:'create',utterance:'발표 90분 전'},deps);
  expect(ctx.parsed[0]).toEqual(plain);
  expect(ctx.parsed[1]).toMatchObject({date:'2026-12-15',time:'12:30'});
});

it('날짜 없는 수정 시각은 유일하게 선택된 일정 날짜로 다시 해석한다', async () => {
  const {deps} = setup([]);
  const implicit = {date:'2026-12-16', time:'16:00', ampm_assumed:false, confidence:1, reason:'rule:combine.implicit_date'};
  const resolved = {...implicit, date:'2026-12-15', reason:'rule:absolute.month_day'};
  parse.mockReturnValueOnce([implicit]).mockReturnValueOnce([resolved]);
  const ctx = await build({action:'update', target_matches:[event(13,'판교')], utterance:'오후 4시'}, deps);
  expect(parse).toHaveBeenLastCalledWith('2026년 12월 15일 오후 4시', expect.any(Object));
  expect(ctx.parsed).toEqual([resolved]);
});

it('P7이 날짜 없는 이동을 빈 후보로 보내도 대상 날짜의 시각을 검증한다', async () => {
  const {deps} = setup([]);
  const resolved = {date:'2026-12-15', time:'16:00', ampm_assumed:false, confidence:1, reason:'rule:absolute.month_day'};
  parse.mockReturnValueOnce([]).mockReturnValueOnce([resolved]);
  const ctx = await build({action:'update', target_matches:[event(13,'판교')], utterance:'오후 네 시로 옮겨 줘'}, deps);
  expect(ctx.parsed).toEqual([resolved]);
});
