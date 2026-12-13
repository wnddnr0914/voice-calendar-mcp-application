import { existsSync } from 'node:fs';
import { expect, it, vi, afterEach } from 'vitest';
import { DEFAULT_RULES, type Deps, type ValidationContext, type PrepareEventInput, type TravelFixture, type Holiday } from '../../src/contracts';
import { prepareEventTool } from '../../src/tools/prepare_event';
import * as context from '../../src/tools/context';
import * as validation from '../../src/validate';
import { speak } from '../../src/speak';

afterEach(()=>vi.restoreAllMocks());
const input = {title:'민준 님과 미팅',location:'판교',start:'2026-12-15T15:00:00+09:00',utterance:'12월 15일 화요일 오후 3시'};
const prepare=(deps:Deps,p:PrepareEventInput=input)=>prepareEventTool.handler(p,deps);

it('차단되면 발급하지 않고 통과하면 한 번만 발급한다', async()=>{
  const issue=vi.fn(async()=>({token:'example',expires_in_sec:300}));
  const deps={tokens:{issue},clock:{now:()=>input.start}, rules:{get:async()=>({rules:DEFAULT_RULES})}} as unknown as Deps;
  vi.spyOn(context,'buildValidationContext').mockResolvedValue({occurrences:[]} as unknown as ValidationContext);
  vi.spyOn(validation,'validate').mockReturnValueOnce({status:'blocked',issues:[]}).mockReturnValue({status:'ok',issues:[]});
  vi.spyOn(speak,'blocked').mockReturnValue('차단');
  vi.spyOn(speak,'event').mockReturnValue('본문');
  vi.spyOn(speak,'confirm').mockReturnValue('확인');
  expect((await prepare(deps)).confirm_token).toBeUndefined();
  expect(issue).not.toHaveBeenCalled();
  const ok=await prepare(deps);
  expect(ok.event?.end).toBe('2026-12-15T16:00:00+09:00');
  expect(issue).toHaveBeenCalledWith({kind:'create',drafts:[ok.event]});
  expect(issue).toHaveBeenCalledOnce();
});

it('음력 30일 보정과 없는 윤달 제외, 묶음 식별자',async()=>{
  const deps={clock:{now:()=>input.start},rules:{get:async()=>({rules:DEFAULT_RULES})},
    lunar:{maxYear:2050,toSolar:(y:number,_m:number,d:number)=>y===2027 && d===29?'2027-12-01':null},
    tokens:{issue:async()=>({token:'test',expires_in_sec:300})}} as unknown as Deps;
  vi.spyOn(context,'buildValidationContext').mockResolvedValue({occurrences:[]} as unknown as ValidationContext);
  vi.spyOn(validation,'validate').mockReturnValue({status:'ok',issues:[]});
  vi.spyOn(speak,'lunarSeries').mockReturnValue('음력');
  vi.spyOn(speak,'confirm').mockReturnValue('확인');
  const result=await prepare(deps,{title:'기념일',utterance:'',lunar:{month:10,day:30,leap:true,years:2}});
  expect(result.data).toEqual({skipped:[2026],adjusted:[2027]});
  expect(result.events).toHaveLength(1);
  expect(result.event?.group_id).toMatch(/^[0-9a-f]{12}$/);
});

