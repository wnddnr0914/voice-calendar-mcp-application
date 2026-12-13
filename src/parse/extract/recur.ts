/**
 * P5 반복·끝 조건 추출기. 명세: docs/wp/P5.md, 결정: D-09(반복 끝 조건)
 * 입력은 P1이 정규화한 문장(Normalized.text)이다. 결과는 RecurrenceSchema를 통과하는 값만 낸다.
 */
import type { IsoDate, Normalized, ParseContext, Part, Recurrence, Weekday } from '../../contracts';

export type RecurrencePart = Extract<Part, { kind: 'recur' }> & {
  /** 반복 본문과 종료 조건이 실제로 차지한 구간. span은 기존처럼 둘을 모두 덮는다. */
  expressionSpans: [number, number][];
};

interface Found {
  start: number;
  end: number;
  rule: string;
}

const SEOUL_OFFSET_MS = 9 * 3_600_000;
const pad = (n: number): string => String(n).padStart(2, '0');
const daysInMonth = (y: number, m: number): number => new Date(Date.UTC(y, m, 0)).getUTCDate();
const isoOf = (y: number, m: number, d: number): IsoDate => `${y}-${pad(m)}-${pad(d)}`;

const KO_WEEKDAY: Record<string, Weekday> = { 월: 'MO', 화: 'TU', 수: 'WE', 목: 'TH', 금: 'FR', 토: 'SA', 일: 'SU' };
const WEEK_ORDER: readonly Weekday[] = ['MO', 'TU', 'WE', 'TH', 'FR', 'SA', 'SU'];
const SET_POS: Record<string, 1 | 2 | 3 | 4 | -1> = { 첫째: 1, 첫: 1, 첫번째: 1, 둘째: 2, 셋째: 3, 넷째: 4, 마지막: -1, '1번째': 1, '2번째': 2, '3번째': 3, '4번째': 4 };

/** 요일 묶음: `월요일`, `월수금`, `월, 수, 금`, `월요일이랑 목요일` */
const WD = '[월화수목금토일](?:요일)?';
const WD_GROUP = `(${WD}(?:(?:, ?| |랑 ?|이랑 ?|하고 ?|와 ?|과 ?)?${WD})*)`;
/** 요일 묶음 뒤에 다른 낱말이 붙으면 요일이 아니다(`금요일 일정`의 `일`) */
const WD_END = '(?=$|[^가-힣]|마다|에|엔|은|는|도|까지|부터|로)';

/** `월요일부터 금요일까지 매일`: 요일 범위의 매주 반복. 반복 낱말이 없으면 여러 날 일정이라 반복이 아니다 */
const WEEKDAY_RANGE_RE = /(?<![가-힣])([월화수목금토일])요일 ?부터 ?([월화수목금토일])요일 ?까지 ?(?:매일|매주|마다)/;
const WEEKDAYS_RE = /(?<![가-힣])(?:평일 ?마다|주중 ?매일|평일 ?매일|매주 ?평일)/;
const WEEKEND_RE = /(?<![가-힣])(?:주말 ?마다|매주 ?주말)/;
const MONTHLY_POS_RE = /(?<![가-힣])(?:매달|매월) ?(첫 ?번째|[1-4] ?번째|첫째|첫|둘째|셋째|넷째|마지막) ?(?:주 ?)?([월화수목금토일])요일/;
const MONTHLY_DAY_RE = /(?<![가-힣])(?:매달|매월) ?(\d{1,2})일/;
const WEEKLY_PREFIX_RE = new RegExp(`(?<![가-힣])(매주|격주(?:로)?|(\\d{1,2})주(?:일)? ?마다) ?${WD_GROUP}${WD_END}`);
const WEEKLY_SUFFIX_RE = new RegExp(`(?<![가-힣\\d])${WD_GROUP} ?마다`);
const DAILY_INTERVAL_RE = /(?<!\d)(\d{1,2})일 ?마다/;
const DAILY_RE = /(?<![가-힣])매일/;
const YEARLY_RE = /(?<![가-힣])(?:매년|해마다)/;

