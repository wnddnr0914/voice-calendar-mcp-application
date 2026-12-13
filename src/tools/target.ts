import { TZDate } from '@date-fns/tz';
import { addDays,formatISO } from 'date-fns';
import type { CalEvent, Deps, Target, ToolResult, Issue } from '../contracts';
import { speak } from '../speak';

/** 이름 별칭을 치환하고 공백과 대소문자를 정규화한다. */
export function normalizeTitle(s:string, aliases:Record<string,string>):string {
  for (const [heard,correct] of Object.entries(aliases)) {
    if (heard) s = s.replaceAll(heard,()=>correct);
  }
  return s.replace(/\s/g,'').toLowerCase();
}

/** ID가 있으면 해당 일정만 조회하고 없으면 하루 범위에서 제목으로 찾는다. */
export async function findTargets(target:Target,deps:Deps):Promise<CalEvent[]> {
  if (target.event_id) {
    const event = await deps.calendar.get(target.event_id);
    return event ? [event] : [];
  }
  if (!target.date) return [];
  const from = target.date + 'T00:00:00+09:00';
  const to = formatISO(addDays(new TZDate(from,'Asia/Seoul'),1));
  const [events,{rules}] = await Promise.all([deps.calendar.list({from,to}),deps.rules.get()]);
  const query = normalizeTitle(target.query ?? '',rules.aliases);
  return events.filter(e=>normalizeTitle(e.title,rules.aliases).includes(query))
    .sort((a,b)=>Date.parse(a.start)-Date.parse(b.start));
}

/** 후보가 여럿이면 선택지를, 그 외에는 첫 차단 질문을 반환한다. */
export function blockedTarget(matches:CalEvent[],issues:Issue[]):ToolResult {
  if (matches.length > 1) {
    const ambiguous = issues.filter(i=>i.code==='AMBIGUOUS_TARGET');
    return {status:'needs_choice',issues,candidates:matches.slice(0,3),speak:speak.blocked(ambiguous)};
  }
  return {status:'blocked',issues,speak:speak.blocked(issues)};
}
