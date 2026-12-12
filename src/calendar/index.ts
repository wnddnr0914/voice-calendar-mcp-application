/** A1 Google Calendar 래퍼 — 스텁. 명세: docs/wp/A1.md */
import { NotImplementedError, type CalendarPort } from '../contracts';

export interface GoogleCalendarOptions {
  /** 유효한 Google 액세스 토큰을 돌려준다(A6의 getGoogleAccessToken) */
  getAccessToken: () => Promise<string>;
  /** 기본 'primary'. 평가는 테스트 캘린더 id */
  calendarId?: string;
  /** 평가 모드면 만드는 일정에 extendedProperties.private.vc_eval='1'을 붙인다 (D-19) */
  evalMode?: boolean;
  fetch?: typeof fetch;
}

export function createGoogleCalendar(_opts: GoogleCalendarOptions): CalendarPort {
  throw new NotImplementedError('A1');
}
