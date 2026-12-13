import { existsSync } from 'node:fs';
import { expect,it,vi,afterEach } from 'vitest';
import { prepareUpdateTool } from '../../src/tools/prepare_update';
import { prepareDeleteTool } from '../../src/tools/prepare_delete';
import type { Deps,ValidationContext } from '../../src/contracts';
import * as context from '../../src/tools/context';
import * as validation from '../../src/validate';
import { speak } from '../../src/speak';

const at=(h:number)=>'2026-12-17T'+h+':00:00+09:00';
const event={id:'x',title:'주간 회의',start:at(10),end:at(11)};
const input={target:{event_id:'x'},changes:{shift_min:60},utterance:''};
afterEach(()=>vi.restoreAllMocks());
it('한 시간 이동을 절대 시각으로 저장하며 캘린더는 쓰지 않는다',async()=>{
  const issue=vi.fn(async()=>({token:'example',expires_in_sec:300}));
  const deps={calendar:{get:async()=>event},tokens:{issue}} as unknown as Deps;
  vi.spyOn(context,'buildValidationContext').mockResolvedValue({} as ValidationContext);
  vi.spyOn(validation,'validate').mockReturnValue({status:'ok',issues:[]});
  vi.spyOn(speak,'change').mockReturnValue('회의');
  vi.spyOn(speak,'confirm').mockReturnValue('바꿀까요?');
  expect((await prepareUpdateTool.handler(input,deps)).status).toBe('needs_confirmation');
  expect(issue).toHaveBeenCalledWith({kind:'update',target_id:'x',scope:'this',changes:{start:at(11),end:at(12)}});
});
if (existsSync('test/fakes/index.ts') && existsSync('test/validate/target.test.ts') && existsSync('test/tools/context.test.ts')) {
  it('실제 검증 규칙과 메모리 캘린더로 검색·충돌·과거·반복 범위 검사',async()=>{
    const path='../fakes/index';
    const {deps}:{deps:Deps}=(await import(path)).makeDeps();
    const {id}=await deps.calendar.insert({title:event.title,start:event.start,end:event.end});
    await deps.calendar.insert({title:'예산 검토 회의',start:at(15),end:at(16)});
    const target={date:'2026-12-17',query:'회의'};
    const choose=await prepareUpdateTool.handler({...input,target},deps);
    expect(choose.status).toBe('needs_choice');
    expect(choose.candidates).toHaveLength(2);
    expect(choose.confirm_token).toBeUndefined();
    const shift=(shift_min:number)=>prepareUpdateTool.handler({...input,target:{event_id:id},changes:{shift_min}},deps);
    const normal=await shift(60);
    expect(normal.speak).toContain('주간 회의를 오전 11시로');
    expect(normal.event?.end).toBe(at(12));
    const conflict=await shift(300);
    expect(conflict.issues?.some(i=>i.code==='CONFLICT')).toBe(true);
    expect(conflict.confirm_token).toBeTruthy();
    const past=await shift(-10080);
    expect(past.status).toBe('blocked');
    expect(past.issues?.some(i=>i.code==='PAST_TIME')).toBe(true);
    const missing=await prepareDeleteTool.handler({target:{event_id:'missing'}},deps);
    expect(missing.issues?.[0]?.code).toBe('TARGET_NOT_FOUND');
    await deps.calendar.insert({title:'반복',start:at(13),end:at(14),rrule:['RRULE:FREQ=DAILY;COUNT=2']});
    const [occurrence]=await deps.calendar.list({from:at(13),to:at(14)});
    const ref={event_id:occurrence!.id};
    expect((await prepareDeleteTool.handler({target:ref},deps)).issues?.[0]?.code).toBe('RECURRENCE_SCOPE');
    const all=await prepareDeleteTool.handler({target:ref,scope:'all'},deps);
    expect(all.speak).toContain('반복 일정 전체를');
    expect(all.speak).toContain('지울까요?');
  });
}
