/** T5 수정·삭제 대상 검색 — 스텁. 명세: docs/wp/T5.md, 매칭 규칙 D-13 */
import { NotImplementedError, type CalEvent, type Deps, type Target } from '../contracts';

/** 제목 비교용 정규화: 공백 제거, 소문자, aliases 적용 */
export function normalizeTitle(_s: string, _aliases: Record<string, string>): string {
  throw new NotImplementedError('T5', 'normalizeTitle');
}

export async function findTargets(_target: Target, _deps: Deps): Promise<CalEvent[]> {
  throw new NotImplementedError('T5', 'findTargets');
}