const UNTIL_YEAR_MONTH_RE = /(?<!\d)(\d{4})년 ?(\d{1,2})월 ?까지/;
const UNTIL_MONTH_DAY_RE = /(?<!\d)(?:(\d{4})년 ?)?(\d{1,2})월 ?(\d{1,2})일 ?까지/;
const UNTIL_MONTH_RE = /(?<!\d)(\d{1,2})월 ?까지/;
const UNTIL_YEAR_END_RE = /(?:연말|올해 ?말|올해) ?까지/;
/** `10번`, `5회`, `10번만`. `1일에 2번`(빈도), `2번째`는 횟수가 아니다 */
const COUNT_RE = /(?<![\d]|에 ?)(\d{1,3}) ?(?:번|회)(?!째)/;

function weekdaysOf(group: string): Weekday[] {
  const set = new Set<Weekday>();
  for (const ch of group.replace(/요일/g, '')) {
    const wd = KO_WEEKDAY[ch];
    if (wd) set.add(wd);
  }
  return WEEK_ORDER.filter((w) => set.has(w));
}

const at = (m: RegExpExecArray, rule: string): Found => ({ start: m.index, end: m.index + m[0].length, rule });

/** 반복 표현 하나를 찾는다(앞의 규칙이 우선) */
function findRepeat(text: string): { rec: Recurrence; found: Found } | null {
  let m: RegExpExecArray | null;
  if ((m = WEEKDAY_RANGE_RE.exec(text))) {
    const order: readonly Weekday[] = ['MO', 'TU', 'WE', 'TH', 'FR', 'SA', 'SU'];
    const from = order.indexOf(KO_WEEKDAY[m[1] as string] as Weekday);
    const to = order.indexOf(KO_WEEKDAY[m[2] as string] as Weekday);
    const days = new Set<Weekday>();
    for (let i = from; ; i = (i + 1) % 7) {
      days.add(order[i] as Weekday);
      if (i === to) break;
    }
    return { rec: { freq: 'weekly', by_weekday: order.filter((w) => days.has(w)) }, found: at(m, 'rule:recur.weekday_range') };
  }
  if ((m = WEEKDAYS_RE.exec(text)))
    return { rec: { freq: 'weekly', by_weekday: ['MO', 'TU', 'WE', 'TH', 'FR'] }, found: at(m, 'rule:recur.weekdays') };
  if ((m = WEEKEND_RE.exec(text))) return { rec: { freq: 'weekly', by_weekday: ['SA', 'SU'] }, found: at(m, 'rule:recur.weekend') };
  if ((m = MONTHLY_POS_RE.exec(text))) {
    const wd = KO_WEEKDAY[m[2] as string] as Weekday;
    return {
      rec: { freq: 'monthly', by_set_pos: SET_POS[(m[1] ?? '').replace(' ', '')] ?? 1, by_weekday: [wd] },
      found: at(m, 'rule:recur.monthly_pos'),
    };
  }
  if ((m = MONTHLY_DAY_RE.exec(text))) {
    const day = Number(m[1]);
    if (day >= 1 && day <= 31) return { rec: { freq: 'monthly', by_month_day: day }, found: at(m, 'rule:recur.monthly_day') };
  }
  if ((m = WEEKLY_PREFIX_RE.exec(text))) {
    const by_weekday = weekdaysOf(m[3] as string);
    const interval = m[1]?.startsWith('격주') ? 2 : m[2] ? Number(m[2]) : 1;
    if (by_weekday.length > 0 && interval >= 1 && interval <= 12) {
      const rec: Recurrence = { freq: 'weekly', by_weekday };
      if (interval > 1) rec.interval = interval;
      return { rec, found: at(m, 'rule:recur.weekly') };
    }
  }
  if ((m = WEEKLY_SUFFIX_RE.exec(text))) {
    const by_weekday = weekdaysOf(m[1] as string);
    if (by_weekday.length > 0) return { rec: { freq: 'weekly', by_weekday }, found: at(m, 'rule:recur.weekly') };
  }
  if ((m = DAILY_INTERVAL_RE.exec(text))) {
    const interval = Number(m[1]);
    if (interval >= 1 && interval <= 12) {
      const rec: Recurrence = { freq: 'daily' };
      if (interval > 1) rec.interval = interval;
      return { rec, found: at(m, 'rule:recur.daily') };
    }
  }
  if ((m = DAILY_RE.exec(text))) return { rec: { freq: 'daily' }, found: at(m, 'rule:recur.daily') };
  if ((m = YEARLY_RE.exec(text))) return { rec: { freq: 'yearly' }, found: at(m, 'rule:recur.yearly') };
  return null;
}

