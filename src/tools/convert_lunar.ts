import { ConvertLunarInput, type ToolDef } from '../contracts';
import { speak } from '../speak';


/** T1 · convert_lunar 도구 요청을 처리한다. */
export const convertLunarTool: ToolDef<typeof ConvertLunarInput> = {
  name: 'convert_lunar',
  schema: ConvertLunarInput,
  annotations: { readOnlyHint: true },
  owner: 'T1',
  async handler({month,day,leap,years}, deps) {
    const results: {year:number;date:string}[] = [];
    const skipped:number[] = [];
    for (const year of years) {
      const date = deps.lunar.toSolar(year,month,day,leap);
      if (date) results.push({year,date});
      else skipped.push(year);
    }
    const lunar = '음력 ' + (leap ? '윤' : '') + month + '월 ' + day + '일';
    let sentence = '그 음력 날짜는 바꿀 수 없어요.';
    if (results.length === 1) {
      const item = results[0]!;
      sentence = item.year + '년 ' + lunar + '은 양력 ' + speak.date(item.date) + '이에요.';
    } else if (results.length) {
      const dates = results.slice(0,3).map(r=>speak.date(r.date,{with_year:true}));
      sentence = lunar + '은 양력 ' + dates.join(', ') + ', 모두 ' + results.length + '개예요.';
    }
    return {status:'ok',speak:sentence,data:{results,skipped}};
  },
};
