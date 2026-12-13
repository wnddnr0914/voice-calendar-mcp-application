import { WEEKDAYS, type FreeSlots, type Span } from '../contracts';

const minute = 60000;
const half = 30 * minute;
const day = 1440 * minute;
const iso = (ms: number) => new Date(ms + 540 * minute).toISOString().slice(0,19) + '+09:00';
const midnight = (ms: number) => Date.parse(iso(ms).slice(0,10) + 'T00:00:00+09:00');
const weekday = (ms: number) => WEEKDAYS[(new Date(ms + 540 * minute).getUTCDay() + 6) % 7]!;
const place = (s: string) => s.replace(/\s/g,'').toLowerCase();

/** 서울 시각 30분 단위로 탐색하여 시작 간격이 한 시간 이상인 후보를 반환한다. */
export const freeSlots: FreeSlots = q => {
  const { rules, location } = q;
  const from = Date.parse(q.from), to = Date.parse(q.to);
  const first = Math.ceil(Math.max(from, Date.parse(q.not_before)) / half) * half;
  const duration = q.duration_min * minute;
  if (duration <= 0 || first + duration > to) return [];
  const weekend = (ms: number) => ['SA','SU'].includes(weekday(ms));
  let onlyWeekend = true;
  for (let t = midnight(from); t < to; t += day) {
    if (!weekend(t)) { onlyWeekend = false; break; }
  }
  const busy = q.day_events.filter(e => !e.all_day || e.event_type === 'outOfOffice')
    .map(e => ({ start:Date.parse(e.start), end:Date.parse(e.end), location:e.location }));
  function padding(a?: string,b?: string) {
    const travel = a && b && place(a) !== place(b) && rules.travel.check ? q.travel_min?.(a,b) : 0;
    return Math.max(rules.buffer_min, travel ?? 0) * minute;
  }
  const result: string[] = [];
  for (let t = midnight(first); t < to && result.length < 3; t += day) {
    if (!onlyWeekend && weekend(t)) continue;
    const at = (hhmm: string) => Date.parse(iso(t).slice(0,10) + 'T' + hhmm + ':00+09:00');
    const hours = onlyWeekend ? { start:'10:00', end:'20:00' } : rules.work_hours;
    const breaks: Span[] = [rules.lunch, ...rules.focus_blocks.filter(b => b.weekday === weekday(t))];
    const start = Math.ceil(Math.max(first,at(hours.start)) / half) * half;
    const limit = Math.min(to,at(hours.end));
    for (let s = start; s + duration <= limit; s += half) {
      const end = s + duration;
      if (breaks.some(b => s < at(b.end) && end > at(b.start))) continue;
      if (busy.some(e => s < e.end && end > e.start)) continue;
      const before = busy.filter(e => e.end <= s && e.end > t).sort((a,b)=>b.end-a.end)[0];
      const after = busy.filter(e => e.start >= end && e.start < t + day).sort((a,b)=>a.start-b.start)[0];
      if (before && s - before.end < padding(before.location,location)) continue;
      if (after && after.start - end < padding(location,after.location)) continue;
      result.push(iso(s));
      if (result.length === 3) return result;
      s += half;
    }
  }
  return result;
};
