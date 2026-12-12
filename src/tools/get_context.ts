import { GetContextInput, type ToolDef } from '../contracts';
import { speak } from '../speak';
import { WEEKDAYS } from '../contracts';
import { TZDate } from '@date-fns/tz';
import { addDays, formatISO, startOfWeek } from 'date-fns';

/** T1 · get_context 도구 요청을 처리한다. */
export const getContextTool: ToolDef<typeof GetContextInput> = {
  name: 'get_context',
  schema: GetContextInput,
  annotations: { readOnlyHint: true },
  owner: 'T1',
  async handler(_, deps) {
    const now = deps.clock.now();
    const {rules,configured,explicit} = await deps.rules.get();
    const current = new TZDate(now, 'Asia/Seoul');
    const weekday = WEEKDAYS[(current.getDay() + 6) % 7];
    const start = startOfWeek(current,{weekStartsOn: rules.week_start === 'monday' ? 1 : 0});
    const iso = (offset:number) => formatISO(addDays(start,offset), {representation:'date'});
    const this_week = {from:iso(0),to:iso(6)};
    const next_week = {from:iso(7),to:iso(13)};
    const {holidays,failed} = await deps.holidays.between(this_week.from,next_week.to);
    const holiday = holidays.find(h => h.date >= now.slice(0,10)) ?? holidays[0];
    let sentence = speak.today(now,configured);
    if (holiday) {
      const week = holiday.date < next_week.from ? '이번 주' : '다음 주';
      const day = speak.date(holiday.date).split(' ').at(-1);
      const message = speak.issue({code:'HOLIDAY',severity:'warn',detail:'',data:{name:holiday.name}});
      const notice = message.replace('그날은', week + ' ' + day + '은');
      sentence = configured ? sentence + ' ' + notice : sentence.replace(' 아직', ' ' + notice + ' 아직');
      if (!sentence.includes(notice)) sentence += ' ' + notice;
    }
    return {status:'ok',speak:sentence,data:{now,today:now.slice(0,10),weekday,this_week,next_week,
      holidays,rules,configured,explicit,holidays_failed:failed}};
  },
};
