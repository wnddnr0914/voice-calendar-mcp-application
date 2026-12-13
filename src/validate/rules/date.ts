/**
 * V1 검증 규칙(날짜·해석 8개). 명세: docs/wp/V1.md, 결정: D-03, D-28~D-32
 * 규칙은 ValidationContext만 읽는 순수 함수다. 날짜·시각 비교는 KST(+09:00) 기준이다.
 */
import type { Issue, IsoDate, Rule, ValidationContext, Weekday } from '../../contracts';

const DAY_MS = 86_400_000;
const KST_OFFSET_MS = 9 * 3_600_000;
const INDEX_TO_WEEKDAY: readonly Weekday[] = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'];

/** ISO 시각 → KST 날짜·시각·요일 */
function kst(iso: string): { date: IsoDate; time: string; minutes: number; weekday: Weekday; ms: number } {
  const ms = Date.parse(iso);
  const t = new Date(ms + KST_OFFSET_MS);
  const date = t.toISOString().slice(0, 10);
  const time = t.toISOString().slice(11, 16);
  return {
    date,
    time,
    minutes: t.getUTCHours() * 60 + t.getUTCMinutes(),
    weekday: INDEX_TO_WEEKDAY[t.getUTCDay()] as Weekday,
    ms,
  };
}

const addDays = (date: IsoDate, n: number): IsoDate =>
  new Date(Date.parse(`${date}T00:00:00Z`) + n * DAY_MS).toISOString().slice(0, 10);
const weekdayOfDate = (date: IsoDate): Weekday => INDEX_TO_WEEKDAY[new Date(`${date}T00:00:00Z`).getUTCDay()] as Weekday;

/** 공통: 삭제이거나 회차가 없으면(역산 기준을 못 찾음) 검사하지 않는다 */
const applies = (ctx: ValidationContext): boolean => ctx.action !== 'delete' && ctx.occurrences.length > 0;
const noUtterance = (ctx: ValidationContext): boolean => (ctx.utterance ?? '').trim() === '';
const isAllDay = (ctx: ValidationContext): boolean => ctx.proposed?.all_day === true;

/** 하나만 내는 규칙을 Rule로 감싼다 */
const rule =
  (check: (ctx: ValidationContext) => Issue | null): Rule =>
  (ctx) => {
    if (!applies(ctx)) return [];
    const issue = check(ctx);
    return issue ? [issue] : [];
  };

/** D-32: 끝 ≤ 시작, 종일 아닌데 24시간 초과, 종일인데 00:00 경계 아님 */
const invalidRange = rule((ctx) => {
  const allDay = isAllDay(ctx);
  for (const o of ctx.occurrences) {
    const s = kst(o.start);
    const e = kst(o.end);
    if (Number.isNaN(s.ms) || Number.isNaN(e.ms)) return { code: 'INVALID_RANGE', severity: 'block', detail: '시각 형식 오류' };
    if (e.ms <= s.ms) return { code: 'INVALID_RANGE', severity: 'block', detail: '끝이 시작보다 이르거나 같음' };
    if (!allDay && e.ms - s.ms > DAY_MS) return { code: 'INVALID_RANGE', severity: 'block', detail: '24시간 초과' };
    if (allDay && (s.time !== '00:00' || e.time !== '00:00'))
      return { code: 'INVALID_RANGE', severity: 'block', detail: '종일 일정이 00:00 경계가 아님' };
  }
  return null;
});

/** D-31: 첫 회차 시작 < now(종일이면 날짜 < 오늘) */
const pastTime = rule((ctx) => {
  const first = kst((ctx.occurrences[0] as { start: string }).start);
  const now = kst(ctx.now);
  if (isAllDay(ctx)) {
    return first.date < now.date ? { code: 'PAST_TIME', severity: 'block', detail: '지난 날짜' } : null;
  }
  if (first.ms >= now.ms) return null;
  return { code: 'PAST_TIME', severity: 'block', detail: '지난 시각', data: { suggested: addDays(first.date, 7) } };
});

