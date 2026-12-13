import { TZDate } from '@date-fns/tz';
import { addDays, addYears, formatISO } from 'date-fns';
import type { Anchor, CalEvent, Deps, EventDraft, Occurrence, Scope, ValidationContext, Rules } from '../contracts';
import { parse } from '../parse';
import { recur } from '../recur';

export interface BuildContextInput {
  action: 'create' | 'update' | 'delete';
  proposed?: EventDraft;
  utterance?: string;
  anchor?: Anchor;
  anchor_matches?: CalEvent[];
  target_matches?: CalEvent[];
  target_query?: ValidationContext['target_query'];
  scope?: Scope;
  lunar_years?: number[];
  exclude_event_id?: string;
  explicit_occurrences?: Occurrence[];
}

const kst = (s: string | number) => new TZDate(typeof s === 'string' ? Date.parse(s) : s,'Asia/Seoul');
const date = (s: string) => s.slice(0,10);
const dayStart = (s: string) => date(s) + 'T00:00:00+09:00';
const next = (s: string) => formatISO(addDays(kst(dayStart(s)),1));
const normalize = (s: string) => s.toLowerCase().replace(/\s/g,'');

/** 별칭을 적용하고 오늘부터 60일 뒤까지 제목에 검색어가 포함된 일정을 찾는다. */
export async function findAnchorMatches(query: string, deps: Deps): Promise<CalEvent[]> {
  const from = deps.clock.now();
  const [state, events] = await Promise.all([deps.rules.get(),
    deps.calendar.list({from, to:next(formatISO(addDays(kst(from),60)))})]);
  const aliases = Object.entries(state.rules.aliases);
  const apply = (s: string) => aliases.reduce((text,[a,b]) =>
    normalize(a) ? text.replaceAll(normalize(a),()=>normalize(b)) : text, normalize(s));
  const needle = apply(query);
  return events.filter(e => apply(e.title).includes(needle));
}

/** 기준 일정에 부호 있는 일·주·시간·분 오프셋을 적용한다. */
export function resolveAnchorStart(event: CalEvent, anchor: Anchor): string {
  const value = (unit: string) => Number(anchor.offset.match(new RegExp('(\\d+)'+unit))?.[1] ?? 0);
  const sign = anchor.offset.startsWith('-') ? -1 : 1;
  const day = addDays(kst(event.start), sign * (7 * value('W') + value('D')));
  const result = formatISO(kst(day.getTime() + sign * (60 * value('H') + value('M')) * 60000));
  return !anchor.keep_time && anchor.time ? date(result) + 'T' + anchor.time + ':00+09:00' : result;
}

async function nearby(dates: string[], input: BuildContextInput, deps: Deps) {
  const windows: {from:string;to:string}[] = [];
  for (const d of dates) {
    const last = windows.at(-1);
    if (last && Date.parse(dayStart(d)) - Date.parse(last.from) < 31 * 86400000) last.to = next(d);
    else windows.push({from:dayStart(d),to:next(d)});
  }
  const pages = await Promise.all(windows.map(w => deps.calendar.list(w)));
  const excluded = input.exclude_event_id;
  const series = input.target_matches?.find(e=>e.id === excluded)?.recurring_event_id
    ?? pages.flat().find(e=>e.id === excluded)?.recurring_event_id ?? excluded;
  const unique = new Map<string, CalEvent>();
  const spans = dates.map(d => [dayStart(d),next(d)] as const);
  for (const e of pages.flat()) {
    if (excluded && (e.id === excluded || e.id === series || e.recurring_event_id === series)) continue;
    if (spans.some(([a,b]) => e.start < b && e.end > a)) unique.set(e.id,e);
  }
  return [...unique.values()];
}

async function travelGaps(first: Occurrence | undefined, events: CalEvent[], draft: EventDraft | undefined,
  rules: Rules, deps: Deps): Promise<ValidationContext['travel']> {
  const place = draft?.location;
  if (!first || !place || draft?.all_day || !rules.travel.check) return {};
  const sameDay = events.filter(e => !e.all_day && e.event_type === 'default' && date(e.start) === date(first.start));
  const prev = sameDay.filter(e=>Date.parse(e.end)<=Date.parse(first.start)).sort((a,b)=>b.end.localeCompare(a.end))[0];
  const following = sameDay.filter(e=>Date.parse(e.start)>=Date.parse(first.end)).sort((a,b)=>a.start.localeCompare(b.start))[0];
  async function estimate(event: CalEvent | undefined, toNew: boolean, location: string, occurrence: Occurrence) {
    const other = event?.location;
    if (!event || !other || normalize(location) === normalize(other)) return undefined;
    const gap = toNew ? Date.parse(occurrence.start)-Date.parse(event.end) : Date.parse(event.start)-Date.parse(occurrence.end);
    const result = await deps.travel.estimate(toNew ? other : location, toNew ? location : other, rules.travel.mode);
    return { ...result, neighbor_id:event.id, gap_min:gap/60000 };
  }
  const [before,after] = await Promise.all([estimate(prev,true,place,first),estimate(following,false,place,first)]);
  return {before,after};
}

