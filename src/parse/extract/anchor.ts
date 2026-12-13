/**
 * P6 역산 추출기. 명세: docs/wp/P6.md, 결정: D-12(역산 기준 검색)
 * 입력은 P1이 정규화한 문장(Normalized.text)이다. 기준 일정을 찾고 날짜를 계산하는 일은 서버(T3)가 한다.
 */
import type { Extractor, Part } from '../../contracts';
import { isFestivalName } from './festival';

type AnchorPart = Extract<Part, { kind: 'anchor' }>;

/**
 * 기간 표현 바로 앞에 와도 역산이 아닌 낱말: 날짜·시각 단어, 지시어·부사, 명절(명절 추출기 몫).
 * P4(absolute.ts)의 같은 목록과 맞춰 둔다.
 */
const NOT_ANCHOR_WORDS = new Set([
  '오늘', '내일', '모레', '글피', '어제', '지금', '그', '이', '이번', '다음', '지난', '오전', '오후',
  '아침', '점심', '저녁', '밤', '새벽', '낮', '그럼', '그러면', '그냥', '약', '대략', '딱', '정확히',
  '한', '아마', '음', '어', '그리고', '그래서', '다시', '일단', '한번', '좀', '꼭', '부터', '지금부터',
]);

/** `<명사> N(일|주|주일|달|개월|시간[ 반| M분]|분) (전|뒤|후)` */
const OFFSET_RE =
  /(?<!\S)(\S+) (\d{1,3}) ?(?:(주일|일|주|달|개월)|시간(?: ?(반)| ?(\d{1,2})분)?|(분)) ?(전|뒤|후)/g;
/** `<명사> 전날`, `<명사> 다음 날`, `<명사> 당일` */
const DAY_RE = /(?<!\S)(\S+) (전날|다음 ?날|당일)/g;

/** 앞 낱말을 query로. 날짜·시각 단어면 null */
function queryOf(word: string): string | null {
  // 끝의 '의'는 조사인지 낱말(회의)인지 알 수 없으므로 자르지 않는다
  const q = word.replace(/[,.!?]+$/, '');
  if (q === '' || q.length > 50) return null;
  if (/^\d/.test(q) || /요일$|욜$/.test(q) || NOT_ANCHOR_WORDS.has(q) || isFestivalName(q)) return null;
  return q;
}

/** 다른 일정을 기준으로 한 표현(`발표 2주 전`, `출장 다음 날`)을 anchor 조각으로 낸다 */
export const extractAnchor: Extractor = (n) => {
  const text = n.text;
  const parts: AnchorPart[] = [];

  for (const m of text.matchAll(OFFSET_RE)) {
    const query = queryOf(m[1] as string);
    if (!query) continue;
    const num = Number(m[2]);
    const sign = m[7] === '전' ? '-' : '';
    let offset: string;
    const unit = m[3];
    if (unit === '달' || unit === '개월') continue; // 달 단위 역산은 지원하지 않는다
    if (unit === '일') offset = `P${num}D`;
    else if (unit === '주' || unit === '주일') offset = `P${num * 7}D`;
    else if (m[6]) offset = `PT${num}M`;
    else {
      const extra = m[4] ? 30 : m[5] ? Number(m[5]) : 0;
      offset = extra ? `PT${num}H${extra}M` : `PT${num}H`;
    }
    parts.push({
      kind: 'anchor',
      anchor: { query, offset: `${sign}${offset}` },
      span: [m.index, m.index + m[0].length],
      reason: 'rule:anchor.offset',
    });
  }

  for (const m of text.matchAll(DAY_RE)) {
    const query = queryOf(m[1] as string);
    if (!query) continue;
    const offset = m[2] === '전날' ? '-P1D' : m[2] === '당일' ? 'P0D' : 'P1D';
    parts.push({
      kind: 'anchor',
      anchor: { query, offset },
      span: [m.index, m.index + m[0].length],
      reason: 'rule:anchor.day',
    });
  }

  return parts.sort((a, b) => a.span[0] - b.span[0]);
};