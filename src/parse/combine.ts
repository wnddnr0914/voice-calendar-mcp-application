/**
 * P7 해석 후보 조합. 명세: docs/wp/P7.md, 결정: D-42(후보 조합), D-08(지난 날짜), D-03(후보 여럿)
 * 추출기 조각들을 겹침 정리 → 날짜 × 시각 조합 → 지난 후보 버리기 → 같은 후보 합치기 순서로 후보로 만든다.
 */
import type { Candidate, HHmm, IsoDate, ParseContext, Part, Recurrence, Weekday } from '../contracts';
import type { RecurrencePart } from './extract/recur.js';

/** 추출기 순서(겹침이 같은 길이일 때 앞쪽이 이긴다) 표시가 붙은 조각 */
export interface TaggedPart {
  part: Part;
  /** 추출기 순서 0~5 */
  source: number;
}

type DatePart = Extract<Part, { kind: 'date' }>;
type TimePart = Extract<Part, { kind: 'time' }>;

const DAY_MS = 86_400_000;
const SEOUL_OFFSET_MS = 9 * 3_600_000;

const toDay = (date: IsoDate): number => Date.parse(`${date}T00:00:00Z`) / DAY_MS;
const fromDay = (day: number): IsoDate => new Date(day * DAY_MS).toISOString().slice(0, 10);
const addDays = (date: IsoDate, n: number): IsoDate => fromDay(toDay(date) + n);
const minutesOf = (t: HHmm): number => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
const overlaps = (a: [number, number], b: [number, number]): boolean => a[0] < b[1] && b[0] < a[1];
const inside = (a: [number, number], b: [number, number]): boolean => a[0] >= b[0] && a[1] <= b[1];

/** ctx.now의 서울 날짜와 0시부터의 분 */
function seoulNow(now: string): { today: IsoDate; minutes: number } {
  const t = new Date(Date.parse(now) + SEOUL_OFFSET_MS);
  return { today: t.toISOString().slice(0, 10), minutes: t.getUTCHours() * 60 + t.getUTCMinutes() };
}

/**
 * 겹치는 조각은 원문에서 더 긴 쪽을 남긴다(같으면 추출기 순서상 앞쪽).
 * 한 추출기가 같은 span으로 낸 조각들(예: P4의 `3시간 뒤` date+time)은 한 묶음으로 다룬다.
 * 반복 조각은 문장 넓게 걸치므로(반복 + 끝 조건) 겹침 판정에서 빼고 항상 남긴다.
 */
export function resolveOverlaps(tagged: readonly TaggedPart[]): TaggedPart[] {
  const groups = new Map<string, TaggedPart[]>();
  for (const t of tagged) {
    if (t.part.kind === 'recur') continue;
    const key = `${t.source}:${t.part.span[0]}:${t.part.span[1]}`;
    groups.set(key, [...(groups.get(key) ?? []), t]);
  }
  const ordered = [...groups.values()].sort((a, b) => {
    const [pa, pb] = [a[0] as TaggedPart, b[0] as TaggedPart];
    const len = pb.part.span[1] - pb.part.span[0] - (pa.part.span[1] - pa.part.span[0]);
    return len !== 0 ? len : pa.source - pb.source;
  });
  const kept: TaggedPart[][] = [];
  for (const g of ordered) {
    const span = (g[0] as TaggedPart).part.span;
    if (kept.some((k) => overlaps((k[0] as TaggedPart).part.span, span))) continue;
    kept.push(g);
  }
  return [...kept.flat(), ...tagged.filter((t) => t.part.kind === 'recur')];
}

const WEEKDAY_INDEX: Record<Weekday, number> = { SU: 0, MO: 1, TU: 2, WE: 3, TH: 4, FR: 5, SA: 6 };

/** 그 날이 반복 규칙에 맞는지(첫 회차 찾기용. interval은 첫 회차에 영향 없음) */
function matchesRecurrence(r: Recurrence, date: IsoDate): boolean {
  const day = toDay(date);
  const dow = new Date(day * DAY_MS).getUTCDay();
  const dom = Number(date.slice(8, 10));
  const inWeekdays = (r.by_weekday ?? []).some((w) => WEEKDAY_INDEX[w] === dow);
  switch (r.freq) {
    case 'daily':
      return true;
    case 'weekly':
      return inWeekdays;
    case 'monthly': {
      if (r.by_month_day !== undefined) return dom === r.by_month_day;
      if (!inWeekdays || r.by_set_pos === undefined) return false;
      const month = date.slice(0, 7);
      if (r.by_set_pos === -1) return addDays(date, 7).slice(0, 7) !== month;
      return Math.floor((dom - 1) / 7) + 1 === r.by_set_pos;
    }
    case 'yearly':
      return true;
  }
}

/** 첫 회차: 오늘 이후 처음 맞는 날. 오늘인데 시각이 이미 지났으면 다음 회차 */
function firstOccurrence(r: Recurrence, today: IsoDate, nowMinutes: number, time?: HHmm): IsoDate | null {
  for (let k = 0; k <= 400; k++) {
    const date = addDays(today, k);
    if (k === 0 && time !== undefined && minutesOf(time) <= nowMinutes) continue;
    if (matchesRecurrence(r, date)) return date;
  }
  return null;
}

interface Draft {
  date?: IsoDate;
  time?: HHmm;
  stated?: DatePart['stated'];
  ampm_assumed: boolean;
  reasons: string[];
}