/** 회차, 해석 후보, 일정과 공휴일을 모아 검증 규칙에 전달한다. */
export async function buildValidationContext(input: BuildContextInput, deps: Deps): Promise<ValidationContext> {
  const {action, proposed, utterance, anchor, anchor_matches, target_matches, target_query, scope, lunar_years} = input;
  const now = deps.clock.now();
  const state = deps.rules.get();
  let occurrences: Occurrence[] = input.explicit_occurrences ?? [];
  let occurrences_truncated = false;
  if (!input.explicit_occurrences && proposed) {
    const {start,end,recurrence,skip_dates} = proposed;
    if (recurrence) {
      const length = Date.parse(end) - Date.parse(start);
      occurrences = recur.expand(recurrence,start,{limit:12,skip_dates}).map(s=>({
        start:s, end:formatISO(kst(Date.parse(s)+length)),
      }));
      const count = recur.count(recurrence,start,skip_dates);
      occurrences_truncated = count === null || count > 12;
    } else occurrences = [{start,end}];
  }
  const dates = [...new Set(occurrences.map(o=>date(o.start)))].sort();
  const cap = date(formatISO(addYears(kst(now),1)));
  const last = dates.at(-1);
  const holidayRequest = dates[0] && last && dates[0] <= cap
    ? deps.holidays.between(dates[0], last < cap ? last : cap)
    : Promise.resolve({holidays:[],failed:false});
  const events = nearby(dates,input,deps);
  const {rules,explicit} = await state;
  const parseContext = { now, rules, explicit, lunar: deps.lunar };
  let candidates = utterance?.trim() ? parse(utterance, parseContext) : [];
  const target = target_matches?.length === 1 ? target_matches[0] : undefined;
  // P7은 날짜 없는 변경 명령에 빈 후보를 돌려준다. 새 등록의 답변이라면
  // 변경 동사만 빼고 시각을 복원해 독립 호출에 임의의 날짜가 섞이지 않게 한다.
  if (action === 'create' && utterance && !candidates.length) {
    const answer = utterance.replace(/옮겨|옮기|바꿔|바꾸|변경|미뤄|미루|당겨|당기|늦춰|늦추|연기/g, ' ');
    if (answer !== utterance) candidates = parse(answer, parseContext).filter(c => c.time);
  }
  if (action === 'update' && target && utterance && (!candidates.length || candidates.some(c => c.reason.includes('rule:combine.implicit_date')))) {
    // 수정에서 날짜를 생략한 시각은 이미 찾은 일정의 날짜를 기준으로 해석한다.
    const [year, month, day] = date(target.start).split('-');
    const resolved = parse(`${year}년 ${month}월 ${day}일 ${utterance}`, parseContext);
    if (resolved.some(c => c.time)) candidates = resolved;
  }
  const corrected = Promise.all(candidates.map(async c => {
    const candidate: ValidationContext['parsed'][number] = {...c};
    if (!c.date && c.anchor) {
      const matches = anchor_matches && anchor?.query === c.anchor.query ? anchor_matches : await findAnchorMatches(c.anchor.query,deps);
      if (matches.length === 1) {
        const start = resolveAnchorStart(matches[0]!,{...c.anchor,keep_time:!c.time,time:c.time});
        candidate.date = date(start);
        candidate.time = start.slice(11,16);
      }
    }
    if (c.recurrence && candidate.date) {
      const start = candidate.date + 'T' + (candidate.time ?? proposed?.start.slice(11,16) ?? '00:00') + ':00+09:00';
      candidate.occurrence_dates = recur.expand(c.recurrence,start,{limit:12,skip_dates:proposed?.skip_dates}).map(date);
    }
    return candidate;
  }));
  const [day_events, holidays, parsed, travel] = await Promise.all([events,holidayRequest,corrected,
    events.then(list=>travelGaps(occurrences[0],list,proposed,rules,deps))]);
  return {action,now,rules,explicit,proposed,occurrences,occurrences_truncated,utterance,parsed,
    model_occurrence_dates:proposed?.recurrence ? occurrences.map(o=>date(o.start)) : undefined,
    anchor,anchor_matches,target_matches,target_query,scope, day_events,holidays:holidays.holidays,
    holidays_failed:holidays.failed, travel,
    lunar:lunar_years ? {requested_years:lunar_years,max_year:deps.lunar.maxYear} : undefined};
}