/** 말한 일과 요일이 함께 있는 후보 중 요일이 맞지 않는 첫 후보 */
function weekdayMismatch(ctx: ValidationContext): Issue | null {
  for (const c of ctx.parsed) {
    const day = c.stated?.day;
    const stated = c.stated?.weekday;
    if (day === undefined || stated === undefined || c.date === undefined) continue;
    const actual = weekdayOfDate(c.date);
    if (actual === stated) continue;
    const diff = (INDEX_TO_WEEKDAY.indexOf(stated) - INDEX_TO_WEEKDAY.indexOf(actual) + 7) % 7;
    const nearest = diff <= 3 ? addDays(c.date, diff) : addDays(c.date, diff - 7);
    return {
      code: 'WEEKDAY_MISMATCH',
      severity: 'block',
      detail: '말한 날짜와 요일이 맞지 않음',
      candidates: [c.date, nearest],
      data: { stated_day: day, stated_weekday: stated, actual_weekday: actual },
    };
  }
  return null;
}

const weekdayMismatchRule = rule(weekdayMismatch);

const sameList = (a: readonly string[] | undefined, b: readonly string[] | undefined): boolean =>
  a !== undefined && b !== undefined && a.length === b.length && a.every((x, i) => x === b[i]);

/** 한 날짜에 서로 다른 시각 후보가 둘 이상이면 고르게 한다(data.reason 'time') */
function timeChoice(ctx: ValidationContext): Issue | null {
  const timed = ctx.parsed.filter((c) => c.date !== undefined && c.time !== undefined);
  const dates = new Set(timed.map((c) => c.date));
  const times = [...new Set(timed.map((c) => c.time as string))];
  if (dates.size !== 1 || times.length < 2) return null;
  const date = [...dates][0] as IsoDate;
  return {
    code: 'PARSER_DISAGREE',
    severity: 'block',
    detail: '같은 날 시각 후보가 여럿',
    candidates: times.map((t) => `${date}T${t}`),
    data: { reason: 'time', date, times },
  };
}

/** D-03: 해석기 후보와 모델 값 비교 */
const parserDisagree = rule((ctx) => {
  if (noUtterance(ctx)) return null;
  // 월말은 고정 일자로 표현할 수 없고 음력 생일은 음력 묶음으로만 등록한다.
  if (ctx.action === 'create') {
    const text = ctx.utterance ?? '';
    if (/(?:매달|매월)\s*(?:말일|마지막\s*날)/.test(text)) {
      return { code: 'PARSER_DISAGREE', severity: 'block', detail: '월말 반복 미지원', data: { reason: 'month_end' } };
    }
    if (!ctx.lunar && /음력/.test(text) && /매년|해마다|매해/.test(text)) {
      return { code: 'PARSER_DISAGREE', severity: 'block', detail: '음력 반복 확인 필요', data: { reason: 'mismatch', lunar_required: true } };
    }
  }
  if (ctx.parsed.length === 0) return null;
  if (weekdayMismatch(ctx)) return null; // 질문은 하나만
  const first = kst((ctx.occurrences[0] as { start: string }).start);

  // 같은 날짜에 사용자가 말한 시각 후보가 둘 이상(`세 시 아니면 네 시`, `오전 12시`, `3시 10분 전`):
  // 모델이 그중 하나를 골랐어도 사용자가 고르기 전에는 확인 단계로 넘기지 않는다.
  // 정정(`세 시 아니 네 시`)과 구간(`세 시부터 네 시까지`)은 해석기가 후보 하나로 내므로 여기에 오지 않는다.
  const choice = timeChoice(ctx);
  if (choice) return choice;

  // 음력 날짜를 말했는데 모델이 음력 묶음(lunar) 대신 양력 반복으로 보냈으면 해마다 날짜가 틀어진다
  const lunarCandidates = ctx.parsed.filter((c) => c.lunar !== undefined && c.date !== undefined);
  if (lunarCandidates.length > 0 && ctx.lunar === undefined && (ctx.model_occurrence_dates?.length ?? 0) > 1) {
    return {
      code: 'PARSER_DISAGREE',
      severity: 'block',
      detail: '음력 날짜를 양력 반복으로 보냄',
      candidates: lunarCandidates.map((c) => c.date as string),
      data: { reason: 'mismatch' },
    };
  }

  // 반복: 앞 12회 날짜가 같은 후보가 하나라도 있으면 통과
  const recurring = ctx.parsed.filter((c) => c.occurrence_dates !== undefined);
  if (ctx.model_occurrence_dates !== undefined && recurring.length > 0) {
    if (recurring.some((c) => sameList(c.occurrence_dates, ctx.model_occurrence_dates))) return null;
    return {
      code: 'PARSER_DISAGREE',
      severity: 'block',
      detail: '반복 회차가 해석과 다름',
      candidates: recurring.flatMap((c) => (c.date ? [c.date] : [])),
      data: { reason: 'mismatch' },
    };
  }

  // 역산 후보에 날짜가 없으면(T3가 못 채움) 비교하지 않는다
  const dated = ctx.parsed.filter((c) => c.date !== undefined);
  if (dated.length === 0) return null;
  const labels = [...new Set(dated.map((c) => (c.time ? `${c.date}T${c.time}` : (c.date as string))))];

  const dates = new Set(dated.map((c) => c.date));
  if (dates.size >= 2) {
    const reasons = dated.map((c) => c.reason).join(',');
    const reason = reasons.includes('week_start') ? 'week_start' : reasons.includes('same_weekday') ? 'same_weekday' : 'other';
    return { code: 'PARSER_DISAGREE', severity: 'block', detail: '해석 후보가 여럿', candidates: labels, data: { reason } };
  }

  if (dated.some((c) => c.date === first.date && (c.time === undefined || c.time === first.time))) return null;
  const c = dated[0] as (typeof dated)[number];
  if (c.date !== first.date && c.reason.split(',').includes('rule:combine.implicit_date')) {
    return { code: 'PARSER_DISAGREE', severity: 'block', detail: '날짜 재확인 필요', data: { reason: 'mismatch', date_required: true } };
  }
  if (c.date === first.date && c.time !== undefined && c.ampm_assumed) {
    const [h, m] = c.time.split(':').map(Number) as [number, number];
    if (Math.abs(h * 60 + m - first.minutes) === 720) {
      return {
        code: 'PARSER_DISAGREE',
        severity: 'block',
        detail: '오전·오후가 해석과 반대',
        candidates: labels,
        data: { reason: 'ampm', hour: Math.floor(first.minutes / 60) },
      };
    }
  }
  return { code: 'PARSER_DISAGREE', severity: 'block', detail: '해석과 다름', candidates: labels, data: { reason: 'mismatch' } };
});

