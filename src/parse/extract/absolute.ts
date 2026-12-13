/**
 * P4 절대 날짜·서수·기간 추출기. 명세: docs/wp/P4.md, 결정: D-08(지난 날짜), D-01(시간 표기)
 * 입력은 P1이 정규화한 문장(Normalized.text)이다. 날짜는 ctx.now의 Asia/Seoul 날짜 기준으로 센다.
 */
import type { Extractor, IsoDate, Part, Stated, Weekday } from '../../contracts';

type DatePart = Extract<Part, { kind: 'date' }>;

interface Ymd {
  y: number;
  m: number;
  d: number;
}

const DAY_MS = 86_400_000;
const SEOUL_OFFSET_MS = 9 * 3_600_000;

const pad = (n: number): string => String(n).padStart(2, '0');
const iso = ({ y, m, d }: Ymd): IsoDate => `${y}-${pad(m)}-${pad(d)}`;
const daysInMonth = (y: number, m: number): number => new Date(Date.UTC(y, m, 0)).getUTCDate();
/** 0=일 … 6=토 */
const dayOfWeek = ({ y, m, d }: Ymd): number => new Date(Date.UTC(y, m - 1, d)).getUTCDay();
const fromMs = (ms: number): Ymd => {
  const t = new Date(ms);
  return { y: t.getUTCFullYear(), m: t.getUTCMonth() + 1, d: t.getUTCDate() };
};
const addDays = (a: Ymd, n: number): Ymd => fromMs(Date.UTC(a.y, a.m - 1, a.d) + n * DAY_MS);
/** 달 더하기: 같은 날, 없으면 그 달 말일 */
const addMonths = (a: Ymd, n: number): Ymd => {
  const idx = a.y * 12 + (a.m - 1) + n;
  const y = Math.floor(idx / 12);
  const m = (idx % 12) + 1;
  return { y, m, d: Math.min(a.d, daysInMonth(y, m)) };
};
const nextMonth = (y: number, m: number): [number, number] => (m === 12 ? [y + 1, 1] : [y, m + 1]);

const KO_TO_INDEX: Record<string, number> = { 일: 0, 월: 1, 화: 2, 수: 3, 목: 4, 금: 5, 토: 6 };
const INDEX_TO_WEEKDAY: readonly Weekday[] = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'];
const ORDINAL: Record<string, number> = { 첫째: 1, 첫: 1, 첫번째: 1, 둘째: 2, 셋째: 3, 넷째: 4, 다섯째: 5, 마지막: -1 };

const WEEKDAY_SUFFIX = '(?: ?([월화수목금토일])요일)?';
/** `2027년 1월 3일`, `12월 16일 수요일` */
const FULL_DATE_RE = new RegExp(`(?<!\\d)(?:(\\d{4})년 ?)?(\\d{1,2})월 ?(\\d{1,2})일${WEEKDAY_SUFFIX}`, 'g');
/** `다음 달 15일` */
const MONTH_WORD_DATE_RE = new RegExp(`(이번|다음|다다음) ?달 ?(\\d{1,2})일${WEEKDAY_SUFFIX}`, 'g');
/** 월말 날짜는 서울 달력상의 실제 마지막 날로 계산한다. */
const MONTH_END_RE = /(?<![가-힣\d])(?:(이번|다음|다다음) ?달|(?:(\d{4})년 ?)?(\d{1,2})월|(매달|매월)) ?(?:말일|마지막 ?날)(?=$|[^가-힣]|에|엔|까지|부터|은|날|마다)/g;
/** `이번 달 마지막 금요일`, `3월 둘째 주 화요일` */
const ORDINAL_RE = /(?:(이번|다음|다다음) ?달|(?<!\d)(\d{1,2})월) ?(첫 ?번째|[1-5] ?번째|첫째|첫|둘째|셋째|넷째|다섯째|마지막) ?(?:주 ?)?([월화수목금토일])요일/g;
/** `3일 뒤`, `2주 후`, `1달 뒤`, `6개월 후`, `1년 뒤`, `5일 전` */
// `뒤로`·`전으로`·`후로`(`1시간 뒤로 미뤄 줘`)는 있는 일정을 옮기는 말이라 지금 기준 날짜가 아니다
const PERIOD_RE = /(?<!\d)(\d{1,3}) ?(주일|일|주|달|개월|년) ?(뒤|후|전)(?!으?로)/g;
/** `3시간 뒤`, `1시간 반 후`, `30분 후` */
const PERIOD_TIME_RE = /(?<!\d)(\d{1,3}) ?(?:시간(?: ?(반)| ?(\d{1,2})분)?|(분)) ?(뒤|후|전)(?!으?로)/g;
/**
 * `D일`만. 빈도·길이 표현은 날짜가 아니다:
 * `1일에 2번`(하루에 두 번), `1일 1회`, `2일마다`, `3일간`, `3일 동안`, `5일째`
 */