// 독립 브랜치의 스텁 대신 선행 구현이 조립된 환경에서 실행한다.
if (existsSync('test/fakes/index.ts') && existsSync('src/parse/combine.ts') && existsSync('test/validate/context.test.ts')) {
  const path='../fakes/index';
  const setup=async(opts:{holidays?:Holiday[];lunar?:Record<string,string>;travel?:TravelFixture[]}={})=>{
    const f=await import(path);
    return f.makeDeps({holidays:new f.FakeHolidays(opts.holidays),lunar:new f.FakeLunar(opts.lunar),
      travel:new f.FakeTravel(opts.travel)}) as {deps:Deps;clock:{set(now:string):void}};
  };
  it('실제 해석·검증 후 F1 토큰에 확인한 초안만 담는다',async()=>{
    const {deps}=await setup();
    const result=await prepare(deps);
    expect(result.speak).toBe('12월 15일 화요일 오후 3시부터 한 시간, 민준 님과 미팅, 장소는 판교. 등록할까요?');
    expect(result.status).toBe('needs_confirmation');
    expect(await deps.tokens.consume(result.confirm_token!)).toEqual({ok:true,action:{kind:'create',drafts:[result.event]}});
    expect(await deps.calendar.list({from:input.start,to:result.event!.end})).toHaveLength(0);
  });
  it('요일 불일치와 일요일 다음 주 해석을 차단한다',async()=>{
    const {deps,clock}=await setup();
    const mismatch=await prepare(deps,{...input,start:'2026-12-16T15:00:00+09:00',utterance:'12월 16일 화요일 오후 3시'});
    expect(mismatch.status).toBe('blocked');
    expect(mismatch.speak).toBe('16일은 수요일이에요. 16일 수요일과 15일 화요일 중 어느 날인가요?');
    clock.set('2026-12-13T09:00:00+09:00');
    const week=await prepare(deps,{...input,utterance:'다음 주 화요일 오후 3시'});
    expect(week.status).toBe('blocked');
    expect(week.issues).toContainEqual(expect.objectContaining({code:'PARSER_DISAGREE',data:{reason:'week_start'}}));
  });
  it('격주 8회와 공휴일 선택',async()=>{
    const {deps}=await setup({holidays:[{date:'2026-12-31',name:'테스트',substitute:false}]});
    const result=await prepare(deps,{...input,start:'2026-12-17T09:00:00+09:00',utterance:'',
      recurrence:{freq:'weekly',interval:2,by_weekday:['TH'],until:'2027-03-31'}});
    expect(result.speak).toContain('모두 8번');
    expect(result.speak).toContain('공휴일도 그대로 둘까요, 빼고 등록할까요?');
  });
  it('기준 일정 0·1·2개',async()=>{
    const {deps}=await setup();
    const p={title:'리허설',utterance:'',anchor:{query:'발표',offset:'-P14D',keep_time:true}};
    const base={title:'분기 발표',start:'2027-01-21T14:00:00+09:00',end:'2027-01-21T15:00:00+09:00'};
    expect((await prepare(deps,p)).issues?.[0]?.code).toBe('ANCHOR_NOT_FOUND');
    await deps.calendar.insert(base);
    expect((await prepare(deps,p)).speak).toContain("'분기 발표'가 1월 21일 목요일 오후 2시");
    await deps.calendar.insert(base);
    expect((await prepare(deps,p)).issues?.[0]?.code).toBe('ANCHOR_AMBIGUOUS');
  });
  it('음력 10건 묶음과 상한 초과 차단',async()=>{
    const lunar=Object.fromEntries(Array.from({length:25},(_,i)=>[2026+i+'-1-1',2026+i+'-02-01']));
    const {deps,clock}=await setup({lunar});
    const p={title:'생신',utterance:'',lunar:{month:1,day:1,leap:false,years:10}};
    const result=await prepare(deps,p);
    expect(result.events).toHaveLength(10);
    expect(new Set(result.events?.map(e=>e.group_id)).size).toBe(1);
    expect(await deps.tokens.consume(result.confirm_token!)).toMatchObject({ok:true,action:{drafts:result.events}});
    clock.set('2045-01-01T00:00:00+09:00');
    const blocked=await prepare(deps,p);
    expect(blocked.status).toBe('blocked');
    expect(blocked.issues?.[0]?.code).toBe('LUNAR_OUT_OF_RANGE');
  });
  it('이동 시간이 부족하면 대안을 제시한다',async()=>{
    const {deps}=await setup({travel:[{from:'본사',to:'판교',minutes:50,mode:'car'}]});
    await deps.calendar.insert({title:'회의',location:'본사',start:'2026-12-15T14:00:00+09:00',end:'2026-12-15T14:40:00+09:00'});
    const result=await prepare(deps);
    const alternatives = result.issues?.find(i => i.code === 'TRAVEL_TIGHT')?.alternatives;
    expect(alternatives).toHaveLength(2);
    expect(alternatives?.[0]).toBe('2026-12-15T15:30:00+09:00');
    expect(result.speak).toContain('그대로 등록할까요?');
  });
}
