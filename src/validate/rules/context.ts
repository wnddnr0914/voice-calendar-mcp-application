/**
 * V3 검증 규칙(일정 맥락·이동 8개). 명세: docs/wp/V3.md, 결정: D-22~D-27, D-33
 * 규칙은 ValidationContext만 읽는 순수 함수다. day_events는 T3가 회차 날짜들의 일정을 모아 준 것이다.
 * 일정 제목은 untrusted 값이다. 휴가 키워드 포함 여부(D-24)만 보고, 그 밖에는 담기만 한다.
 */
import type { CalEvent, Issue, IsoDate, Occurrence, Rule, TravelGap, ValidationContext, Weekday } from '../../contracts';

const KST_OFFSET_MS = 9 * 3_600_000;
const INDEX_TO_WEEKDAY: readonly Weekday[] = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'];

const ms = (iso: string): number => Date.parse(iso);
const kstDate = (iso: string): IsoDate => new Date(ms(iso) + KST_OFFSET_MS).toISOString().slice(0, 10);
const kstWeekday = (iso: string): Weekday => INDEX_TO_WEEKDAY[new Date(ms(iso) + KST_OFFSET_MS).getUTCDay()] as Weekday;
/** 그날 0시부터의 분(KST) */
const kstMinutes = (iso: string): number => {
  const t = new Date(ms(iso) + KST_OFFSET_MS);
  return t.getUTCHours() * 60 + t.getUTCMinutes();
};
const hhmmMinutes = (t: string): number => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
const overlaps = (a: { start: string; end: string }, b: { start: string; end: string }): boolean =>
  ms(a.start) < ms(b.end) && ms(b.start) < ms(a.end);
/** 장소·제목 비교용: 공백 제거, 소문자 */
const norm = (s: string): string => s.replace(/\s+/g, '').toLowerCase();

const applies = (ctx: ValidationContext): boolean => ctx.action !== 'delete' && ctx.occurrences.length > 0;
const allDay = (ctx: ValidationContext): boolean => ctx.proposed?.all_day === true;
const first = (ctx: ValidationContext): Occurrence => ctx.occurrences[0] as Occurrence;

/** 공통 조건을 거친 뒤 이슈 하나를 내는 규칙. timedOnly면 새 일정이 종일일 때 검사하지 않는다 */
const rule =
  (check: (ctx: ValidationContext) => Issue | null, timedOnly = true): Rule =>
  (ctx) => {
    if (!applies(ctx) || (timedOnly && allDay(ctx))) return [];
    const issue = check(ctx);
    return issue ? [issue] : [];
  };

/** D-24: 부재중이거나 제목에 휴가 키워드가 있는 일정 */
const isVacation = (e: CalEvent, keywords: readonly string[]): boolean =>
  e.event_type === 'outOfOffice' || keywords.some((k) => norm(e.title).includes(norm(k)));
/** D-22, D-26: 종일이 아닌 default 일정 */
const isMeeting = (e: CalEvent): boolean => !e.all_day && e.event_type === 'default';

/** 반복이 아닌 일정의 날짜가 공휴일. 공휴일 데이터를 못 받았으면 failed */
const holiday = rule((ctx) => {
  if (!ctx.proposed?.recurrence) {
    const date = kstDate(first(ctx).start);
    const h = ctx.holidays.find((x) => x.date === date);
    if (h) return { code: 'HOLIDAY', severity: 'warn', detail: '공휴일', data: { name: h.name, date } };
  }
  if (ctx.holidays_failed) return { code: 'HOLIDAY', severity: 'warn', detail: '공휴일 확인 실패', data: { failed: true } };
  return null;
}, false);

/** D-24: 어느 회차든 휴가 일정과 겹침 */
const vacation = rule((ctx) => {
  const vac = ctx.day_events.filter((e) => isVacation(e, ctx.rules.vacation_keywords));
  let hit: { title: string; date: IsoDate } | null = null;
  let count = 0;
  for (const o of ctx.occurrences) {
    const e = vac.find((v) => overlaps(o, v));
    if (!e) continue;
    count++;
    hit ??= { title: e.title, date: kstDate(o.start) };
  }
  return hit ? { code: 'VACATION', severity: 'warn', detail: '휴가와 겹침', data: { ...hit, count } } : null;
});

/** D-23: 어느 회차든 겹침(종일·부재중 제외) */
const conflict = rule((ctx) => {
  const others = ctx.day_events.filter((e) => !e.all_day && e.event_type !== 'outOfOffice');
  let hit: CalEvent | null = null;
  let count = 0;
  for (const o of ctx.occurrences) {
    const e = others.filter((x) => overlaps(o, x)).sort((a, b) => ms(a.start) - ms(b.start))[0];
    if (!e) continue;
    count++;
    hit ??= e;
  }
  return hit
    ? { code: 'CONFLICT', severity: 'warn', detail: '일정 겹침', data: { title: hit.title, start: hit.start, end: hit.end, count } }
    : null;
});

