import { expect,it,vi } from 'vitest';
import { findTargets,normalizeTitle } from '../../src/tools/target';
import type { Deps } from '../../src/contracts';
it('별칭·공백·영문을 정규화하고 시작순으로 찾으며 ID가 우선이다',async()=>{
  const aliases={민주:'민준'};
  expect(normalizeTitle('민주 ABC',aliases)).toBe('민준abc');
  const list=vi.fn(async()=>[15,10].map(h=>({title:'민준 미팅',start:'2026-12-17T'+h+':00:00+09:00',id:String(h)})));
  const deps={calendar:{list,get:async()=>null},rules:{get:async()=>({rules:{aliases}})}} as unknown as Deps;
  expect((await findTargets({query:'민주',date:'2026-12-17'},deps)).map(e=>e.id)).toEqual(['10','15']);
  expect(list).toHaveBeenCalledWith({from:'2026-12-17T00:00:00+09:00',to:'2026-12-18T00:00:00+09:00'});
  expect(await findTargets({event_id:'missing',date:'2026-12-17'},deps)).toEqual([]);
  expect(list).toHaveBeenCalledOnce();
});
