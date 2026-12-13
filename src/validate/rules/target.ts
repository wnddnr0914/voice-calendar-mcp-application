/**
 * V2 검증 규칙(대상·반복·음력 8개). 명세: docs/wp/V2.md, 결정: D-10~D-14, D-34
 * 규칙은 ValidationContext만 읽는 순수 함수다. 일정 제목(title)은 untrusted 값이라 그대로 담기만 하고 판단에 쓰지 않는다.
 */
import type { CalEvent, Issue, IsoDate, Rule, ValidationContext } from '../../contracts';

const KST_OFFSET_MS = 9 * 3_600_000;
const kstDate = (iso: string): IsoDate => new Date(Date.parse(iso) + KST_OFFSET_MS).toISOString().slice(0, 10);

/** 문장용 일정 요약(시작 순 앞 3개) */
const firstThree = (events: readonly CalEvent[]) =>
  [...events]
    .sort((a, b) => Date.parse(a.start) - Date.parse(b.start))
    .slice(0, 3)
    .map((e) => ({ id: e.id, title: e.title, start: e.start }));

const isEdit = (ctx: ValidationContext): boolean => ctx.action === 'update' || ctx.action === 'delete';
const one = (issue: Issue | null): Issue[] => (issue ? [issue] : []);

/** 역산 기준 일정을 못 찾음(D-12) */
const anchorNotFound: Rule = (ctx) =>
  one(
    ctx.anchor && (ctx.anchor_matches ?? []).length === 0
      ? { code: 'ANCHOR_NOT_FOUND', severity: 'block', detail: '기준 일정 없음', data: { query: ctx.anchor.query } }
      : null,
  );

/** 역산 기준 일정이 여럿(D-12) */
const anchorAmbiguous: Rule = (ctx) => {
  const matches = ctx.anchor_matches ?? [];
  if (!ctx.anchor || matches.length < 2) return [];
  return [
    {
      code: 'ANCHOR_AMBIGUOUS',
      severity: 'block',
      detail: '기준 일정이 여럿',
      candidates: matches.map((e) => e.id),
      data: { query: ctx.anchor.query, matches: firstThree(matches) },
    },
  ];
};

/** 수정·삭제 대상 없음(D-13) */
const targetNotFound: Rule = (ctx) => {
  if (!isEdit(ctx) || (ctx.target_matches ?? []).length > 0) return [];
  const q = ctx.target_query ?? {};
  return [{ code: 'TARGET_NOT_FOUND', severity: 'block', detail: '대상 일정 없음', data: { query: q.query, date: q.date } }];
};

/** 수정·삭제 대상이 여럿(D-13) */
const ambiguousTarget: Rule = (ctx) => {
  const matches = ctx.target_matches ?? [];
  if (!isEdit(ctx) || matches.length < 2) return [];
  const q = ctx.target_query ?? {};
  const sorted = [...matches].sort((a, b) => Date.parse(a.start) - Date.parse(b.start));
  return [
    {
      code: 'AMBIGUOUS_TARGET',
      severity: 'block',
      detail: '대상 일정이 여럿',
      candidates: sorted.map((e) => e.id),
      data: { query: q.query, date: q.date, matches: firstThree(sorted) },
    },
  ];
};

/** 반복 회차가 대상인데 범위를 말하지 않음(D-14) */
const recurrenceScope: Rule = (ctx) => {
  const matches = ctx.target_matches ?? [];
  if (!isEdit(ctx) || matches.length !== 1 || ctx.scope !== undefined) return [];
  return one(matches[0]?.recurring_event_id ? { code: 'RECURRENCE_SCOPE', severity: 'block', detail: '반복 범위 없음' } : null);
};

/** 반복 회차 중 오늘부터 1년 안의 공휴일(D-11) */
const recurrenceHoliday: Rule = (ctx) => {
  if (ctx.action === 'delete' || !ctx.proposed?.recurrence) return [];
  const today = kstDate(ctx.now);
  const limit = `${Number(today.slice(0, 4)) + 1}${today.slice(4)}`;
  const names = new Map(ctx.holidays.map((h) => [h.date, h.name]));
  const dates = [...new Set(ctx.occurrences.map((o) => kstDate(o.start)))]
    .filter((d) => d >= today && d < limit && names.has(d))
    .sort();
  if (dates.length === 0) return [];
  return [
    {
      code: 'RECURRENCE_HOLIDAY',
      severity: 'warn',
      detail: '반복 회차에 공휴일',
      data: { dates, names: dates.map((d) => names.get(d)) },
    },
  ];
};

/** 반복에 끝이 없음(D-09) */
const recurrenceNoEnd: Rule = (ctx) => {
  const r = ctx.proposed?.recurrence;
  if (ctx.action === 'delete' || !r || r.until !== undefined || r.count !== undefined) return [];
  return [{ code: 'RECURRENCE_NO_END', severity: 'warn', detail: '반복 끝 없음' }];
};

/** 음력 변환 상한을 넘는 해(D-34) */
const lunarOutOfRange: Rule = (ctx) => {
  const l = ctx.lunar;
  if (!l || !l.requested_years.some((y) => y > l.max_year)) return [];
  return [
    {
      code: 'LUNAR_OUT_OF_RANGE',
      severity: 'block',
      detail: '음력 변환 범위 밖',
      data: { max_year: l.max_year, requested_years: l.requested_years },
    },
  ];
};

/** V2 규칙 8개 */
export const targetRules: readonly Rule[] = [
  anchorNotFound,
  anchorAmbiguous,
  targetNotFound,
  ambiguousTarget,
  recurrenceScope,
  recurrenceHoliday,
  recurrenceNoEnd,
  lunarOutOfRange,
];