/** 여러 날에 걸치는 일정 낱말. `N일` 바로 뒤에 오면 기간일 수 있다 */
const MULTI_DAY_AFTER = /^ ?(?:휴가|연차|출장|여행|휴무|입원|병가)/;
const DAY_ONLY_RE = new RegExp(
  `(?<!\\d)(\\d{1,2})일(?! ?(?:간|동안|째|씩|마다|이내|안에|만에|뒤|후|전|에 ?\\d+ ?(?:번|회)|\\d+ ?(?:번|회)))${WEEKDAY_SUFFIX}`,
  'g',
);

/** 기간 표현 바로 앞에 와도 역산(P6)이 아닌 낱말: 날짜·시각 단어와 지시어·부사 */
const NOT_ANCHOR_WORDS = new Set([
  '오늘', '내일', '모레', '글피', '어제', '지금', '그', '이', '이번', '다음', '지난', '오전', '오후',
  '아침', '점심', '저녁', '밤', '새벽', '낮', '그럼', '그러면', '그냥', '약', '대략', '딱', '정확히',
  '한', '아마', '음', '어', '그리고', '그래서', '다시', '일단', '한번', '좀', '꼭', '부터', '지금부터',
]);

/** 기간 앞 낱말이 일정 명사면 P6 몫(`발표 2일 전`) */
function anchoredByNoun(before: string): boolean {
  const word = before.trimEnd().split(' ').pop() ?? '';
  if (word === '') return false;
  if (/^\d/.test(word) || /요일|욜$/.test(word) || /[,.!?]$/.test(word)) return false;
  return !NOT_ANCHOR_WORDS.has(word);
}

/** D-08: 연도 없는 M월 D일은 오늘 이후면 올해, 지났으면 내년. 없는 날짜면 null */
function resolveMonthDay(today: Ymd, month: number, day: number, year?: number): Ymd | null {
  if (month < 1 || month > 12 || day < 1) return null;
  const y = year ?? today.y;
  if (day > daysInMonth(y, month)) {
    if (year !== undefined) return null;
    // 연도를 말하지 않은 2월 29일은 윤년이 오는 해까지 본다
    for (let k = 1; k <= 8; k++) if (day <= daysInMonth(y + k, month)) return { y: y + k, m: month, d: day };
    return null;
  }
  const date = { y, m: month, d: day };
  if (year === undefined && iso(date) < iso(today)) return resolveMonthDay(today, month, day, y + 1);
  return date;
}

/** D-08: 월 없는 D일은 오늘 이후면 이번 달, 지났으면 다음 달. 그 달에 없으면 그 일이 있는 다음 달 */
function resolveDay(today: Ymd, day: number): Ymd | null {
  if (day < 1 || day > 31) return null;
  let [y, m] = [today.y, today.m];
  if (day < today.d) [y, m] = nextMonth(y, m);
  for (let k = 0; k < 12; k++) {
    if (day <= daysInMonth(y, m)) return { y, m, d: day };
    [y, m] = nextMonth(y, m);
  }
  return null;
}

/** 그 달의 n번째(−1이면 마지막) 요일 */
function nthWeekday(y: number, m: number, n: number, target: number): Ymd | null {
  const dim = daysInMonth(y, m);
  if (n === -1) {
    const lastDow = dayOfWeek({ y, m, d: dim });
    return { y, m, d: dim - ((lastDow - target + 7) % 7) };
  }
  const first = 1 + ((target - dayOfWeek({ y, m, d: 1 }) + 7) % 7);
  const d = first + 7 * (n - 1);
  return d <= dim ? { y, m, d } : null;
}

const MONTH_WORD_OFFSET: Record<string, number> = { 이번: 0, 다음: 1, 다다음: 2 };

