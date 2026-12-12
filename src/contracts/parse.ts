/**
 * 한국어 날짜 해석기 계약 (소유: C0)
 *
 * 흐름: P1 normalize → P2~P6 extractor(각자 Part[]) → P7 combine → Candidate[]
 * - 해석기는 순수 함수다. 같은 입력이면 항상 같은 결과를 낸다. 현재 시각은 ctx.now로만 받는다.
 * - P1의 정규화 결과(Normalized.text)는 아래 규칙을 따른다 (D-06, D-07)
 *   1) 수사를 아라비아 숫자로: '세 시'→'3시', '십사일'→'14일', '열두 시 반'→'12시 반', '이틀 뒤'→'2일 뒤'
 *   2) 정정을 적용: '목요일 세 시 아 아니다 네 시' → '목요일 4시'
 *   3) 공백은 한 칸으로, 앞뒤 공백 제거. 그 밖의 글자는 바꾸지 않는다
 * - 추출기(P2~P6)는 Normalized.text만 읽는다. 원문(raw)은 보지 않는다.
 */
import type { Anchor, HHmm, IsoDate, IsoDateTime, Recurrence, Rules, Weekday } from './types';
import type { LunarPort } from './ports';

export interface ParseContext {
  now: IsoDateTime;
  rules: Rules;
  /** 사용자가 직접 정한 규칙 키. week_start가 여기 있으면 주 시작 해석을 하나로 고정한다 (D-02) */
  explicit: readonly (keyof Rules)[];
  lunar: LunarPort;
}

export interface Correction {
  from: string;
  to: string;
}

export interface Normalized {
  text: string;
  corrections: Correction[];
}

/** 사용자가 말로 직접 밝힌 값. 요일 불일치·혼동 날짜 검사에 쓴다 */
export interface Stated {
  month?: number;
  day?: number;
  weekday?: Weekday;
}

/** 추출기 결과 조각. 한 추출기는 여러 조각을 낼 수 있다 */
export type Part =
  | {
      kind: 'date';
      /** 후보 날짜. 해석이 갈리면 2개 이상 (D-02, D-03) */
      dates: IsoDate[];
      stated?: Stated;
      /** 원문에서 이 조각이 차지한 위치 [시작, 끝) — P7이 겹침 판단에 쓴다 */
      span: [number, number];
      reason: string;
    }
  | {
      kind: 'time';
      times: HHmm[];
      ampm_assumed: boolean;
      /** '밤 12시', '자정', '24시'처럼 날짜를 하루 넘기는 시각 (D-04) */
      next_day?: boolean;
      span: [number, number];
      reason: string;
    }
  | { kind: 'duration'; minutes: number; span: [number, number]; reason: string }
  | { kind: 'recur'; recurrence: Recurrence; span: [number, number]; reason: string }
  | { kind: 'anchor'; anchor: Omit<Anchor, 'keep_time' | 'time'>; span: [number, number]; reason: string }
  | {
      kind: 'lunar';
      month: number;
      day: number;
      leap: boolean;
      /** 해석된 올해 또는 다음 양력 날짜 */
      dates: IsoDate[];
      span: [number, number];
      reason: string;
    };

export type Normalize = (raw: string, ctx: ParseContext) => Normalized;
export type Extractor = (n: Normalized, ctx: ParseContext) => Part[];

/**
 * 해석 후보. P7이 조각을 조합해 만든다.
 * - date가 없고 anchor가 있으면 역산 후보다(날짜는 서버가 기준 일정으로 계산).
 * - time이 없으면 사용자가 시각을 말하지 않았다는 뜻이다.
 */
export interface Candidate {
  date?: IsoDate;
  time?: HHmm;
  duration_min?: number;
  recurrence?: Recurrence;
  anchor?: Omit<Anchor, 'keep_time' | 'time'>;
  lunar?: { month: number; day: number; leap: boolean };
  stated?: Stated;
  ampm_assumed: boolean;
  /** 0~1. 후보가 하나면 1, 여러 개면 합이 1이 되게 나눈다 */
  confidence: number;
  /** 'rule:<규칙 이름>[,rule:...]' 형식. 디버깅·평가 리포트용 */
  reason: string;
}

/** P7. 해석 실패면 빈 배열 */
export type Parse = (text: string, ctx: ParseContext) => Candidate[];
