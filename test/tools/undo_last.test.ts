import { expect, it, vi } from 'vitest';
import { undoLastTool } from '../../src/tools/undo_last';
import type { Deps } from '../../src/contracts';

vi.mock('../../src/speak',()=>({ speak:{error:(s:string)=>s,undone:()=> '복구'} }));
it('빈 이력, 규칙 변경 취소, 실패 항목 보존',async()=>{
  let buffer=20;
  const entry={kind:'rules',rules_before:{buffer_min:10}};
  const push=vi.fn();
  const popLast=vi.fn().mockResolvedValueOnce(null).mockResolvedValue(entry);
  const patch=vi.fn(async (p:typeof entry.rules_before)=>{buffer=p.buffer_min;});
  const deps={history:{push,popLast},rules:{patch}} as unknown as Deps;
  const undo=()=>undoLastTool.handler({},deps);
  expect((await undo()).data?.error_code).toBe('E_NOTHING_TO_UNDO');
  expect((await undo()).status).toBe('ok');
  expect(buffer).toBe(10);
  patch.mockRejectedValueOnce(Error());
  expect((await undo()).data?.error_code).toBe('E_CALENDAR');
  expect(push).toHaveBeenCalledWith(entry);
});
