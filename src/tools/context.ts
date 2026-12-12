/** T3 검증 컨텍스트 조립기 — 스텁. 명세: docs/wp/T3.md */
import {
  NotImplementedError,
  type Anchor,
  type CalEvent,
  type Deps,
  type EventDraft,
  type Scope,
  type ValidationContext,
} from '../contracts';

export interface BuildContextInput {
  action: 'create' | 'update' | 'delete';
  /** create/update의 결과 일정 */
  proposed?: EventDraft;
  utterance?: string;
  anchor?: Anchor;
  anchor_matches?: CalEvent[];
  target_matches?: CalEvent[];
  scope?: Scope;
  /** 음력 요청이면 만들려는 양력 연도들 */
  lunar_years?: number[];
  /** update일 때 주변 일정에서 뺄 대상 자신의 id */
  exclude_event_id?: string;
  /** 음력처럼 회차를 직접 정한 경우(연도별 개별 일정) */
  explicit_occurrences?: { start: string; end: string }[];
}

export async function buildValidationContext(_input: BuildContextInput, _deps: Deps): Promise<ValidationContext> {
  throw new NotImplementedError('T3');
}
