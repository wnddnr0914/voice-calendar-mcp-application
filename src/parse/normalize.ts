/**
 * P1 정규화기. 명세: docs/wp/P1.md, 결정: docs/decisions.md D-06(말 정정)·D-07(수사 변환)
 *
 * 처리 순서(고정): 공백 정리 → 붙여 쓴 주 표현 띄우기 → 수사 변환 → 정정 적용.
 * 순수 함수다. ctx는 쓰지 않는다(시그니처 유지).
 */
import type { Correction, Normalize, Normalized } from '../contracts';

// ───────────────────────── 공통 도우미 ─────────────────────────

const isHangul = (ch: string | undefined): boolean => ch !== undefined && ch >= '가' && ch <= '힣';

/** 앞뒤 공백 제거, 연속 공백은 한 칸 */
const collapse = (s: string): string => s.trim().replace(/\s+/g, ' ');

// ───────────────────────── 2. 주 표현 띄우기 ─────────────────────────

/** `다음주` → `다음 주`, `다음주금요일` → `다음 주 금요일` */
const spaceWeekWords = (s: string): string =>
  s
    .replace(/(다다음|이번|다음|지난)주/g, '$1 주')
    .replace(/(다다음|이번|다음|지난) 주([월화수목금토일]요일)/g, '$1 주 $2');

// ───────────────────────── 3. 수사 변환 (D-07) ─────────────────────────

interface Hit {
  text: string;
  end: number;
}

/** 단어 첫머리에서 바꾸지 않을 표현. 예외 목록(D-07)과 수사로 시작하는 흔한 낱말 */
const PROTECTED = [
  '한번 더',
  '한 번 더',
  '하루 종일',
  '하루종일',
  '이번',
  '이따',
  '일정',
  '일단',
  '오늘',
  '삼일절',
  '사회',
  '구분',
  '일회용',
  '사분기',
  // 수사로 시작하지만 날짜·횟수가 아닌 낱말(오일 교환 → '5일'이면 날짜로 잡힌다)
  '오일 교환',
  '오일교환',
  '엔진 오일',
  '엔진오일',
  '육회',
];

/** 단위 바로 뒤에 붙어도 되는 글자(조사·접미사 첫 글자). 이 밖의 한글이 붙으면 다른 낱말로 본다 */
const FOLLOW_OK = new Set(
  // '나'·'든'은 고르는 말(`두 시나 다섯 시`, `세 시든 네 시든`): 바꾸지 않으면 한 시각만 남아 확정된다
  '에엔부까쯤경정반동만째씩마이은는을를도로으와과랑의내안전후뒤날차짜하밖남넘가께말초중순생치간요야나든'.split(''),
);

/** 단위 뒤 글자 검사. 다음 글자가 한글이 아니거나 조사면 통과 */
function followOk(text: string, end: number, unit: string): boolean {
  const next = text[end];
  if (!isHangul(next)) return true;
  if (unit === '월') {
    if (text.startsWith('요일', end)) return false;
    if (next === '달') return true; // '삼월달'
  }
  // '유월십일', '열시삼십분': 년·월·시 뒤에 한자어 수 구가 바로 이어짐
  if ((unit === '년' || unit === '월' || unit === '시') && matchSino(text, end) !== null) return true;
  return FOLLOW_OK.has(next as string);
}

/** `주`는 `주소`·`주말`·`이 주(이번 주)`와 헷갈리므로 기간 표현이 뒤따를 때만 바꾼다 */
const DURATION_FOLLOW = /^(?:$| ?(?:뒤|후|전|간|동안|째|차|마다|씩|만|이내|이상|이하|정도|쯤|내|안|에)|[^\s가-힣])/;
const durationFollow = (text: string, end: number): boolean => DURATION_FOLLOW.test(text.slice(end));
const RELATIVE_WEEK_FOLLOW = /^ ?(?:전|뒤|후)(?=$|[^가-힣]|에|쯤|로)/;

