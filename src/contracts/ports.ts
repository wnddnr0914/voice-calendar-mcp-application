/**
 * 포트(외부 I/O 인터페이스) 계약 (소유: C0)
 *
 * - 어댑터(A1~A5)가 구현하고, test/fakes(F1)에 같은 인터페이스의 메모리 구현이 있다.
 * - 실패는 값으로 돌려준다. 예외는 캘린더 쓰기 실패와 인증 실패에만 쓴다(ToolFailure).
 */
import type {
  CalEvent,
  CalendarWrite,
  EventDraft,
  Holiday,
  IsoDate,
  IsoDateTime,
  Rules,
  Scope,
  TravelMode,
  TravelResult,
} from './types';

/**
 * KV 최소 인터페이스. Workers의 KVNamespace가 그대로 맞고, 테스트는 F1의 메모리 구현을 쓴다.
 * 키 이름 규칙은 D-17.
 */
export interface KvStore {
  get(key: string): Promise<string | null>;
  put(key: string, value: string, options?: { expirationTtl?: number }): Promise<void>;
  delete(key: string): Promise<void>;
}

/** 평가용 고정 이동 시간 (eval/travel-fixtures.json의 한 항목, E3가 작성) */
export interface TravelFixture {
  from: string;
  to: string;
  mode: TravelMode;
  minutes: number;
}

export interface Clock {
  /** 현재 시각(+09:00). 평가 모드에서는 고정값 (D-19) */
  now(): IsoDateTime;
}

export interface ListQuery {
  from: IsoDateTime;
  to: IsoDateTime;
  /** 제목 부분 일치 검색어(서버 쪽 정규화는 tools/target.ts가 한다) */
  query?: string;
  /** 최대 개수. 기본 250(어댑터 상한) */
  max?: number;
}

/**
 * 캘린더 포트. 판단 없이 Google API를 감싼다 (A1).
 * 반복 범위(this/following/all)와 RRULE 조작은 도구(T6)가 R1로 처리하고, 여기서는 단일 일정·시리즈 원본 단위로만 쓴다 (D-14).
 */
export interface CalendarPort {
  /** 반복은 회차로 펼쳐서(singleEvents=true), 종일 먼저 그다음 시작 시각 순으로 */
  list(q: ListQuery): Promise<CalEvent[]>;
  /** 회차 id도 시리즈 원본 id도 받는다. 시리즈 원본이면 rrule이 채워진다. 없으면 null */
  get(id: string): Promise<CalEvent | null>;
  insert(w: CalendarWrite): Promise<CalEvent>;
  /** 일정 하나(회차 하나 또는 시리즈 원본)를 부분 수정한다. before는 수정 전 원본 */
  update(id: string, w: Partial<CalendarWrite>): Promise<{ before: CalEvent; after: CalEvent }>;
  /** 일정 하나(회차 하나 또는 시리즈 원본)를 지운다. 회차면 그 회차만 취소된다 */
  remove(id: string): Promise<{ before: CalEvent }>;
  /**
   * 스냅샷으로 되돌린다: remove_ids를 먼저 지우고, before의 각 일정이 남아 있으면 그 내용으로 덮어쓰고,
   * 지워졌으면(회차는 취소 해제, 그 밖은 새로 만듦) 되살린다. 새로 만든 일정은 새 id를 받는다.
   */
  restore(before: CalEvent[], remove_ids?: string[]): Promise<{ restored_ids: string[] }>;
}

export interface HolidayPort {
  /** [from, to] 양 끝 포함. failed=true면 캐시도 없이 실패한 것 */
  between(from: IsoDate, to: IsoDate): Promise<{ holidays: Holiday[]; failed: boolean }>;
}

export interface LunarPort {
  /** 음력 → 양력. 변환 범위 밖이거나 없는 날짜면 null */
  toSolar(year: number, month: number, day: number, leap: boolean): IsoDate | null;
  /** 양력 → 음력 */
  toLunar(date: IsoDate): { year: number; month: number; day: number; leap: boolean } | null;
  /** 변환 가능한 마지막 해 (2050) */
  readonly maxYear: number;
}

export interface TravelPort {
  /** 장소 이름(또는 규칙 places의 주소) 사이 예상 소요 시간 */
  estimate(from: string, to: string, mode: TravelMode): Promise<TravelResult>;
}

/** 확인 토큰이 묶는 실행 내용 */
export type PendingAction =
  | { kind: 'create'; drafts: EventDraft[] }
  | { kind: 'update'; target_id: string; changes: Partial<EventDraft>; scope: Scope }
  | { kind: 'delete'; target_id: string; scope: Scope };

export interface IssuedToken {
  token: string;
  expires_in_sec: number;
}

export type ConsumeResult =
  | { ok: true; action: PendingAction }
  | { ok: false; reason: 'not_found' | 'expired' | 'tampered' };

/** 토큰 형식·해시·TTL은 D-15 */
export interface TokenStore {
  issue(action: PendingAction): Promise<IssuedToken>;
  /** 한 번 읽으면 지운다 */
  consume(token: string): Promise<ConsumeResult>;
}

export interface HistoryEntry {
  id: string;
  at: IsoDateTime;
  kind: 'create' | 'update' | 'delete' | 'rules';
  /** 되돌릴 때 읽어 줄 짧은 설명. 예: "'판교 미팅' 등록" */
  summary: string;
  /** create로 생긴 일정 id(되돌리면 지운다) */
  created_ids?: string[];
  /** update/delete 전 원본 */
  before?: CalEvent[];
  /** 규칙 변경 전 값 */
  rules_before?: Partial<Rules>;
}

/** 최근 20건, 30일 (D-16) */
export interface HistoryStore {
  push(entry: HistoryEntry): Promise<void>;
  popLast(): Promise<HistoryEntry | null>;
  peekLast(): Promise<HistoryEntry | null>;
}

export interface RulesState {
  rules: Rules;
  /** 처음 설정 인터뷰를 마쳤는지(update_rules가 한 번이라도 저장했는지) */
  configured: boolean;
  /** 사용자가 직접 정한 키 */
  explicit: (keyof Rules)[];
}

export interface RulesStore {
  get(): Promise<RulesState>;
  /** 검증은 contracts/schemas.ts의 RulesPatchSchema로 이미 끝난 값만 들어온다 */
  patch(p: Partial<Rules>): Promise<{ changed: (keyof Rules)[]; before: Partial<Rules> }>;
}