/** 조각들을 해석 후보로 조합한다(D-42). 조각이 없으면 [] */
export function combine(tagged: readonly TaggedPart[], ctx: ParseContext): Candidate[] {
  const parts = resolveOverlaps(tagged).map((t) => t.part);
  const { today, minutes: nowMinutes } = seoulNow(ctx.now);

  const recur = parts.find((p): p is Extract<Part, { kind: 'recur' }> => p.kind === 'recur');
  // 반복 본문과 끝 조건에 속한 날짜 조각만 거른다. 그 사이에 말한 시작일은 남긴다.
  const expressionSpans = recur ? (recur as Partial<RecurrencePart>).expressionSpans ?? [recur.span] : [];
  const dateParts = parts.filter(
    (p): p is DatePart => p.kind === 'date' && !expressionSpans.some((span) => inside(p.span, span)),
  );
  const timeParts = parts.filter((p): p is TimePart => p.kind === 'time');
  const duration = parts.find((p) => p.kind === 'duration');
  const anchor = parts.find((p) => p.kind === 'anchor');
  const lunar = parts.find((p) => p.kind === 'lunar');

  if (!recur && !anchor && !lunar && dateParts.length === 0 && timeParts.length === 0) return [];

  const extra: Pick<Candidate, 'duration_min' | 'recurrence' | 'anchor' | 'lunar'> = {};
  const extraReasons: string[] = [];
  if (duration?.kind === 'duration') {
    extra.duration_min = duration.minutes;
    extraReasons.push(duration.reason);
  }
  if (recur) {
    extra.recurrence = recur.recurrence;
    extraReasons.push(recur.reason);
  }

  const times: { time?: HHmm; next_day: boolean; assumed: boolean; reason?: string }[] = timeParts.length
    ? timeParts.flatMap((p) => p.times.map((time) => ({ time, next_day: p.next_day === true, assumed: p.ampm_assumed, reason: p.reason })))
    : [{ next_day: false, assumed: false }];

  // 역산 후보: 날짜는 서버가 기준 일정으로 계산한다
  if (anchor?.kind === 'anchor') {
    const drafts: Draft[] = times.map((t) => ({
      ...(t.time ? { time: t.time } : {}),
      ampm_assumed: t.assumed,
      reasons: [anchor.reason, ...(t.reason ? [t.reason] : [])],
    }));
    return finish(drafts, { ...extra, anchor: anchor.anchor }, extraReasons, today, nowMinutes);
  }

  // 날짜 후보 목록
  let dates: { date: IsoDate; stated?: DatePart['stated']; reason: string }[] = [];
  if (lunar?.kind === 'lunar') {
    extra.lunar = { month: lunar.month, day: lunar.day, leap: lunar.leap };
    dates = lunar.dates.map((date) => ({ date, reason: lunar.reason }));
  } else if (dateParts.length > 0) {
    dates = dateParts.flatMap((p) => p.dates.map((date) => ({ date, ...(p.stated ? { stated: p.stated } : {}), reason: p.reason })));
  }

  const drafts: Draft[] = [];
  for (const t of times) {
    const timeFields = { ...(t.time ? { time: t.time } : {}), ampm_assumed: t.assumed };
    const timeReasons = t.reason ? [t.reason] : [];
    if (dates.length > 0) {
      for (const d of dates) {
        drafts.push({
          date: t.next_day ? addDays(d.date, 1) : d.date,
          ...timeFields,
          ...(d.stated ? { stated: d.stated } : {}),
          reasons: [d.reason, ...timeReasons],
        });
      }
    } else if (recur) {
      const first = firstOccurrence(recur.recurrence, today, nowMinutes, t.time);
      if (first) drafts.push({ date: first, ...timeFields, reasons: ['rule:combine.first_occurrence', ...timeReasons] });
    } else if (t.time) {
      // 시각만 있으면 오늘(아직 안 지났으면) 또는 내일
      let date = t.next_day ? addDays(today, 1) : today;
      if (!t.next_day && minutesOf(t.time) <= nowMinutes) date = addDays(today, 1);
      drafts.push({ date, ...timeFields, reasons: ['rule:combine.implicit_date', ...timeReasons] });
    }
  }
  return finish(drafts, extra, extraReasons, today, nowMinutes);
}

/** 지난 후보 버리기 → 같은 날짜·시각 합치기 → 신뢰도 1/후보 수 */
function finish(
  drafts: Draft[],
  extra: Pick<Candidate, 'duration_min' | 'recurrence' | 'anchor' | 'lunar'>,
  extraReasons: string[],
  today: IsoDate,
  nowMinutes: number,
): Candidate[] {
  const isPast = (d: Draft): boolean => {
    if (d.date === undefined) return false;
    if (d.date !== today) return d.date < today;
    return d.time !== undefined && minutesOf(d.time) <= nowMinutes;
  };
  const future = drafts.filter((d) => !isPast(d));
  const pool = future.length > 0 ? future : drafts;

  const merged = new Map<string, Draft>();
  for (const d of pool) {
    const key = `${d.date ?? ''}|${d.time ?? ''}`;
    const prev = merged.get(key);
    if (prev) prev.reasons.push(...d.reasons);
    else merged.set(key, { ...d, reasons: [...d.reasons] });
  }
  const list = [...merged.values()];
  return list.map((d) => {
    const c: Candidate = {
      ...(d.date ? { date: d.date } : {}),
      ...(d.time ? { time: d.time } : {}),
      ...extra,
      ...(d.stated ? { stated: d.stated } : {}),
      ampm_assumed: d.ampm_assumed,
      confidence: 1 / list.length,
      reason: [...new Set([...d.reasons, ...extraReasons])].join(','),
    };
    return c;
  });
}