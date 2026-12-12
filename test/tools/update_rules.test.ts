import { it,expect,vi } from 'vitest';
import { updateRulesTool } from '../../src/tools/update_rules';
import type { Deps } from '../../src/contracts';
vi.mock('../../src/speak',()=>({speak:{rulesChanged:()=> '회의 사이 간격과 기본 일정 길이를 바꿨어요.'}}));
it('바뀐 설정만 기록한다',async()=>{
  const push=vi.fn();
  const before={buffer_min:10,default_duration_min:60};
  const patch=vi.fn().mockResolvedValueOnce({changed:Object.keys(before),before}).mockResolvedValue({changed:[]});
  const deps={rules:{patch},history:{push},clock:{now:()=> '2026-12-14T09:00:00+09:00'}} as unknown as Deps;
  const run=()=>updateRulesTool.handler({buffer_min:20,default_duration_min:45},deps);
  expect((await run()).data?.changed).toEqual(Object.keys(before));
  expect(push).toHaveBeenCalledWith(expect.objectContaining({kind:'rules',rules_before:before}));
  expect((await run()).speak).toBe('이미 그렇게 되어 있어요.');
  expect(push).toHaveBeenCalledOnce();
});
