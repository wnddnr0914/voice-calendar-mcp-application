/**
 * P7 해석기. 명세: docs/wp/P7.md
 * 정규화(P1) → 추출기 6개(P2~P6) → 후보 조합(combine). 해석 실패면 빈 배열이고, 그때 서버는 모델 값을 쓰고
 * 확인 문장에 날짜와 요일을 반드시 넣는다(기획서 '동작 방식', D-03).
 */
import type { Extractor, Parse } from '../contracts';
import { combine, type TaggedPart } from './combine';
import { extractAbsolute } from './extract/absolute';
import { extractAnchor } from './extract/anchor';
import { extractFestival } from './extract/festival';
// '.js' 확장자: 모듈 경계 규칙이 'extract/recur'를 도메인 src/recur로 오인하므로 피해 간다(계약 변경 요청에 적음)
import { extractRecur } from './extract/recur.js';
import { extractRelative } from './extract/relative';
import { extractTime } from './extract/time';
import { normalize } from './normalize';

/** 추출기 순서. 겹친 조각의 길이가 같으면 앞쪽이 이긴다 */
const EXTRACTORS: readonly Extractor[] = [extractTime, extractRelative, extractAbsolute, extractRecur, extractAnchor, extractFestival];

/** 사용자가 말한 문장을 날짜·시각 해석 후보로 바꾼다 */
export const parse: Parse = (text, ctx) => {
  const n = normalize(text, ctx);
  const tagged: TaggedPart[] = EXTRACTORS.flatMap((extract, source) => extract(n, ctx).map((part) => ({ part, source })));
  return combine(tagged, ctx, n.text);
};
