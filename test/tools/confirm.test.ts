import { ToolFailure } from '../../src/contracts';
import { existsSync } from 'node:fs';
import { expect, it, vi } from 'vitest';
import { confirmTool } from '../../src/tools/confirm';
import { undoLastTool } from '../../src/tools/undo_last';
import type { Deps, PendingAction, CalendarPort, CalEvent } from '../../src/contracts';

vi.mock('../../src/speak',()=>({ speak:{ done:()=> '완료', error:(v:string)=>v, undone:()=> '복구' } }));
const run = (deps:Deps,token='test') => confirmTool.handler({confirm_token:token},deps);
const draft = { title:'테스트',start:'2026-12-14T09:00:00+09:00',end:'2026-12-14T10:00:00+09:00' };

it.each(['not_found','expired','tampered'])('토큰 오류 %s',async reason=>{
  const result = await run({tokens:{consume:async()=>({ok:false,reason})}} as unknown as Deps);
  expect(result.data?.error_code).toBe('E_TOKEN_'+reason.toUpperCase());
});
it('5번째 등록 실패 시 앞서 만든 4개를 제거한다',async()=>{
  const ids = new Set<number>();
  const restore = vi.fn(async (_:unknown,keys:string[])=>keys.forEach(k=>ids.delete(Number(k))));
  const deps = {clock:{now:()=>draft.start}, tokens:{consume:async()=>({ok:true,action:{kind:'create',drafts:Array(10).fill(draft)}})},
    calendar:{restore,insert:async()=>{if(ids.size===4) throw Error(); ids.add(ids.size+1);return {id:String(ids.size)};}}};
  expect((await run(deps as unknown as Deps)).data?.error_code).toBe('E_CALENDAR');
  expect(restore).toHaveBeenCalledOnce();
  expect(ids.size).toBe(0);
});

// 독립 브랜치에는 F1과 R1이 없다. 두 구현을 함께 놓으면 동일한 계약으로 왕복을 검증한다.
const fakePath = '../fakes/index';
if (existsSync('test/fakes/index.ts') && existsSync('test/recur/recur.test.ts')) {
  type Fixture = { deps:Deps; calendar:CalendarPort & { snapshot():{originals:CalEvent[];changes:unknown[]} };
    clock:{advance(n:number):void} };
  const fixture = async ():Promise<Fixture> => (await import(fakePath)).makeDeps();
  it('등록, 재사용·만료 거부, 등록 취소',async()=>{
    const {deps,calendar,clock}=await fixture();
    const action:PendingAction={kind:'create',drafts:[draft]};
    const {token}=await deps.tokens.issue(action);
    expect((await run(deps,token)).status).toBe('ok');
    expect(calendar.snapshot().originals).toHaveLength(1);
    expect((await run(deps,token)).data?.error_code).toBe('E_TOKEN_NOT_FOUND');
    expect((await undoLastTool.handler({},deps)).status).toBe('ok');
    expect(calendar.snapshot().originals).toHaveLength(0);
    const next=await deps.tokens.issue(action);
    clock.advance(6);
    expect((await run(deps,next.token)).data?.error_code).toBe('E_TOKEN_EXPIRED');
  });
  for (const scope of ['this','all','following'] as const) {
    it.each(['update','delete'] as const)('반복 '+scope+' %s 왕복',async kind=>{
      const {deps,calendar}=await fixture();
      await calendar.insert({...draft,rrule:['RRULE:FREQ=DAILY;COUNT=4']});
      const q={from:draft.start,to:'2026-12-19T00:00:00+09:00'};
      const snapshot=()=> {
        const {originals,changes}=calendar.snapshot();
        return {originals:originals.map(({id:_id,...rest})=>rest),changes};
      };
      const before=snapshot();
      const target_id=(await calendar.list(q))[1]!.id;
      const action:PendingAction=kind==='delete'?{kind,target_id,scope}:{kind,target_id,scope,
        changes:{start:'2026-12-15T10:00:00+09:00',end:'2026-12-15T11:00:00+09:00'}};
      const {token}=await deps.tokens.issue(action);
      expect((await run(deps,token)).status).toBe('ok');
      const times=(await calendar.list(q)).map(x=>x.start.slice(8,13));
      expect(times).toEqual(kind==='update'?{
        this:['14T09','15T10','16T09','17T09'],all:['14T10','15T10','16T10','17T10'],
        following:['14T09','15T10','16T10','17T10'],
      }[scope]:{this:['14T09','16T09','17T09'],all:[],following:['14T09']}[scope]);
      expect((await undoLastTool.handler({},deps)).status).toBe('ok');
      expect(snapshot()).toEqual(before);
    });
  }
}

it('승인과 복구에서 캘린더 권한 안내를 유지하고 복구 이력을 보존한다', async () => {
  const fail = async () => { throw Object.assign(new ToolFailure('E_CALENDAR'), {reason:'calendar_scope'}); };
  const entry = {kind:'create', created_ids:['a']};
  const push = vi.fn();
  const deps = {
    clock:{now:()=>draft.start}, tokens:{consume:async()=>({ok:true,action:{kind:'create',drafts:[draft]}})},
    calendar:{insert:fail, restore:fail}, history:{popLast:async()=>entry, push},
  } as unknown as Deps;
  for (const result of [await run(deps), await undoLastTool.handler({},deps)]) {
    expect(result.data).toEqual({error_code:'E_CALENDAR',reason:'calendar_scope'});
    expect(result.speak).toContain('다시 연결');
  }
  expect(push).toHaveBeenCalledWith(entry);
});