const DAY_WORDS: Record<string, number> = {
  하루: 1,
  이틀: 2,
  사흘: 3,
  나흘: 4,
  닷새: 5,
  엿새: 6,
  이레: 7,
  여드레: 8,
  아흐레: 9,
  열흘: 10,
  보름: 15,
};
const DAY_WORD_RE = /(하루|이틀|사흘|나흘|닷새|엿새|이레|여드레|아흐레|열흘|보름)/y;

function matchDayWord(s: string, i: number): Hit | null {
  DAY_WORD_RE.lastIndex = i;
  const m = DAY_WORD_RE.exec(s);
  if (!m) return null;
  const end = i + m[0].length;
  if (!followOk(s, end, '일')) return null;
  return { text: `${DAY_WORDS[m[1] as string]}일`, end };
}

const SPECIAL_MONTH_RE = /(유월|시월)/y;

function matchSpecialMonth(s: string, i: number): Hit | null {
  SPECIAL_MONTH_RE.lastIndex = i;
  const m = SPECIAL_MONTH_RE.exec(s);
  if (!m) return null;
  const end = i + m[0].length;
  if (!followOk(s, end, '월')) return null;
  return { text: m[1] === '유월' ? '6월' : '10월', end };
}

const NATIVE_TENS: Record<string, number> = { 열: 10, 스물: 20, 스무: 20, 서른: 30, 마흔: 40 };
const NATIVE_ONES: Record<string, number> = {
  한: 1,
  두: 2,
  세: 3,
  네: 4,
  다섯: 5,
  여섯: 6,
  일곱: 7,
  여덟: 8,
  아홉: 9,
};
/** 고유어 수사 + 단위. 단위는 긴 것부터(`시간`이 `시`보다 먼저) */
const NATIVE_RE = /(열|스물|스무|서른|마흔)?(?: ?(한|두|세|네|다섯|여섯|일곱|여덟|아홉))? ?(시간|개월|주일|시|번|달|주|해)/y;
const OLD_MONTH_RE = /(석|넉) ?달/y;

function matchNative(s: string, i: number): Hit | null {
  OLD_MONTH_RE.lastIndex = i;
  const old = OLD_MONTH_RE.exec(s);
  if (old) {
    const end = i + old[0].length;
    if (followOk(s, end, '달')) return { text: `${old[1] === '석' ? 3 : 4}달`, end };
  }
  NATIVE_RE.lastIndex = i;
  const m = NATIVE_RE.exec(s);
  if (!m || (m[1] === undefined && m[2] === undefined)) return null;
  const value = (m[1] ? (NATIVE_TENS[m[1]] ?? 0) : 0) + (m[2] ? (NATIVE_ONES[m[2]] ?? 0) : 0);
  const unit = m[3] as string;
  const end = i + m[0].length;
  if (unit === '시' && (value < 1 || value > 12)) return null;
  if (unit === '주' ? !durationFollow(s, end) : !followOk(s, end, unit)) return null;
  return { text: `${value}${unit}`, end };
}

const SINO_DIGIT: Record<string, number> = { 일: 1, 이: 2, 삼: 3, 사: 4, 오: 5, 육: 6, 칠: 7, 팔: 8, 구: 9 };
const SINO_NUMBER = /^(?:([이삼사오육칠팔구]?)천)?(?:([이삼사오육칠팔구]?)백)?(?:([이삼사오육칠팔구]?)십)?([일이삼사오육칠팔구])?$/;
const SINO_CHARS = new Set('일이삼사오육칠팔구십백천'.split(''));
const SINO_UNITS = ['개월', '주일', '일', '월', '분', '년', '주', '번', '회'];

/** 한자어 수사를 값으로. 올바른 수가 아니면 null (`일일`, `십십` 등) */
function parseSino(s: string): number | null {
  if (s === '') return null;
  const m = SINO_NUMBER.exec(s);
  if (!m) return null;
  const sec = (g: string | undefined): number => (g === undefined ? 0 : g === '' ? 1 : (SINO_DIGIT[g] ?? 0));
  return sec(m[1]) * 1000 + sec(m[2]) * 100 + sec(m[3]) * 10 + (m[4] ? (SINO_DIGIT[m[4]] ?? 0) : 0);
}

const sinoMax = (unit: string): number => (unit === '년' ? 9999 : unit === '월' ? 12 : 99);

