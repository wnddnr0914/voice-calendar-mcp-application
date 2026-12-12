import { FindFreeTimeInput, type ToolDef } from '../contracts';
import { speak } from '../speak';
import { freeSlots } from '../slots';
const normalize = (s:string) => s.replace(/\s/g,'').toLowerCase();
const key = (a:string,b:string) => JSON.stringify([normalize(a),normalize(b)]);
/** T2 · find_free_time 도구 요청을 처리한다. */
export const findFreeTimeTool: ToolDef<typeof FindFreeTimeInput> = {
  name: 'find_free_time',
  schema: FindFreeTimeInput,
  annotations: { readOnlyHint: true },
  owner: 'T2',
  async handler({from,to,duration_min,location},deps) {
    const [day_events,{rules}] = await Promise.all([deps.calendar.list({from,to}),deps.rules.get()]);
    const times = new Map<string,number>();
    if (location && rules.travel.check) {
      const places = new Map<string,string>();
      for (const e of day_events) {
        if (e.location && (!e.all_day || e.event_type === 'outOfOffice') && normalize(e.location) !== normalize(location)) {
          places.set(normalize(e.location),e.location);
        }
      }
      async function measure(a:string,b:string) {
        const result = await deps.travel.estimate(a,b,rules.travel.mode);
        if (result.ok) times.set(key(a,b),result.minutes);
      }
      await Promise.all([...places.values()].flatMap(p=>[measure(p,location),measure(location,p)]));
    }
    const slots = freeSlots({from,to,duration_min,location,day_events,rules,not_before:deps.clock.now(),
      travel_min:(a,b)=>times.get(key(a,b))});
    const labels = slots.map((slot,i)=>{
      const d = slot.slice(0,10);
      const prefix = i && slots[i-1]?.startsWith(d) ? '' : speak.date(d)+' ';
      return prefix + speak.time(slot);
    });
    const text = labels.join(', ');
    return {status:'ok',data:{slots},speak:text ? '빈 시간은 '+text+(text.endsWith('시')?'예요.':'이에요.') : '그 사이에는 빈 시간이 없어요.'};
  },
};
