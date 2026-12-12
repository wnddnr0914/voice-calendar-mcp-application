/**
 * 검증 계약 (소유: C0)
 *
 * - 규칙은 ValidationContext만 읽는 순수 함수다. 외부 호출·현재 시각 접근 금지.
 * - 차단(block)이 하나라도 있으면 확인 토큰을 발급하지 않는다.
 * - 경고(warn)는 토큰을 발급하되 확인 문장에 그 내용을 넣는다.
 * - 정보(info)는 문장에 넣지 않고 로그에만 남긴다.
 * 규칙별 정확한 조건은 docs/wp/V1.md, V2.md, V3.md와 docs/decisions.md를 따른다.
 */
import type { Candidate } from './parse';
import type {
  Anchor,
  CalEvent,
  EventDraft,
  Holiday,
  IsoDate,
  IsoDateTime,
  Rules,
  Scope,
  TravelResult,
} from './types';

/** 기획서 '검증 규칙 명세' 23개 + TARGET_NOT_FOUND(D-13) = 24개. 이 순서가 문장·리포트 순서다 */
export const ISSUE_CODES = [
  // 차단 10
  'INVALID_RANGE',
  'PAST_TIME',
  'WEEKDAY_MISMATCH',
  'PARSER_DISAGREE',
  'ANCHOR_NOT_FOUND',
  'ANCHOR_AMBIGUOUS',
  'TARGET_NOT_FOUND',
  'AMBIGUOUS_TARGET',
  'RECURRENCE_SCOPE',
  'LUNAR_OUT_OF_RANGE',
  // 경고 13
  'AMPM_ASSUMED',
  'HOLIDAY',
  'RECURRENCE_HOLIDAY',
  'RECURRENCE_NO_END',
  'VACATION',
  'CONFLICT',
  'OUTSIDE_RULES',
  'TOO_MANY_MEETINGS',
  'NO_BUFFER',
  'TRAVEL_TIGHT',
  'FAR_FUTURE',
  'CONFUSABLE_DAY',
  'NO_UTTERANCE',
  // 정보 1
  'TRAVEL_UNKNOWN',
] as const;

export type IssueCode = (typeof ISSUE_CODES)[number];
export type Severity = 'block' | 'warn' | 'info';

export const ISSUE_SEVERITY: Readonly<Record<IssueCode, Severity>> = {
  INVALID_RANGE: 'block',
  PAST_TIME: 'block',
  WEEKDAY_MISMATCH: 'block',
  PARSER_DISAGREE: 'block',
  ANCHOR_NOT_FOUND: 'block',
  ANCHOR_AMBIGUOUS: 'block',
  TARGET_NOT_FOUND: 'block',
  AMBIGUOUS_TARGET: 'block',
  RECURRENCE_SCOPE: 'block',
  LUNAR_OUT_OF_RANGE: 'block',
  AMPM_ASSUMED: 'warn',
  HOLIDAY: 'warn',
  RECURRENCE_HOLIDAY: 'warn',
  RECURRENCE_NO_END: 'warn',
  VACATION: 'warn',
  CONFLICT: 'warn',
  OUTSIDE_RULES: 'warn',
  TOO_MANY_MEETINGS: 'warn',
  NO_BUFFER: 'warn',
  TRAVEL_TIGHT: 'warn',
  FAR_FUTURE: 'warn',
  CONFUSABLE_DAY: 'warn',
  NO_UTTERANCE: 'warn',
  TRAVEL_UNKNOWN: 'info',
};

