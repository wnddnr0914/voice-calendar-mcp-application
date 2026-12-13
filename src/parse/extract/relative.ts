/**
 * P3 상대 날짜 추출기. 명세: docs/wp/P3.md, 결정: D-02(주 시작), D-03(후보 여럿), D-08(지난 날짜)
 * 입력은 P1이 정규화한 문장(Normalized.text)이다. 날짜는 ctx.now의 Asia/Seoul 날짜 기준으로 센다.
 */
import type { Extractor, IsoDate, ParseContext, Part, Weekday } from '../../contracts';

type DatePart = Extract<Part, { kind: 'date' }>;

const DAY_MS = 86_400_000;
const SEOUL_OFFSET_MS = 9 * 3_600_000;

/** ctx.now의 서울 날짜를 1970-01-01부터 센 날 수로. 실행 환경 시간대와 무관하다 */
const seoulDayNumber = (now: string): number => Math.floor((Date.parse(now) + SEOUL_OFFSET_MS) / DAY_MS);
const isoDate = (day: number): IsoDate => new Date(day * DAY_MS).toISOString().slice(0, 10);
/** 0=일 … 6=토 */
const dayOfWeek = (day: number): number => new Date(day * DAY_MS).getUTCDay();

const KO_TO_INDEX: Record<string, number> = { 일: 0, 월: 1, 화: 2, 수: 3, 목: 4, 금: 5, 토: 6 };
const INDEX_TO_WEEKDAY: readonly Weekday[] = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'];
const WEEK_OFFSET: Record<string, number> = { 이번: 0, 다음: 1, 다다음: 2, 지난: -1, 저번: -1 };

const DAY_WORD_RE = /(?<![가-힣])(오늘|내일|모레|글피)/g;
const DAY_WORD_OFFSET: Record<string, number> = { 오늘: 0, 내일: 1, 모레: 2, 글피: 3 };
/** `다음 주 화요일`, `다음 주 화`, `다음 주 화욜` */
const WEEK_RE = /(?<![가-힣])(다다음|이번|다음|지난|저번) ?주 ?([월화수목금토일])(요일|욜)?(?=$|[^가-힣]|에|엔|은|는|도|까지|부터|날)/g;
/** `2주 뒤 화요일`, `3주 후에 금요일`: N주 뒤 그 주의 요일(`1주 뒤` = `다음 주`) */
const WEEKS_LATER_RE = /(?<!\d)(\d{1,2}) ?주(?:일)? ?(?:뒤|후)(?:에)? ([월화수목금토일])(요일|욜)?(?=$|[^가-힣]|에|엔|은|는|도|까지|부터|날)/g;
/** `이번 주말`, `다음 주말`, `주말에`: 토·일 두 날이 후보(물어서 정한다) */
const WEEKEND_RE = /(?<![가-힣])(?:(다다음|이번|다음) ?)?주말(?=$|[^가-힣]|에|엔|은|는|도|까지|부터|쯤)/g;
/** 주 표현 없는 요일: `화요일에`, `금욜` */
const WEEKDAY_RE = /(?<![가-힣])([월화수목금토일])(?:요일|욜)/g;
/** 바로 앞이 `16일 `이면 날짜에 붙은 요일이라 P4가 맡는다 */
const DATE_BEFORE = /\d일 ?$/;

/** 주 시작 기준으로 k주 뒤 그 요일의 날 수 */
function weekDay(today: number, k: number, target: number, start: 'monday' | 'sunday'): number {
  const shift = start === 'monday' ? 1 : 0;
  const weekStart = today - ((dayOfWeek(today) - shift + 7) % 7);
  return weekStart + 7 * k + ((target - shift + 7) % 7);
}

/** D-02: 두 기준으로 계산하고, 지난 후보는 버리되 모두 지났으면 남긴다 */
function weekCandidates(today: number, k: number, target: number, ctx: ParseContext): number[] {
  const primary = ctx.rules.week_start;
  const starts: ('monday' | 'sunday')[] = ctx.explicit.includes('week_start')
    ? [primary]
    : [primary, primary === 'monday' ? 'sunday' : 'monday'];
  const all = [...new Set(starts.map((s) => weekDay(today, k, target, s)))];
  const future = all.filter((d) => d >= today);
  return future.length > 0 ? future : all;
}

/** 오늘·내일·모레·글피, 이번 주/다음 주 + 요일, 요일만을 날짜 후보로 바꾼다 */
export const extractRelative: Extractor = (n, ctx) => {
  const text = n.text;
  const today = seoulDayNumber(ctx.now);
  const parts: DatePart[] = [];
  const used: [number, number][] = [];

  for (const m of text.matchAll(DAY_WORD_RE)) {
    const word = m[1] as string;
    parts.push({
      kind: 'date',
      dates: [isoDate(today + (DAY_WORD_OFFSET[word] ?? 0))],
      span: [m.index, m.index + m[0].length],
      reason: 'rule:relative.day_word',
    });
  }

  for (const m of text.matchAll(WEEK_RE)) {
    const target = KO_TO_INDEX[m[2] as string] ?? 0;
    const days = weekCandidates(today, WEEK_OFFSET[m[1] as string] ?? 0, target, ctx);
    const span: [number, number] = [m.index, m.index + m[0].length];
    used.push(span);
    parts.push({
      kind: 'date',
      dates: days.map(isoDate),
      stated: { weekday: INDEX_TO_WEEKDAY[target] as Weekday },
      span,
      reason: days.length > 1 ? 'rule:relative.week_start' : 'rule:relative.week',
    });
  }

  for (const m of text.matchAll(WEEKS_LATER_RE)) {
    const target = KO_TO_INDEX[m[2] as string] ?? 0;
    const days = weekCandidates(today, Number(m[1]), target, ctx);
    const span: [number, number] = [m.index, m.index + m[0].length];
    used.push(span);
    parts.push({
      kind: 'date',
      dates: days.map(isoDate),
      stated: { weekday: INDEX_TO_WEEKDAY[target] as Weekday },
      span,
      reason: days.length > 1 ? 'rule:relative.week_start' : 'rule:relative.weeks_later',
    });
  }

  for (const m of text.matchAll(WEEKEND_RE)) {
    const k = WEEK_OFFSET[m[1] ?? '이번'] ?? 0;
    // 주말은 토·일이 이어진 이틀이므로 월요일 시작 주로 센다
    const sat = weekDay(today, k, 6, 'monday');
    const all = [sat, sat + 1];
    const future = all.filter((d) => d >= today);
    const span: [number, number] = [m.index, m.index + m[0].length];
    used.push(span);
    parts.push({ kind: 'date', dates: (future.length ? future : all).map(isoDate), span, reason: 'rule:relative.weekend' });
  }

  for (const m of text.matchAll(WEEKDAY_RE)) {
    const start = m.index;
    const end = start + m[0].length;
    if (used.some(([s, e]) => start < e && end > s)) continue;
    if (DATE_BEFORE.test(text.slice(0, start))) continue;
    const target = KO_TO_INDEX[m[1] as string] ?? 0;
    const ahead = (target - dayOfWeek(today) + 7) % 7;
    const same = ahead === 0;
    parts.push({
      kind: 'date',
      dates: same ? [isoDate(today), isoDate(today + 7)] : [isoDate(today + ahead)],
      stated: { weekday: INDEX_TO_WEEKDAY[target] as Weekday },
      span: [start, end],
      reason: same ? 'rule:relative.same_weekday' : 'rule:relative.weekday',
    });
  }

  return parts.sort((a, b) => a.span[0] - b.span[0]);
};
