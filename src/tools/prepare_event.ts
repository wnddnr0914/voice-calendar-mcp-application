import { PrepareEventInput, type ToolDef, type EventDraft, type Deps, type Anchor,
  type CalEvent, type LunarSpec, type ValidationContext, type Issue } from '../contracts';
import { recur } from '../recur';
import { speak } from '../speak';
import { freeSlots } from '../slots';
import { validate } from '../validate';
import * as context from './context';

// C0의 context에는 아직 역산 함수가 없다. T3에서 제공하는 공개 계약만 사용한다.
const anchors = context as typeof context & {
  findAnchorMatches(query:string, deps:Deps):Promise<CalEvent[]>;
  resolveAnchorStart(event:CalEvent, anchor:Anchor):string;
};
const shift = (start:string, min:number) =>
  new Date(Date.parse(start) + (min + 540) * 60000).toISOString().slice(0,19) + '+09:00';
const day = (s:string) => s.slice(0,10);

async function lunarDrafts(title:string, spec:LunarSpec, now:string, deps:Deps, location?:string) {
  const {month,day:dom,leap,years} = spec;
  const hash = await crypto.subtle.digest('SHA-256',new TextEncoder().encode([title,month,dom,leap].join('|')));
  const group_id = Array.from(new Uint8Array(hash).slice(0,6),n=>n.toString(16).padStart(2,'0')).join('');
  const solar = (y:number, d:number) => deps.lunar.toSolar(y,month,d,leap);
  const year = Number(now.slice(0,4));
  const current = solar(year,dom) ?? (dom === 30 ? solar(year,29) : null);
  const first = current && current < day(now) ? year+1 : year;
  const requested = Array.from({length:years},(_,i)=>first+i);
  const skipped:number[] = [], adjusted:number[] = [];
  const drafts: EventDraft[] = [];
  for (const y of requested) {
    if (y > deps.lunar.maxYear) continue;
    let d = solar(y,dom);
    if (!d && dom === 30) {
      d = solar(y,29);
      if (d) adjusted.push(y);
    }
    if (!d) { skipped.push(y); continue; }
    const start = d + 'T00:00:00+09:00';
    drafts.push({title,location,start,end:shift(start,1440),all_day:true,group_id});
  }
  return {drafts, requested, data:{skipped,adjusted}};
}

function alternatives(ctx:ValidationContext, issues:Issue[]) {
  const first = ctx.occurrences[0];
  const targets = issues.filter(i=>i.code==='NO_BUFFER' || i.code==='TRAVEL_TIGHT');
  if (!first || !targets.length) return;
  const from = day(first.start)+'T00:00:00+09:00';
  const location = ctx.proposed?.location;
  const duration = (Date.parse(first.end) - Date.parse(first.start)) / 60000;
  const query = {
    not_before: ctx.now, rules: ctx.rules, day_events: ctx.day_events, duration_min: duration, location,
    travel_min(a: string, b: string) {
      for (const side of ['before','after'] as const) {
        const gap=ctx.travel[side];
        if (!gap?.ok) continue;
        const neighbor=ctx.day_events.find(e=>e.id===gap.neighbor_id)?.location;
        if ((a===gap.from_name && b===gap.to_name) ||
          (side==='before' ? a===neighbor && b===location : a===location && b===neighbor)) return gap.minutes;
      }
      return undefined;
    },
  };
  const distance = (time: string) => Math.abs(Date.parse(time) - Date.parse(first.start));
  // S2는 범위 앞쪽부터 최대 3개를 반환한다. 시작 후보를 먼저 거리순으로 검사한다.
  const starts = Array.from({ length: 48 }, (_, i) => shift(from, i * 30))
    .sort((a, b) => distance(a) - distance(b));
  const dayEnd = shift(from, 1440);
  const closest: string[] = [];
  for (const start of starts) {
    const end = shift(start, duration);
    if (end > dayEnd || freeSlots({ ...query, from: start, to: end })[0] !== start) continue;
    closest.push(start);
    if (closest.length === 2) break;
  }
  for (const issue of targets) issue.alternatives = closest;
}

/** 등록 내용을 검증하고 승인 가능한 요청에만 확인 토큰을 발급한다. */
export const prepareEventTool: ToolDef<typeof PrepareEventInput> = {
  name:'prepare_event', schema:PrepareEventInput, annotations:{readOnlyHint:true}, owner:'T4',
  async handler(input,deps) {
    const {title,location,anchor,lunar,utterance,recurrence,skip_dates,all_day} = input;
    const now = deps.clock.now();
    const {rules} = await deps.rules.get();
    const matches = anchor ? await anchors.findAnchorMatches(anchor.query,deps) : undefined;
    const base = anchor && matches?.length===1 ? anchors.resolveAnchorStart(matches[0]!,anchor) : input.start;
    const moon = lunar ? await lunarDrafts(title,lunar,now,deps,location) : undefined;
    const drafts:EventDraft[] = moon?.drafts ?? [];
    if (base) {
      const start = shift(base,0);
      const end = input.end ? shift(input.end,0) : shift(start,all_day ? 1440 : input.duration_min ?? rules.default_duration_min);
      drafts.push({title,location,start,end,all_day,recurrence,skip_dates});
    }
    const event = drafts[0];
    const ctx = await context.buildValidationContext({
      action:'create', proposed:event, utterance, anchor, anchor_matches:matches,
      lunar_years:moon?.requested, explicit_occurrences:moon?.drafts.map(({start,end})=>({start,end})),
    },deps);
    const {status,issues} = validate(ctx);
    alternatives(ctx,issues);
    if (status==='blocked') return {status,issues,event,speak:speak.blocked(issues),data:moon?.data};
    if (!event) return {status:'blocked',issues,data:moon?.data,
      speak:moon ? '해당하는 음력 날짜가 없어요. 다른 날짜로 할까요?' : '기준 일정을 다시 알려 주세요.'};
    let body:string;
    if (moon) body=speak.lunarSeries(title,drafts.map(d=>day(d.start)));
    else if (anchor && matches?.[0]) body=speak.anchored(matches[0],anchor.offset,event);
    else if (recurrence) body=speak.recurrence({...event,recurrence},{
      count:recur.count(recurrence,event.start,skip_dates), last:recur.last(recurrence,event.start,skip_dates),
    });
    else body=speak.event(event,{with_year:issues.some(i=>i.code==='FAR_FUTURE')});
    const sentence=speak.confirm('create',body,issues.filter(i=>i.severity==='warn'));
    const issued=await deps.tokens.issue({kind:'create',drafts});
    return {status:'needs_confirmation',speak:sentence,issues,event,events:moon?.drafts,data:moon?.data,
      confirm_token:issued.token,expires_in_sec:issued.expires_in_sec};
  },
};
