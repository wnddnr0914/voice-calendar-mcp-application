import { it,expect,vi } from 'vitest';
import { getContextTool } from '../../src/tools/get_context';
import type { Deps } from '../../src/contracts';

vi.mock('../../src/speak',()=>({speak:{
  today:(_:string,configured:boolean)=>'오늘이에요.'+(configured?'':' 아직 설정 전이에요. 지금 할까요?'),
  date:()=> '12월 25일 금요일',issue:()=> '그날은 기독탄신일이에요.',
}}));
it('일요일 기준 2주, 설정 제안, 휴일과 조회 실패',async()=>{
  for (const configured of [false,true]) {
    const between=vi.fn(async()=>({failed:configured,holidays:configured?[]:[{date:'2026-12-25',name:'기독탄신일'}]}));
    const deps={clock:{now:()=> '2026-12-13T09:00:00+09:00'},rules:{get:async()=>({configured,rules:{week_start:'sunday'}})},holidays:{between}} as unknown as Deps;
    const r=await getContextTool.handler({},deps);
    expect(between).toHaveBeenCalledWith('2026-12-13','2026-12-26');
    expect(r.data).toMatchObject({weekday:'SU',this_week:{from:'2026-12-13',to:'2026-12-19'},holidays_failed:configured});
    expect(r.speak).toBe(configured?'오늘이에요.':'오늘이에요. 다음 주 금요일은 기독탄신일이에요. 아직 설정 전이에요. 지금 할까요?');
  }
});
