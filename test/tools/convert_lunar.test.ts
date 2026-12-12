import { it,expect,vi } from 'vitest';
import { convertLunarTool } from '../../src/tools/convert_lunar';
import type { Deps } from '../../src/contracts';
vi.mock('../../src/speak',()=>({speak:{date:()=> '2월 1일 월요일'}}));
it('단건과 목록, 미지원 연도 제외',async()=>{
  const deps={lunar:{toSolar:(y:number)=>y>2050?null:y+'-02-01'}} as unknown as Deps;
  const run=(years:number[])=>convertLunarTool.handler({month:1,day:1,leap:false,years},deps);
  expect((await run([2027])).speak).toBe('2027년 음력 1월 1일은 양력 2월 1일 월요일이에요.');
  const result=await run([2027,2028,2029,2030,2051]);
  expect(result.speak.match(/월요일/g)).toHaveLength(3);
  expect(result.speak).toContain('모두 4개');
  expect(result.data?.skipped).toEqual([2051]);
  expect((await run([2051])).speak).toContain('바꿀 수 없어요');
});
