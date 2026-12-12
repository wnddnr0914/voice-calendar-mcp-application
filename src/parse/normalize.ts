/**
 * P1 정규화기 — 스텁. 명세: docs/wp/P1.md
 * 구현 전에는 공백만 정리해 그대로 돌려준다(이후 추출기가 숫자 표기를 기대하므로 해석률은 낮다).
 */
import type { Normalize } from '../contracts';

export const normalize: Normalize = (raw) => ({ text: raw.trim().replace(/\s+/g, ' '), corrections: [] });
