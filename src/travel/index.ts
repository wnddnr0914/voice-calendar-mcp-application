/** A4 이동 시간 — 스텁. 명세: docs/wp/A4.md */
import { NotImplementedError, type TravelFixture, type TravelPort } from '../contracts';

export interface KakaoTravelOptions {
  apiKey: string;
  /** 규칙의 places(장소 이름 → 사용자가 말한 주소). 있으면 검색어로 주소를 쓴다 */
  places: Record<string, string>;
  /** travel.check가 false면 외부 호출 없이 { ok: false, reason: 'disabled' } */
  enabled: boolean;
  fetch?: typeof fetch;
}

export function createKakaoTravel(_opts: KakaoTravelOptions): TravelPort {
  throw new NotImplementedError('A4', 'kakao');
}

/** 평가 모드용: eval/travel-fixtures.json 값만 쓴다 */
export function createFixtureTravel(_fixtures: TravelFixture[]): TravelPort {
  throw new NotImplementedError('A4', 'fixtures');
}
