import { ListEventsInput, type ToolDef } from '../contracts';
import { speak } from '../speak';


/** T2 · list_events 도구 요청을 처리한다. */
export const listEventsTool: ToolDef<typeof ListEventsInput> = {
  name: 'list_events',
  schema: ListEventsInput,
  annotations: { readOnlyHint: true },
  owner: 'T2',
  async handler({from,to,query,max=3},deps) {
    const events = await deps.calendar.list({from,to,query});
    const candidates = [...events].sort((a,b)=>Number(b.all_day)-Number(a.all_day) ||
      Date.parse(a.start)-Date.parse(b.start)).slice(0,max);
    const today = Date.parse(deps.clock.now().slice(0,10)+'T00:00:00+09:00');
    const start = Date.parse(from), end = Date.parse(to);
    const withinDay = end <= today + 86400000 && end > start;
    let label = '일정';
    if (withinDay && start >= today + 43200000) label = '오후 일정';
    else if (withinDay && start === today && end >= today + 86340000) label = '오늘 일정';
    const total = events.length;
    return {status:'ok', candidates, speak:speak.list(candidates,total,label),data:{total,remaining:total-candidates.length}};
  },
};
