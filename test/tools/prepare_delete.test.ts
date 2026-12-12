import { expect,it,vi } from 'vitest';
import { prepareDeleteTool } from '../../src/tools/prepare_delete';
import type { Deps } from '../../src/contracts';
vi.mock('../../src/tools/context',()=>({buildValidationContext:async()=>({})}));
vi.mock('../../src/validate',()=>({validate:()=>({status:'ok',issues:[]})}));
vi.mock('../../src/speak',()=>({speak:{event:()=> '회의',confirm:()=> '회의. 지울까요?'}}));
it('단일 삭제는 확인 토큰만 발급한다',async()=>{
  const issue=vi.fn(async()=>({token:'token',expires_in_sec:300}));
  const deps={tokens:{issue},calendar:{get:async()=>({id:'x'})}} as unknown as Deps;
  const result=await prepareDeleteTool.handler({target:{event_id:'x'}},deps);
  expect(result.status).toBe('needs_confirmation');
  expect(issue).toHaveBeenCalledWith({kind:'delete',target_id:'x',scope:'this'});
});
