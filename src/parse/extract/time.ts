/**
 * P2 시각 추출기. 명세: docs/wp/P2.md, 결정: D-04(오전·오후), D-05(길이와 끝 시각)
 * 입력은 P1이 정규화한 문장(Normalized.text)이다. 숫자는 이미 아라비아 숫자다.
 */
import type { Extractor, Part, Rules } from '../../contracts';

type TimePart = Extract<Part, { kind: 'time' }>;
type DurationPart = Extract<Part, { kind: 'duration' }>;

const AM_MARKERS = new Set(['오전', '아침', '새벽']);
const MARKER_BEFORE = /(오전|아침|새벽|오후|낮|저녁|밤) ?$/;
/**
 * `H시`, `H시 반`, `H시 M분`. `시간`은 제외.
 * `H시 M분 전`(4번 묶음)은 'H시 M분'과 'H시 되기 M분 전' 두 뜻이라 둘 다 후보로 낸다
 */
const CLOCK_RE = /(?<!\d)(\d{1,2})시(?!간)(?: ?(반)| ?(\d{1,2})분( ?전(?=$|[^가-힣]|에|엔|까지))?)?|정오|자정/g;
const DURATION_RE = /(?<!\d)(\d{1,3})시간(?: ?(반)| ?(\d{1,2})분)?|(?<!\d)(\d{1,4})분/g;
/** 기간 오프셋과 일정 변경의 이동량(`30분 앞당겨`, `30분 일찍`)은 일정 길이가 아니다. */
const NOT_DURATION_AFTER = /^ ?(?:뒤|후|전|마다|앞당(?:기|겨)|당(?:기|겨)|늦(?:추|춰|게)|미(?:루|뤄)|일찍|빨리|먼저)/;
/** 두 시각 사이: `3시부터 5시까지`, `3시~5시`, `3시에서 5시` */
const RANGE_BETWEEN = /^ ?(?:부터|에서|~|-) ?$/;

interface Clock {
  start: number;
  end: number;
  /** 0시부터의 분. 다음 날이면 24*60 이상 */
  minutes: number;
  marked: boolean;
  assumed: boolean;
  rule: string;
  /** 표지어 없는 1~12시 원래 값(범위 끝 계산용) */
  rawMinutes: number;
  /** 뜻이 둘인 시각의 다른 해석(분). 있으면 후보 2개로 내서 묻게 한다 */
  alt?: number;
}

const pad = (n: number): string => String(n).padStart(2, '0');
const hhmm = (minutes: number): string => {
  const m = ((minutes % 1440) + 1440) % 1440;
  return `${pad(Math.floor(m / 60))}:${pad(m % 60)}`;
};

/** 표지어·규칙으로 시를 24시간제 분으로 바꾼다(D-04) */
function resolveClock(hour: number, minute: number, marker: string | undefined, rules: Rules): Omit<Clock, 'start' | 'end'> {
  const raw = hour * 60 + minute;
  const base = { rawMinutes: raw, marked: marker !== undefined };
  if (hour === 24) return { ...base, minutes: 1440 + minute, assumed: false, rule: 'rule:time.24h' };
  if (hour === 0 || hour > 12) return { ...base, minutes: raw, assumed: false, rule: 'rule:time.24h' };
  if (hour === 12) {
    // '오전 12시'는 0시(규정)와 낮 12시(입말) 두 뜻으로 쓰인다. 하나로 확정하지 않는다
    if (marker === '오전') return { ...base, minutes: minute, alt: 720 + minute, assumed: false, rule: 'rule:time.am12_ambiguous' };
    if (marker === '밤' || marker === '새벽') return { ...base, minutes: 1440 + minute, assumed: false, rule: 'rule:time.midnight' };
    return { ...base, minutes: raw, assumed: false, rule: 'rule:time.noon' };
  }
  if (marker !== undefined) {
    // 표지어의 관용 범위: '밤 1시'는 새벽 1시, '낮 11시'는 오전 11시
    if (marker === '밤' && hour <= 5) return { ...base, minutes: 1440 + raw, assumed: false, rule: 'rule:time.marker' };
    if (marker === '낮' && hour >= 8) return { ...base, minutes: raw, assumed: false, rule: 'rule:time.marker' };
    const pm = !AM_MARKERS.has(marker);
    return { ...base, minutes: pm ? raw + 720 : raw, assumed: false, rule: 'rule:time.marker' };
  }
  const range = rules.ampm_default.find((r) => hour >= r.from && hour <= r.to);
  const pm = range?.ampm === 'pm';
  return { ...base, minutes: pm ? raw + 720 : raw, assumed: true, rule: 'rule:time.ampm_default' };
}