/** 절대 날짜(`12월 15일`, `15일`), 서수 요일, 기간(`3일 뒤`, `3시간 뒤`)을 날짜(·시각) 조각으로 바꾼다 */
export const extractAbsolute: Extractor = (n, ctx) => {
  const text = n.text;
  const nowMs = Date.parse(ctx.now);
  const today = fromMs(nowMs + SEOUL_OFFSET_MS);
  const parts: Part[] = [];
  const used: [number, number][] = [];
  const free = (s: number, e: number): boolean => !used.some(([a, b]) => s < b && e > a);
  const take = (s: number, e: number): void => {
    used.push([s, e]);
  };
  const pushDate = (date: Ymd, span: [number, number], reason: string, stated?: Stated): void => {
    const part: DatePart = { kind: 'date', dates: [iso(date)], span, reason };
    if (stated && Object.keys(stated).length > 0) part.stated = stated;
    parts.push(part);
  };
  const weekdayOf = (ko: string | undefined): Stated => (ko ? { weekday: INDEX_TO_WEEKDAY[KO_TO_INDEX[ko] ?? 0] as Weekday } : {});

  // 1) 시간·분 기간: 지금 시각에 더한다
  for (const m of text.matchAll(PERIOD_TIME_RE)) {
    const span: [number, number] = [m.index, m.index + m[0].length];
    take(...span);
    if (anchoredByNoun(text.slice(0, m.index))) continue;
    const minutes = m[4] ? Number(m[1]) : Number(m[1]) * 60 + (m[2] ? 30 : m[3] ? Number(m[3]) : 0);
    const sign = m[5] === '전' ? -1 : 1;
    const at = nowMs + SEOUL_OFFSET_MS + sign * minutes * 60_000;
    const t = new Date(at);
    pushDate(fromMs(at), span, 'rule:absolute.offset_time');
    parts.push({
      kind: 'time',
      times: [`${pad(t.getUTCHours())}:${pad(t.getUTCMinutes())}`],
      ampm_assumed: false,
      span,
      reason: 'rule:absolute.offset_time',
    });
  }

  // 2) 일·주·달·년 기간
  for (const m of text.matchAll(PERIOD_RE)) {
    const span: [number, number] = [m.index, m.index + m[0].length];
    if (!free(...span)) continue;
    take(...span);
    if (anchoredByNoun(text.slice(0, m.index))) continue;
    const k = Number(m[1]) * (m[3] === '전' ? -1 : 1);
    const unit = m[2];
    const date =
      unit === '일' ? addDays(today, k) : unit === '주' || unit === '주일' ? addDays(today, 7 * k)
        : unit === '년' ? addMonths(today, 12 * k) : addMonths(today, k);
    pushDate(date, span, 'rule:absolute.period');
  }

  // 3) (YYYY년) M월 D일
  for (const m of text.matchAll(FULL_DATE_RE)) {
    const span: [number, number] = [m.index, m.index + m[0].length];
    if (!free(...span)) continue;
    take(...span);
    const month = Number(m[2]);
    const day = Number(m[3]);
    const date = resolveMonthDay(today, month, day, m[1] ? Number(m[1]) : undefined);
    if (date) pushDate(date, span, 'rule:absolute.month_day', { month, day, ...weekdayOf(m[4]) });
  }

  // 4) 이번 달/다음 달 D일
  for (const m of text.matchAll(MONTH_WORD_DATE_RE)) {
    const span: [number, number] = [m.index, m.index + m[0].length];
    if (!free(...span)) continue;
    take(...span);
    const base = addMonths({ ...today, d: 1 }, MONTH_WORD_OFFSET[m[1] as string] ?? 0);
    const day = Number(m[2]);
    if (day >= 1 && day <= daysInMonth(base.y, base.m))
      pushDate({ ...base, d: day }, span, 'rule:absolute.month_word', { day, ...weekdayOf(m[3]) });
  }

  for (const m of text.matchAll(MONTH_END_RE)) {
    const span: [number, number] = [m.index, m.index + m[0].length];
    if (!free(...span)) continue;
    // `매달 말일`: 반복 자체는 계약(by_month_day 1~31)으로 나타낼 수 없어 P5가 내지 않지만, 첫 회차는 이번 달 말일이다
    const month = m[1] || m[4]
      ? addMonths({ ...today, d: 1 }, m[1] ? (MONTH_WORD_OFFSET[m[1]] ?? 0) : 0)
      : { y: m[2] ? Number(m[2]) : today.y + Number(Number(m[3]) < today.m), m: Number(m[3]) };
    if (month.m < 1 || month.m > 12) continue;
    take(...span);
    pushDate({ ...month, d: daysInMonth(month.y, month.m) }, span, 'rule:absolute.month_end');
  }

  // 5) 서수 요일
  for (const m of text.matchAll(ORDINAL_RE)) {
    const span: [number, number] = [m.index, m.index + m[0].length];
    if (!free(...span)) continue;
    take(...span);
    const ordinal = m[3] ?? '';
    const nth = ORDINAL[ordinal.replace(' ', '')] ?? Number(ordinal[0]);
    const target = KO_TO_INDEX[m[4] as string] ?? 0;
    let date: Ymd | null;
    if (m[1]) {
      const base = addMonths({ ...today, d: 1 }, MONTH_WORD_OFFSET[m[1]] ?? 0);
      date = nthWeekday(base.y, base.m, nth, target);
    } else {
      const month = Number(m[2]);
      if (month < 1 || month > 12) continue;
      date = nthWeekday(today.y, month, nth, target);
      if (!date || iso(date) < iso(today)) date = nthWeekday(today.y + 1, month, nth, target);
    }
    if (date) pushDate(date, span, 'rule:absolute.ordinal', { weekday: INDEX_TO_WEEKDAY[target] as Weekday });
  }

  // 6) D일만
  for (const m of text.matchAll(DAY_ONLY_RE)) {
    const span: [number, number] = [m.index, m.index + m[0].length];
    if (!free(...span)) continue;
    take(...span);
    const day = Number(m[1]);
    // `이틀 휴가`는 P1(D-07)에서 `2일 휴가`가 된다. 날수 단어 크기(1~10, 15)에 여러 날 일정 낱말이 이어지면
    // 날짜(2일)인지 기간(이틀)인지 알 수 없으므로 날짜로 확정하지 않는다(후보 없음 → 모델 값 + 확인 문장)
    if (!m[2] && (day <= 10 || day === 15) && MULTI_DAY_AFTER.test(text.slice(span[1]))) continue;
    const date = resolveDay(today, day);
    if (date) pushDate(date, span, 'rule:absolute.day', { day, ...weekdayOf(m[2]) });
  }

  return parts.sort((a, b) => a.span[0] - b.span[0]);
};