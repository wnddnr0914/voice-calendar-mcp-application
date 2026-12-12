/**
 * P7 해석기 조합 — 스텁. 명세: docs/wp/P7.md
 * 구현 전에는 항상 빈 배열(= 해석 실패)을 돌려준다. 해석 실패면 서버는 모델 값을 쓰고
 * 확인 문장에 날짜와 요일을 반드시 넣는다(기획서 '동작 방식', D-03).
 */
import type { Parse } from '../contracts';

export const parse: Parse = () => [];