function matchSino(s: string, i: number): Hit | null {
  let len = 0;
  while (SINO_CHARS.has(s[i + len] as string)) len++;
  // 가장 긴 수부터 줄여 가며 단위가 바로(또는 한 칸 띄고) 붙는지 본다: '삼십일일' → '삼십일'+'일'
  for (; len > 0; len--) {
    const numeral = s.slice(i, i + len);
    const value = parseSino(numeral);
    if (value === null) continue;
    let j = i + len;
    const spaced = s[j] === ' ';
    if (spaced) j++;
    const unit = SINO_UNITS.find((u) => s.startsWith(u, j));
    if (!unit) continue;
    const end = j + unit.length;
    if (value < 1 || value > sinoMax(unit)) return null;
    if (numeral === '이') {
      // '이'는 지시어(이 주, 이 분, 이번)와 겹친다
      if (unit === '번') return null;
      if (spaced && !(unit.startsWith('주') && RELATIVE_WEEK_FOLLOW.test(s.slice(end)))) return null;
      if ((unit === '분' || unit === '주일') && !durationFollow(s, end)) return null;
    }
    if (unit === '주' ? !durationFollow(s, end) : !followOk(s, end, unit)) return null;
    return { text: `${value}${unit}`, end };
  }
  return null;
}

/** 앞에서 이미 숫자로 바꾼 년·월·시 뒤에 붙은 한자어(`유월십일`, `열시삼십분`)는 단어 중간이어도 바꾼다 */
const AFTER_NUMBER_UNIT = /\d(?:년|월|시)$/;

/** 단위 앞의 수사만 아라비아 숫자로 바꾼다(D-07). 그 밖의 글자는 그대로 둔다 */
function convertNumerals(src: string): string {
  let out = '';
  let i = 0;
  while (i < src.length) {
    const ch = src[i] as string;
    if (isHangul(ch)) {
      const wordStart = !isHangul(src[i - 1]);
      if (wordStart) {
        const kept = PROTECTED.find((w) => src.startsWith(w, i));
        if (kept) {
          out += kept;
          i += kept.length;
          continue;
        }
      }
      const hit = wordStart
        ? (matchDayWord(src, i) ?? matchSpecialMonth(src, i) ?? matchNative(src, i) ?? matchSino(src, i))
        : AFTER_NUMBER_UNIT.test(out)
          ? matchSino(src, i)
          : null;
      if (hit) {
        out += hit.text;
        i = hit.end;
        continue;
      }
    }
    out += ch;
    i++;
  }
  return out;
}

// ───────────────────────── 4. 정정 적용 (D-06) ─────────────────────────

/** 정정 표지어. `아니지`·`아니라`(`3시가 아니라 4시`)는 D-06 목록에 더한 음성 변형이다 */
const MARKER =
  '(?:(?:아|어|음|앗)[,.!]?\\s+)?(?:아\\s아니다|그게\\s아니라|다시\\s말해(?:서)?|아니다|아니야|아니지|아니라|아니고|아니|말고|정정)';
/** 뒤에 이어지는 말이 있는 독립 표지어만 처리한다. */
const MARKER_RE = new RegExp('(?<![가-힣0-9])(?:' + MARKER + '(?:[,.!?]\\s*|\\s+))+(?=\\S)');
const SAME_CLAUSE = /^ ?(?:에|엔|은|는)? ?$/;

type PhraseKind = 'time' | 'month' | 'day' | 'week';

interface Phrase {
  kind: PhraseKind;
  start: number;
  end: number;
  text: string;
}

/** 날짜·시각의 단위 구. 시간대가 명시되면 해당 시각과 한 구로 읽는다. */
const PHRASE_RE =
  /(?<time>(?<![가-힣])(?:오전|오후|아침|새벽|낮|저녁|밤)(?: ?\d{1,2}시(?!간)(?: ?\d{1,2}분| ?반)?|(?=$|[^가-힣]|으로|로|에|이|가))|(?<!\d)\d{1,2}시(?!간)(?: ?\d{1,2}분| ?반)?|(?<![가-힣])(?:정오|자정))|(?<month>(?<!\d)(?:\d{4}년 ?)?\d{1,2}월(?!요일))|(?<day>(?<!\d)\d{1,2}일|(?<![가-힣])(?:(?:다다음|이번|다음|지난|저번) ?주 ?)?[월화수목금토일](?:요일|욜)|(?<![가-힣])(?:오늘|내일|모레|글피))|(?<week>(?<!\d)\d{1,2}주(?:일)?)/g;
