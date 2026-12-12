import { expect,it,vi } from 'vitest';
import type { Deps } from '../../src/contracts';
import { listEventsTool } from '../../src/tools/list_events';
vi.mock('../../src/speak',()=>({speak:{list:(_:unknown,total:number,label:string)=>label+' '+total}}));
it('조회 조건, 종일 우선, 시작 순, 표시 개수와 남은 개수',async()=>{
  const from='2026-12-15T00:00:00+09:00',to='2026-12-16T00:00:00+09:00';
  for(const total of [0,2,6]){
    const list=vi.fn(async()=>Array.from({length:total},(_,i)=>({
      id:String(i),untrusted:true,all_day:i===1,start:from.replace('T00','T'+(15-i)),
    })));
    const deps={calendar:{list},clock:{now:()=>from}} as unknown as Deps;
    const result=await listEventsTool.handler({from,to,query:'회의',max:3},deps);
    expect(list).toHaveBeenCalledWith({from,to,query:'회의'});
    expect(result.data).toEqual({total,remaining:Math.max(0,total-3)});
    expect(result.candidates?.map(e=>e.id)).toEqual(total===6?['1','5','4']:total?['1','0']:[]);
    expect(result.candidates?.every(e=>e.untrusted)).toBe(true);
    expect(result.speak).toContain('오늘 일정');
    expect((await listEventsTool.handler({from:from.replace('T00','T12'),to,max:3},deps)).speak).toContain('오후 일정');
  }
});