/** 규칙 담당 WP. 리포트와 CODEOWNERS 대용 */
export const ISSUE_OWNER: Readonly<Record<IssueCode, 'V1' | 'V2' | 'V3'>> = {
  INVALID_RANGE: 'V1',
  PAST_TIME: 'V1',
  WEEKDAY_MISMATCH: 'V1',
  PARSER_DISAGREE: 'V1',
  AMPM_ASSUMED: 'V1',
  FAR_FUTURE: 'V1',
  CONFUSABLE_DAY: 'V1',
  NO_UTTERANCE: 'V1',
  ANCHOR_NOT_FOUND: 'V2',
  ANCHOR_AMBIGUOUS: 'V2',
  TARGET_NOT_FOUND: 'V2',
  AMBIGUOUS_TARGET: 'V2',
  RECURRENCE_SCOPE: 'V2',
  RECURRENCE_HOLIDAY: 'V2',
  RECURRENCE_NO_END: 'V2',
  LUNAR_OUT_OF_RANGE: 'V2',
  HOLIDAY: 'V3',
  VACATION: 'V3',
  CONFLICT: 'V3',
  OUTSIDE_RULES: 'V3',
  TOO_MANY_MEETINGS: 'V3',
  NO_BUFFER: 'V3',
  TRAVEL_TIGHT: 'V3',
  TRAVEL_UNKNOWN: 'V3',
};

export interface Issue {
  code: IssueCode;
  severity: Severity;
  /** 사람이 읽는 짧은 설명(로그·디버깅용). 사용자에게 읽어 주는 문장은 speak/가 만든다 */
  detail: string;
  /** 사용자에게 고르게 할 후보. 날짜면 IsoDate, 일정이면 event id */
  candidates?: string[];
  /** 대안 시각(빈 시간). T4가 S2로 채운다. 규칙은 비워 둔다 */
  alternatives?: IsoDateTime[];
  /** 문장 생성에 필요한 값. 코드별 키는 docs/wp/S1.md '이슈 문장 표'를 따른다 */
  data?: Record<string, unknown>;
}

export type TravelGap = TravelResult & {
  /** 앞(또는 뒤) 일정과의 간격(분) */
  gap_min: number;
  /** 비교한 이웃 일정 id */
  neighbor_id: string;
};

export interface Occurrence {
  start: IsoDateTime;
  end: IsoDateTime;
}

/**
 * T3가 조립하고 규칙은 이것만 읽는다.
 * - create: proposed, occurrences 필수
 * - update: proposed(바뀐 뒤 모습), target_matches, scope
 * - delete: target_matches, scope
 */
export interface ValidationContext {
  action: 'create' | 'update' | 'delete';
  now: IsoDateTime;
  rules: Rules;
  explicit: readonly (keyof Rules)[];
  proposed?: EventDraft;
  /** 반복이면 앞 12회(skip_dates 제외), 음력이면 연도별 전부, 아니면 1개 */
  occurrences: Occurrence[];
  /** 반복 전개가 12회에서 잘렸는지(끝 없음 또는 13회 이상) */
  occurrences_truncated: boolean;
  utterance?: string;
  /** 해석기 후보. 반복 후보는 앞 12회 날짜를 occurrence_dates에 채워서 준다 */
  parsed: (Candidate & { occurrence_dates?: IsoDate[] })[];
  /** 모델이 넘긴 반복을 펼친 앞 12회 날짜(PARSER_DISAGREE 비교용) */
  model_occurrence_dates?: IsoDate[];
  anchor?: Anchor;
  anchor_matches?: CalEvent[];
  target_matches?: CalEvent[];
  /** 수정·삭제 대상을 찾을 때 쓴 조건(TARGET_NOT_FOUND 문장용) */
  target_query?: { event_id?: string; query?: string; date?: IsoDate };
  scope?: Scope;
  /** 음력 요청이면 만들려는 연도 목록과 라이브러리 상한 */
  lunar?: { requested_years: number[]; max_year: number };
  /** 모든 회차 날짜의 기존 일정(종일·부재중 포함). update면 대상 자신은 뺀다 */
  day_events: CalEvent[];
  holidays: Holiday[];
  holidays_failed: boolean;
  /** 첫 회차 기준 앞뒤 일정과의 이동 시간. travel.check=false면 비어 있다 */
  travel: { before?: TravelGap; after?: TravelGap };
}

export type Rule = (ctx: ValidationContext) => Issue[];

export interface ValidationResult {
  status: 'ok' | 'warn' | 'blocked';
  issues: Issue[];
}