/** D-25: 첫 회차가 평일 근무 시간 밖·점심·집중 시간과 겹침 */
const outsideRules = rule((ctx) => {
  const o = first(ctx);
  const weekday = kstWeekday(o.start);
  if (weekday === 'SA' || weekday === 'SU') return null;
  const s = kstMinutes(o.start);
  const e = s + Math.round((ms(o.end) - ms(o.start)) / 60_000);
  const r = ctx.rules;
  const kinds: ('work_hours' | 'lunch' | 'focus')[] = [];
  if (s < hhmmMinutes(r.work_hours.start) || e > hhmmMinutes(r.work_hours.end)) kinds.push('work_hours');
  if (s < hhmmMinutes(r.lunch.end) && hhmmMinutes(r.lunch.start) < e) kinds.push('lunch');
  if (r.focus_blocks.some((f) => f.weekday === weekday && s < hhmmMinutes(f.end) && hhmmMinutes(f.start) < e)) kinds.push('focus');
  return kinds.length ? { code: 'OUTSIDE_RULES', severity: 'warn', detail: '규칙 밖 시간', data: { kinds } } : null;
});

/** D-22: 어느 회차 날짜든 회의 수가 한도를 넘음 */
const tooManyMeetings = rule((ctx) => {
  const meetings = ctx.day_events.filter(isMeeting);
  for (const date of [...new Set(ctx.occurrences.map((o) => kstDate(o.start)))].sort()) {
    const count = meetings.filter((e) => kstDate(e.start) === date).length;
    if (count + 1 > ctx.rules.max_meetings_per_day)
      return { code: 'TOO_MANY_MEETINGS', severity: 'warn', detail: '회의 수 초과', data: { count, date } };
  }
  return null;
});

/** D-27: 이동 시간이 간격보다 김 */
const isTight = (t: TravelGap | undefined): boolean => t !== undefined && t.ok && t.minutes > t.gap_min;

const travelTight = rule((ctx) => {
  for (const side of ['before', 'after'] as const) {
    const t = ctx.travel[side];
    if (t && t.ok && isTight(t))
      return {
        code: 'TRAVEL_TIGHT',
        severity: 'warn',
        detail: '이동 시간 부족',
        data: { side, minutes: t.minutes, gap_min: t.gap_min, mode: t.mode, from_name: t.from_name, to_name: t.to_name },
      };
  }
  return null;
});

/** D-26: 첫 회차의 앞·뒤 이웃과 간격이 buffer_min 미만(같은 쪽 TRAVEL_TIGHT가 있으면 그쪽은 내지 않음) */
const noBuffer = rule((ctx) => {
  const o = first(ctx);
  const date = kstDate(o.start);
  const sameDay = ctx.day_events.filter((e) => isMeeting(e) && kstDate(e.start) === date);
  const before = sameDay.filter((e) => ms(e.end) <= ms(o.start)).sort((a, b) => ms(b.end) - ms(a.end))[0];
  const after = sameDay.filter((e) => ms(e.start) >= ms(o.end)).sort((a, b) => ms(a.start) - ms(b.start))[0];
  const gaps = [
    { side: 'before' as const, gap: before ? (ms(o.start) - ms(before.end)) / 60_000 : null },
    { side: 'after' as const, gap: after ? (ms(after.start) - ms(o.end)) / 60_000 : null },
  ];
  for (const { side, gap } of gaps) {
    if (gap === null || gap < 0 || gap >= ctx.rules.buffer_min) continue;
    if (isTight(ctx.travel[side])) continue;
    return { code: 'NO_BUFFER', severity: 'warn', detail: '간격 부족', data: { side, gap_min: gap } };
  }
  return null;
});

/** D-27: 장소를 못 찾거나 API 실패(정보) */
const travelUnknown = rule((ctx) => {
  for (const side of ['before', 'after'] as const) {
    const t = ctx.travel[side];
    if (t && !t.ok && (t.reason === 'no_place' || t.reason === 'api_error'))
      return { code: 'TRAVEL_UNKNOWN', severity: 'info', detail: '이동 시간 모름', data: { reason: t.reason } };
  }
  return null;
});

/** V3 규칙 8개 */
export const contextRules: readonly Rule[] = [
  holiday,
  vacation,
  conflict,
  outsideRules,
  tooManyMeetings,
  noBuffer,
  travelTight,
  travelUnknown,
];
