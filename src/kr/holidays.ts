/** A2 공휴일 — 스텁. 명세: docs/wp/A2.md */
import { NotImplementedError, type Clock, type Holiday, type HolidayPort, type KvStore } from '../contracts';

export interface HolidayServiceOptions {
  kv: KvStore;
  /** 공공데이터포털 서비스 키(디코딩 키) */
  serviceKey: string;
  clock: Clock;
  fetch?: typeof fetch;
}

export function createHolidayService(_opts: HolidayServiceOptions): HolidayPort {
  throw new NotImplementedError('A2');
}

/** 평가 모드용: eval/holidays.json 목록만 쓴다(API 호출 없음, D-19) */
export function createFixtureHolidays(_holidays: Holiday[]): HolidayPort {
  throw new NotImplementedError('A2', 'fixtures');
}