/** 끝 조건(D-09). 해석하지 못하면 null(끝 없음) */
function findEnd(text: string, nowIso: string): { until?: IsoDate; count?: number; found: Found } | null {
  const now = new Date(Date.parse(nowIso) + SEOUL_OFFSET_MS);
  const [ty, tm, td] = [now.getUTCFullYear(), now.getUTCMonth() + 1, now.getUTCDate()];
  const today = isoOf(ty, tm, td);
  let m: RegExpExecArray | null;
  if ((m = UNTIL_YEAR_MONTH_RE.exec(text))) {
    const [y, mo] = [Number(m[1]), Number(m[2])];
    if (mo >= 1 && mo <= 12) return { until: isoOf(y, mo, daysInMonth(y, mo)), found: at(m, 'rule:recur.until') };
  }
  if ((m = UNTIL_MONTH_DAY_RE.exec(text))) {
    const [mo, d] = [Number(m[2]), Number(m[3])];
    if (mo >= 1 && mo <= 12 && d >= 1) {
      const year = m[1] ? Number(m[1]) : ty + Number(isoOf(ty, mo, d) < today);
      if (d <= daysInMonth(year, mo)) return { until: isoOf(year, mo, d), found: at(m, 'rule:recur.until') };
    }
  }
  if ((m = UNTIL_MONTH_RE.exec(text))) {
    const mo = Number(m[1]);
    if (mo >= 1 && mo <= 12) {
      const y = mo >= tm ? ty : ty + 1;
      return { until: isoOf(y, mo, daysInMonth(y, mo)), found: at(m, 'rule:recur.until') };
    }
  }
  if ((m = UNTIL_YEAR_END_RE.exec(text))) return { until: isoOf(ty, 12, 31), found: at(m, 'rule:recur.until') };
  if ((m = COUNT_RE.exec(text))) {
    const count = Number(m[1]);
    if (count >= 1 && count <= 366) return { count, found: at(m, 'rule:recur.count') };
  }
  return null;
}

/** 반복 표현과 끝 조건을 recur 조각 하나로 낸다. 반복이 없으면 조각도 없다 */
export function extractRecur(n: Normalized, ctx: ParseContext): RecurrencePart[] {
  const repeat = findRepeat(n.text);
  if (!repeat) return [];
  const rec: Recurrence = { ...repeat.rec };
  const end = findEnd(n.text, ctx.now);
  const pieces = [repeat.found];
  if (end) {
    if (end.until) rec.until = end.until;
    else if (end.count) rec.count = end.count;
    pieces.push(end.found);
  }
  const part: RecurrencePart = {
    kind: 'recur',
    recurrence: rec,
    span: [Math.min(...pieces.map((p) => p.start)), Math.max(...pieces.map((p) => p.end))],
    reason: pieces.map((p) => p.rule).join(','),
    expressionSpans: pieces.map((p) => [p.start, p.end]),
  };
  return [part];
}