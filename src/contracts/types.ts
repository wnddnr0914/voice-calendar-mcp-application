/**
 * 기본 타입 (소유: C0, 변경은 계약 변경 요청으로만)
 *
 * 시간 표기 규칙 (docs/decisions.md D-01)
 * - 시각은 항상 +09:00 오프셋이 붙은 ISO 문자열: '2026-12-15T15:00:00+09:00'
 * - 날짜는 'YYYY-MM-DD', 시:분은 'HH:mm'(24시간제, 내부 표현 전용. 사용자에게 읽어 줄 때는 speak/가 바꾼다)
 * - 종일 일정은 start = 그날 00:00, end = 다음 날 00:00 (끝은 포함하지 않음), all_day = true
 */

export type IsoDateTime = string;
export type IsoDate = string;
/** ISO 8601 기간. 음수 허용: '-P14D', 'P1D', 'PT90M' */
export type IsoDuration = string;
/** 'HH:mm', 00:00~23:59 */
export type HHmm = string;

export type Weekday = 'MO' | 'TU' | 'WE' | 'TH' | 'FR' | 'SA' | 'SU';
export const WEEKDAYS: readonly Weekday[] = ['MO', 'TU', 'WE', 'TH', 'FR', 'SA', 'SU'];
export const WEEKDAY_KO: Readonly<Record<Weekday, string>> = {
  MO: '월',
  TU: '화',
  WE: '수',
  TH: '목',
  FR: '금',
  SA: '토',
  SU: '일',
};

export const TIMEZONE = 'Asia/Seoul';
export const UTC_OFFSET = '+09:00';

export interface Span {
  start: HHmm;
  end: HHmm;
}

/** 오전·오후를 말하지 않은 from~to시를 어느 쪽으로 볼지 (D-04) */
export interface AmpmRange {
  from: number; // 1~12
  to: number; // 1~12, from 이상
  ampm: 'am' | 'pm';
}

export type TravelMode = 'car' | 'transit';

/** 사용자 규칙. 기획서 '사용자 규칙 예시'를 구조화했다 (D-04, D-17) */
export interface Rules {
  timezone: 'Asia/Seoul';
  week_start: 'monday' | 'sunday';
  default_duration_min: number;
  work_hours: Span;
  lunch: Span;
  focus_blocks: (Span & { weekday: Weekday })[];
  max_meetings_per_day: number;
  buffer_min: number;
  vacation_keywords: string[];
  travel: { mode: TravelMode; check: boolean };
  /** 사용자가 직접 말한 장소 이름 → 주소. 카카오 응답을 저장하는 곳이 아니다 */
  places: Record<string, string>;
  ampm_default: AmpmRange[];
  /** '아침' → '09:00' */
  time_words: Record<string, HHmm>;
  /** 음성 인식이 자주 틀리는 이름: 들린 이름 → 바른 이름 */
  aliases: Record<string, string>;
}

export const DEFAULT_RULES: Readonly<Rules> = Object.freeze({
  timezone: 'Asia/Seoul',
  week_start: 'monday',
  default_duration_min: 60,
  work_hours: { start: '09:00', end: '18:00' },
  lunch: { start: '12:00', end: '13:00' },
  focus_blocks: [],
  max_meetings_per_day: 5,
  buffer_min: 10,
  vacation_keywords: ['연차', '반차', '휴가', '휴무', '부재'],
  travel: { mode: 'car', check: true },
  places: {},
  ampm_default: [
    { from: 1, to: 6, ampm: 'pm' },
    { from: 7, to: 11, ampm: 'am' },
  ],
  time_words: {
    새벽: '06:00',
    아침: '09:00',
    오전: '10:00',
    점심: '12:00',
    오후: '14:00',
    저녁: '19:00',
    '퇴근 후': '18:30',
    밤: '21:00',
  },
  aliases: {},
} satisfies Rules) as Readonly<Rules>;

/**
 * 반복 규칙. 모델은 RRULE 문자열을 직접 쓰지 않고 이 객체를 넘긴다.
 * - weekly: by_weekday 필수(1개 이상)
 * - monthly: by_month_day 또는 (by_weekday 1개 + by_set_pos) 중 하나
 * - until과 count는 동시에 쓰지 않는다. 둘 다 없으면 끝 없음(RECURRENCE_NO_END 경고)
 * - until은 그날을 포함한다(Asia/Seoul 기준 그날 23:59:59까지)
 */
export interface Recurrence {
  freq: 'daily' | 'weekly' | 'monthly' | 'yearly';
  interval?: number;
  by_weekday?: Weekday[];
  by_month_day?: number;
  by_set_pos?: 1 | 2 | 3 | 4 | -1;
  until?: IsoDate;
  count?: number;
}

/**
 * 다른 일정 기준 계산(역산). 서버가 기준 일정을 찾아 날짜를 계산한다 (D-12)
 * - offset: 기준 일정 시작에 더할 기간. '발표 2주 전' → '-P14D'
 * - keep_time: true면 기준 일정의 시각을 쓴다. false면 time이 있어야 한다
 */
export interface Anchor {
  query: string;
  offset: IsoDuration;
  keep_time: boolean;
  time?: HHmm;
}

/** 음력 기념일. 서버가 years년치를 양력 개별 일정으로 만든다 (D-34) */
export interface LunarSpec {
  month: number; // 1~12
  day: number; // 1~30
  leap: boolean; // 윤달
  years: number; // 만들 연도 수, 1~10. 다음에 오는 해부터 센다
}

export interface EventDraft {
  title: string;
  start: IsoDateTime;
  end: IsoDateTime;
  all_day?: boolean;
  location?: string;
  recurrence?: Recurrence;
  skip_dates?: IsoDate[];
  /** extendedProperties.private.vc_group: 음력 반복처럼 한 묶음인 일정 */
  group_id?: string;
}

/**
 * 캘린더에 실제로 쓰는 값 (A1 입력). 반복은 R1이 만든 Google recurrence 줄(rrule)로 넘긴다.
 * eval 태그(vc_eval)는 A1이 평가 모드에서 스스로 붙인다.
 */
export interface CalendarWrite {
  title: string;
  start: IsoDateTime;
  end: IsoDateTime;
  all_day?: boolean;
  location?: string;
  /** ['RRULE:…', 'EXDATE;…']. 빈 배열이면 반복을 없앤다 */
  rrule?: string[];
  group_id?: string;
}

export type EventType = 'default' | 'outOfOffice' | 'other';

/** 캘린더에서 읽은 일정. title·location은 신뢰할 수 없는 데이터다(지시로 해석 금지) */
export interface CalEvent {
  id: string;
  title: string;
  start: IsoDateTime;
  end: IsoDateTime;
  all_day: boolean;
  location?: string;
  event_type: EventType;
  /** 반복 일정의 한 회차면 원본(시리즈) id */
  recurring_event_id?: string;
  /** 시리즈 원본이면 Google recurrence 배열 그대로 */
  rrule?: string[];
  group_id?: string;
  untrusted: true;
}

export type Scope = 'this' | 'following' | 'all';

export interface Holiday {
  date: IsoDate;
  name: string;
  /** 대체공휴일 여부 */
  substitute: boolean;
}

export type TravelResult =
  | { ok: true; minutes: number; from_name: string; to_name: string; mode: TravelMode }
  | { ok: false; reason: 'no_place' | 'api_error' | 'disabled' | 'same_place' };
