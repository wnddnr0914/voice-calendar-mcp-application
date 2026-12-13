import { RRule } from 'rrule';
import { RecurrenceSchema, type RecurApi, type Recurrence } from '../contracts';

const compact = (d: string) => d.replaceAll('-', '');
const dashed = (d: string) => d.slice(0,4) + '-' + d.slice(4,6) + '-' + d.slice(6,8);

const toGoogle: RecurApi['toGoogle'] = (r, start, skip = [], allDay = false) => {
  const parts = ['FREQ=' + r.freq.toUpperCase()];
  if (r.interval && r.interval !== 1) parts.push('INTERVAL=' + r.interval);
  if (r.by_weekday) parts.push('BYDAY=' + r.by_weekday.map(w => (r.by_set_pos ?? '') + w).join(','));
  if (r.by_month_day) parts.push('BYMONTHDAY=' + r.by_month_day);
  if (r.until) parts.push('UNTIL=' + compact(r.until) + (allDay ? '' : 'T145959Z'));
  if (r.count) parts.push('COUNT=' + r.count);
  const lines = ['RRULE:' + parts.join(';')];
  if (skip.length) {
    const prefix = allDay ? 'EXDATE;VALUE=DATE:' : 'EXDATE;TZID=Asia/Seoul:';
    const clock = allDay ? '' : start.slice(10,19).replaceAll(':','');
    lines.push(prefix + skip.map(d => compact(d) + clock).join(','));
  }
  return lines;
};

const fromGoogle: RecurApi['fromGoogle'] = lines => {
  const fields = new Map<string,string>();
  const skip_dates: string[] = [];
  for (const line of lines) {
    if (/^EXDATE(?:;VALUE=DATE|;TZID=Asia\/Seoul)?:/.test(line)) {
      for (const entry of line.slice(line.indexOf(':')+1).split(',')) {
        if (!/^\d{8}(?:T\d{6}Z?)?$/.test(entry)) return null;
        const day = dashed(entry);
        if (entry.endsWith('Z')) {
          const instant = Date.parse(day + 'T' + entry.slice(9,11) + ':' + entry.slice(11,13) + ':' + entry.slice(13));
          if (!Number.isFinite(instant)) return null;
          skip_dates.push(new Date(instant + 32400000).toISOString().slice(0,10));
        } else skip_dates.push(day);
      }
      continue;
    }
    if (fields.size) return null;
    for (const part of line.replace(/^RRULE:/,'').split(';')) {
      const [key,val,extra] = part.split('=');
      if (!key || !val || extra !== undefined || fields.has(key) ||
          !['FREQ','INTERVAL','BYDAY','BYMONTHDAY','COUNT','UNTIL','WKST'].includes(key)) return null;
      fields.set(key,val);
    }
  }
  const rule: Record<string,unknown> = { freq:fields.get('FREQ')?.toLowerCase() };
  for (const [key,prop] of [['COUNT','count'],['INTERVAL','interval'],['BYMONTHDAY','by_month_day']] as const) {
    const value = fields.get(key);
    if (!value) continue;
    if (!/^\d+$/.test(value)) return null;
    rule[prop] = Number(value);
  }
  const days = fields.get('BYDAY');
  if (days) {
    const pos = /^(-?\d+)([A-Z]{2})$/.exec(days);
    if (pos) rule.by_set_pos = Number(pos[1]);
    rule.by_weekday = pos ? [pos[2]] : days.split(',');
  }
  const until = fields.get('UNTIL');
  if (until) {
    if (!/^\d{8}(?:T145959Z)?$/.test(until)) return null;
    rule.until = dashed(until);
  }
  const parsed = RecurrenceSchema.safeParse(rule);
  return parsed.success ? { recurrence:parsed.data, skip_dates } : null;
};

// 서울 벽시계의 숫자를 UTC로 취급한다. UNTIL도 같은 기준의 자정 직전으로 맞춘다.
function expand(r: Recurrence, start: string, {limit = 12, skip_dates = []}: {limit?: number; skip_dates?: string[]} = {}) {
  if (limit <= 0) return [];
  const line = toGoogle(r,start)[0]!.replace('T145959Z','T235959Z');
  const series = new RRule({ ...RRule.parseString(line), dtstart:new Date(start.slice(0,19)+'Z') }, true);
  const skip = new Set(skip_dates);
  const result: string[] = [];
  series.all(d => {
    const local = d.toISOString().slice(0,19) + '+09:00';
    if (!skip.has(local.slice(0,10))) result.push(local);
    return result.length < limit;
  });
  return result;
}

function finite(r: Recurrence, start: string, skip_dates?: string[]) {
  return r.count || r.until ? expand(r,start,{limit:Infinity, skip_dates}) : null;
}

/** 한국 시각 기준 Google 반복 규칙과 제외일을 변환한다. */
export const recur: RecurApi = {
  toGoogle, fromGoogle, expand,
  count: (r,start,skip) => finite(r,start,skip)?.length ?? null,
  last: (r,start,skip) => finite(r,start,skip)?.at(-1)?.slice(0,10) ?? null,
};
