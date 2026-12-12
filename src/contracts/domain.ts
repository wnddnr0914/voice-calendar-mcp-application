/**
 * 도메인 모듈의 공개 함수 계약 (소유: C0)
 * 각 모듈은 아래 이름으로 export한다. 도구(T1~T6)는 이 이름만 import한다.
 *   src/recur/index.ts  → export const recur: RecurApi            (R1)
 *   src/speak/index.ts  → export const speak: Speak               (S1)
 *   src/slots/index.ts  → export const freeSlots: FreeSlots       (S2)
 *   src/parse/index.ts  → export const parse: Parse               (P7)
 *   src/validate/index.ts → export function validate(ctx)          (C0, 규칙은 V1~V3)
 */
import type { HistoryEntry } from './ports';
import type { Issue } from './validate';
import type { CalEvent, EventDraft, HHmm, IsoDate, IsoDateTime, IsoDuration, Recurrence, Rules } from './types';
import type { ToolErrorCode } from './tools';

export interface RecurApi {
  /** Google Calendar recurrence 배열: ['RRULE:FREQ=WEEKLY;INTERVAL=2;BYDAY=TH;UNTIL=20270331T145959Z', 'EXDATE;TZID=Asia/Seoul:20261231T090000'] */
  toGoogle(r: Recurrence, start: IsoDateTime, skip_dates?: IsoDate[], all_day?: boolean): string[];
  /** Google recurrence 배열 → Recurrence. 표현할 수 없는 규칙이면 null */
  fromGoogle(lines: string[], start: IsoDateTime): { recurrence: Recurrence; skip_dates: IsoDate[] } | null;
  /** 회차 시작 시각 목록. limit 기본 12. skip_dates 제외 */
  expand(r: Recurrence, start: IsoDateTime, opts?: { limit?: number; skip_dates?: IsoDate[] }): IsoDateTime[];
  /** 전체 회차 수. 끝이 없으면 null */
  count(r: Recurrence, start: IsoDateTime, skip_dates?: IsoDate[]): number | null;
  /** 마지막 회차 날짜. 끝이 없으면 null */
  last(r: Recurrence, start: IsoDateTime, skip_dates?: IsoDate[]): IsoDate | null;
}

/** 음성으로 읽을 문장을 만든다. 형식 규칙은 docs/wp/S1.md와 D-35 */
export interface Speak {
  /** '12월 15일 화요일', with_year면 '2027년 12월 15일 수요일' */
  date(d: IsoDate, opts?: { with_year?: boolean }): string;
  /** '오후 3시', '오전 9시 반', '낮 12시', '밤 12시', '오후 2시 10분' */
  time(t: IsoDateTime | HHmm): string;
  /** '30분', '한 시간', '한 시간 반', '두 시간', '1시간 15분', '5시간' */
  duration(minutes: number): string;
  /** '12월 15일 화요일 오후 3시부터 한 시간, 민준 님과 미팅, 장소는 판교' (끝에 마침표·질문 없음) */
  event(e: EventDraft, opts?: { with_year?: boolean }): string;
  /** '12월 17일 목요일부터 2주마다 목요일 오전 9시, 3월 25일까지 모두 8번' */
  recurrence(e: EventDraft & { recurrence: Recurrence }, info: { count: number | null; last: IsoDate | null }): string;
  /** "'분기 발표'가 1월 21일 목요일 오후 2시예요. 2주 전인 1월 7일 목요일 오후 2시부터 한 시간, 발표 리허설" */
  anchored(anchor: CalEvent, offset: IsoDuration, draft: EventDraft): string;
  /** '엄마 생신, 다음은 양력 4월 21일 수요일이고 2036년까지 해마다 10번' */
  lunarSeries(title: string, dates: IsoDate[]): string;
  /** '12월 17일 목요일 오전 10시 주간 회의를 오전 11시로' (바뀐 항목만) */
  change(before: CalEvent, after: EventDraft): string;
  /** '오후 일정은 두 개예요. 오후 2시 디자인 리뷰, 오후 4시 반 1대1 면담.' 3개까지, 넘으면 '세 개 더 있어요. 들을까요?' */
  list(events: CalEvent[], total: number, label?: string): string;
  /** '오늘은 12월 12일 토요일, 오후 3시예요.' (+ 설정 전이면 설정 제안) */
  today(now: IsoDateTime, configured: boolean): string;
  /** '회의 사이 간격을 10분으로 바꿨어요.' */
  rulesChanged(changed: Partial<Rules>): string;
  /** "방금 등록한 '판교 미팅'을 지웠어요." */
  undone(entry: Pick<HistoryEntry, 'kind' | 'summary'>): string;
  /** 이슈 하나의 문장(경고 문장 또는 차단 질문). 문장이 없는 코드는 '' */
  issue(i: Issue): string;
  /** 등록·변경·삭제 확인 문장 = 본문 + 경고 문장들 + 확인 질문(대안 시각·공휴일 회차가 있으면 선택 질문) */
  confirm(kind: 'create' | 'update' | 'delete', body: string, warnings: Issue[]): string;
  /** 차단 시 묻는 문장. 첫 번째 차단 이슈만 묻는다(질문은 한 번에 하나) */
  blocked(issues: Issue[]): string;
  /** 실행 완료 문장: '등록했어요.', '바꿨어요.', '지웠어요.' */
  done(kind: 'create' | 'update' | 'delete'): string;
  /** 오류 문장 */
  error(code: ToolErrorCode): string;
}

export interface FreeSlotsQuery {
  /** 범위 안의 기존 일정(종일·부재중 포함). 계산 때 종일 일정은 무시하고 부재중은 막힌 시간으로 본다 */
  day_events: CalEvent[];
  rules: Rules;
  duration_min: number;
  from: IsoDateTime;
  to: IsoDateTime;
  /** 새 일정 장소. 있으면 앞뒤 일정과의 이동 시간을 지킨다 */
  location?: string;
  /** (출발지, 도착지) → 분. 모르면 undefined. 호출자가 미리 계산해 넘긴다 */
  travel_min?: (from: string, to: string) => number | undefined;
  /** 이 시각 이후만 (보통 now) */
  not_before: IsoDateTime;
}

/** 빈 시간 후보 시작 시각, 최대 3개, 이른 순 (D-38) */
export type FreeSlots = (q: FreeSlotsQuery) => IsoDateTime[];
