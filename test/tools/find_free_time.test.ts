import { expect,it,vi } from 'vitest';
import { DEFAULT_RULES,type Deps,type FreeSlotsQuery } from '../../src/contracts';
import { findFreeTimeTool } from '../../src/tools/find_free_time';
const slots=vi.hoisted(()=>vi.fn<(q:FreeSlotsQuery)=>string[]>());
vi.mock('../../src/slots',()=>({freeSlots:slots}));
vi.mock('../../src/speak',()=>({speak:{date:()=> '화요일',time:()=> '오전 9시'}}));
it('장소 쌍별 양방향 이동과 이동 실패, 빈 후보',async()=>{
  const from='2026-12-15T09:00:00+09:00',to='2026-12-15T18:00:00+09:00';
  const estimate=vi.fn(async(a:string)=>a==='본사'?{ok:true,minutes:50}:{ok:false,reason:'api_error'});
  const deps={rules:{get:async()=>({rules:DEFAULT_RULES})},calendar:{list:async()=>[{location:'본사'},{location:'본사'}]},
    travel:{estimate},clock:{now:()=>from}} as unknown as Deps;
  const run=(location?:string)=>findFreeTimeTool.handler({from,to,duration_min:60,location},deps);
  slots.mockReturnValueOnce([]).mockReturnValueOnce([from,to]);
  expect((await run()).speak).toBe('그 사이에는 빈 시간이 없어요.');
  expect(estimate).not.toHaveBeenCalled();
  expect((await run('판교')).speak.match(/화요일/g)).toHaveLength(1);
  expect(estimate).toHaveBeenCalledTimes(2);
  const travel=slots.mock.calls[1]![0].travel_min!;
  expect(travel('본사','판교')).toBe(50);
  expect(travel('판교','본사')).toBeUndefined();
});