const MERIDIEM = /^(?:오전|오후|아침|새벽|낮|저녁|밤) ?/;
const WEEK_PREFIX = /^(?:다다음|이번|다음|지난|저번) ?주 ?/;
const BARE_WEEKDAY = /^[월화수목금토일](?:요일|욜)$/;

function phrases(s: string): Phrase[] {
  return [...s.matchAll(PHRASE_RE)].map((m) => {
    const kind: PhraseKind = m.groups?.time ? 'time' : m.groups?.month ? 'month' : m.groups?.week ? 'week' : 'day';
    return { kind, start: m.index, end: m.index + m[0].length, text: m[0] };
  });
}

/** 새 표현에서 생략된 시간대·주 범위는 이전 표현의 해당 부분을 유지한다. */
function replacedRange(left: Phrase, right: Phrase): Phrase {
  let { start, end } = left;
  if (left.kind === 'time') {
    const before = MERIDIEM.exec(left.text)?.[0];
    const after = MERIDIEM.exec(right.text)?.[0];
    if (before && !after && /^\d/.test(right.text) && before.length < left.text.length) {
      start += before.length;
    } else if (before && after === right.text) {
      end = start + before.trimEnd().length;
    }
  } else if (left.kind === 'day' && BARE_WEEKDAY.test(right.text)) {
    start += WEEK_PREFIX.exec(left.text)?.[0].length ?? 0;
  }
  return { ...left, start, end, text: left.text.slice(start - left.start, end - left.start) };
}

/** 한 정정 구에서 함께 다시 말한 날짜와 시각도 각각 교체한다. */
function correctClause(left: string, right: string, region: string, corrections: Correction[]): string {
  const leftParts = phrases(left);
  const edits: { part: Phrase; to: string }[] = [];
  const kinds = new Set<PhraseKind>();
  let end = 0;
  for (const part of phrases(region)) {
    if ((edits.length && !SAME_CLAUSE.test(region.slice(end, part.start))) || kinds.has(part.kind)) break;
    const previous = leftParts.findLast((candidate) => candidate.kind === part.kind);
    if (!previous) break;
    const range = replacedRange(previous, part);
    let to = edits.length ? part.text : collapse(region.slice(0, part.end));
    if (part.kind === 'time' && MERIDIEM.exec(part.text)?.[0] === part.text && /^\d/.test(previous.text)) {
      to += ' ' + previous.text;
    }
    corrections.push({ from: range.text, to });
    edits.push({ part: range, to });
    kinds.add(part.kind);
    end = part.end;
  }
  let corrected = left;
  for (const { part, to } of edits.sort((a, b) => b.part.start - a.part.start)) {
    corrected = corrected.slice(0, part.start) + to + corrected.slice(part.end);
  }
  return collapse(corrected + ' ' + right.slice(end));
}

function applyCorrections(input: string): Normalized {
  const corrections: Correction[] = [];
  let text = input;
  for (;;) {
    const m = MARKER_RE.exec(text);
    if (!m) break;
    const left = text.slice(0, m.index).replace(/[\s,.]+$/, '');
    const right = text.slice(m.index + m[0].length);
    const nextMarker = MARKER_RE.exec(right);
    const region = nextMarker ? right.slice(0, nextMarker.index) : right;
    text = correctClause(left, right, region, corrections);
  }
  return { text, corrections };
}

// ───────────────────────── 공개 함수 ─────────────────────────

/** 음성 인식 문장을 추출기용 형태로 바꾼다: 수사는 숫자로, 말 정정은 적용된 상태로 */
export const normalize: Normalize = (raw) => applyCorrections(convertNumerals(spaceWeekWords(collapse(raw))));