/** 해석기가 오전·오후를 추정했고 모델도 같은 쪽을 골랐다 */
const ampmAssumed = rule((ctx) => {
  if (ctx.parsed.length !== 1) return null;
  const c = ctx.parsed[0];
  if (!c?.ampm_assumed || c.time === undefined) return null;
  const first = kst((ctx.occurrences[0] as { start: string }).start);
  if (c.time !== first.time) return null;
  return { code: 'AMPM_ASSUMED', severity: 'warn', detail: '오전·오후 추정', data: { ampm: first.minutes >= 720 ? 'pm' : 'am' } };
});

/** D-28: 시작이 지금부터 365일 이상 뒤 */
const farFuture = rule((ctx) => {
  const first = Date.parse((ctx.occurrences[0] as { start: string }).start);
  return first >= Date.parse(ctx.now) + 365 * DAY_MS ? { code: 'FAR_FUTURE', severity: 'warn', detail: '1년 이상 뒤' } : null;
});

/** D-29: 말한 일이 1~9, 11~19, 21~29 */
const confusableDay = rule((ctx) => {
  if (noUtterance(ctx)) return null;
  for (const c of ctx.parsed) {
    const day = c.stated?.day;
    if (day !== undefined && day >= 1 && day <= 29 && day % 10 !== 0)
      return { code: 'CONFUSABLE_DAY', severity: 'warn', detail: '혼동하기 쉬운 날짜', data: { day } };
  }
  return null;
});

/** D-30: 원문이 비었거나 공백뿐 */
const noUtteranceRule = rule((ctx) =>
  noUtterance(ctx) ? { code: 'NO_UTTERANCE', severity: 'warn', detail: '원문 누락' } : null,
);

/** V1 규칙 8개 */
export const dateRules: readonly Rule[] = [
  invalidRange,
  pastTime,
  weekdayMismatchRule,
  parserDisagree,
  ampmAssumed,
  farFuture,
  confusableDay,
  noUtteranceRule,
];