function findClocks(text: string, rules: Rules): Clock[] {
  const clocks: Clock[] = [];
  for (const m of text.matchAll(CLOCK_RE)) {
    const end = m.index + m[0].length;
    if (m[0] === '정오') {
      clocks.push({ start: m.index, end, minutes: 720, rawMinutes: 720, marked: true, assumed: false, rule: 'rule:time.noon' });
      continue;
    }
    if (m[0] === '자정') {
      clocks.push({ start: m.index, end, minutes: 1440, rawMinutes: 0, marked: true, assumed: false, rule: 'rule:time.midnight' });
      continue;
    }
    const hour = Number(m[1]);
    const minute = m[2] ? 30 : m[3] ? Number(m[3]) : 0;
    if (hour > 24 || minute > 59) continue;
    const before = MARKER_BEFORE.exec(text.slice(0, m.index));
    const marker = before?.[1];
    const start = before ? m.index - before[0].length : m.index;
    const clock: Clock = { start, end, ...resolveClock(hour, minute, marker, rules) };
    if (m[4] && minute >= 1 && minute <= 30 && clock.alt === undefined) {
      clock.alt = clock.minutes - 2 * minute;
      clock.rule = 'rule:time.minutes_before_ambiguous';
    }
    clocks.push(clock);
  }
  return clocks;
}

function timePart(c: Clock, rule = c.rule): TimePart {
  const part: TimePart = {
    kind: 'time',
    times: c.alt === undefined ? [hhmm(c.minutes)] : [hhmm(c.minutes), hhmm(c.alt)],
    ampm_assumed: c.assumed,
    span: [c.start, c.end],
    reason: rule,
  };
  if (c.minutes >= 1440) part.next_day = true;
  return part;
}

/** 범위 끝 시각(분). 표지어 없는 끝이 시작보다 이르면 12시간씩 더한다(D-05) */
function rangeEnd(a: Clock, b: Clock): number {
  let end = b.marked || b.rawMinutes >= 13 * 60 ? b.minutes : b.rawMinutes;
  const step = b.marked ? 1440 : 720;
  while (end <= a.minutes) end += step;
  return end;
}

/** 시간대 단어(`저녁에`, `퇴근 후`)만 있을 때 규칙의 time_words로 시각을 낸다 */
function findTimeWord(text: string, rules: Rules): TimePart | null {
  let best: TimePart | null = null;
  for (const [word, time] of Object.entries(rules.time_words)) {
    let from = 0;
    for (;;) {
      const i = text.indexOf(word, from);
      if (i < 0) break;
      from = i + 1;
      const prev = text[i - 1];
      const rest = text.slice(i + word.length);
      if (prev !== undefined && /[가-힣]/.test(prev)) continue;
      if (!/^(?:$|[^가-힣]|에|엔|부터|까지|쯤|때|중|경|무렵|즈음|으로|로|시간)/.test(rest)) continue;
      if (!best || i < best.span[0])
        best = { kind: 'time', times: [time], ampm_assumed: false, span: [i, i + word.length], reason: 'rule:time.time_words' };
      break;
    }
  }
  return best;
}

/** 시각(`time`)과 일정 길이(`duration`) 조각을 찾는다 */
export const extractTime: Extractor = (n, ctx) => {
  const text = n.text;
  const parts: Part[] = [];
  const clocks = findClocks(text, ctx.rules);
  const used: [number, number][] = [];

  for (let i = 0; i < clocks.length; i++) {
    const a = clocks[i] as Clock;
    const b = clocks[i + 1];
    if (b && RANGE_BETWEEN.test(text.slice(a.end, b.start))) {
      const until = /^ ?까지/.exec(text.slice(b.end));
      const end = b.end + (until ? until[0].length : 0);
      parts.push(timePart(a));
      const duration: DurationPart = {
        kind: 'duration',
        minutes: rangeEnd(a, b) - a.minutes,
        span: [b.start, end],
        reason: 'rule:time.range',
      };
      parts.push(duration);
      used.push([a.start, end]);
      i++;
      continue;
    }
    parts.push(timePart(a));
    used.push([a.start, a.end]);
  }

  for (const m of text.matchAll(DURATION_RE)) {
    const start = m.index;
    const end = start + m[0].length;
    if (used.some(([s, e]) => start < e && end > s)) continue;
    if (NOT_DURATION_AFTER.test(text.slice(end))) continue;
    const minutes = m[4] !== undefined ? Number(m[4]) : Number(m[1]) * 60 + (m[2] ? 30 : m[3] ? Number(m[3]) : 0);
    if (minutes <= 0) continue;
    parts.push({ kind: 'duration', minutes, span: [start, end], reason: 'rule:time.duration' });
  }

  if (clocks.length === 0) {
    const word = findTimeWord(text, ctx.rules);
    if (word) parts.push(word);
  }
  return parts;
};