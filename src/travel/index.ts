/**
 * A4 이동 시간. 명세: docs/wp/A4.md, 결정: D-19(평가 모드), D-27(이동 시간)
 * 카카오 로컬(좌표) + 카카오모빌리티 길찾기(자동차)로 소요 시간을 계산한다.
 * - 카카오 정책: 검색 결과를 저장·재사용하지 않는다. 어떤 형태의 캐시도 두지 않는다.
 * - 보내는 값은 장소 이름·주소·좌표뿐이다. 실패는 값으로 돌려주고 예외를 던지지 않는다.
 */
import type { TravelFixture, TravelMode, TravelPort, TravelResult } from '../contracts';

export interface KakaoTravelOptions {
  apiKey: string;
  /** 규칙의 places(장소 이름 → 사용자가 말한 주소). 있으면 검색어로 주소를 쓴다 */
  places: Record<string, string>;
  /** travel.check가 false면 외부 호출 없이 { ok: false, reason: 'disabled' } */
  enabled: boolean;
  fetch?: typeof fetch;
}

const LOCAL_ADDRESS_URL = 'https://dapi.kakao.com/v2/local/search/address.json';
const LOCAL_KEYWORD_URL = 'https://dapi.kakao.com/v2/local/search/keyword.json';
const DIRECTIONS_URL = 'https://apis-navi.kakaomobility.com/v1/directions';
const TIMEOUT_MS = 1500;

/** 장소 비교: 공백 제거, 소문자 */
const norm = (s: string): string => s.replace(/\s+/g, '').toLowerCase();

type Failure = Extract<TravelResult, { ok: false }>;
type Point = { x: string; y: string; name: string };

class TravelError extends Error {
  constructor(readonly reason: Failure['reason']) {
    super(reason);
  }
}

/** 카카오 API 호출(1500ms 제한). HTTP 오류·시간 초과·JSON 오류는 api_error */
async function getJson(doFetch: typeof fetch, url: string, apiKey: string): Promise<unknown> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
  try {
    const res = await doFetch(url, { headers: { Authorization: `KakaoAK ${apiKey}` }, signal: ctrl.signal });
    if (!res.ok) throw new TravelError('api_error');
    return await res.json();
  } catch (e) {
    throw e instanceof TravelError ? e : new TravelError('api_error');
  } finally {
    clearTimeout(timer);
  }
}

/** 카카오 길찾기(자동차)로 이동 시간을 계산하는 TravelPort. 캐시 없음 */
export function createKakaoTravel(opts: KakaoTravelOptions): TravelPort {
  const doFetch = opts.fetch ?? fetch;
  const placeAddress = (name: string): string | undefined =>
    Object.entries(opts.places).find(([k]) => norm(k) === norm(name))?.[1];

  /** 장소 → 좌표. places에 있으면 주소 검색, 아니면 키워드 검색 */
  async function locate(name: string): Promise<Point> {
    const address = placeAddress(name);
    const url = address
      ? `${LOCAL_ADDRESS_URL}?query=${encodeURIComponent(address)}`
      : `${LOCAL_KEYWORD_URL}?query=${encodeURIComponent(name)}&size=1`;
    const json = (await getJson(doFetch, url, opts.apiKey)) as { documents?: Record<string, unknown>[] } | null;
    if (!json || !Array.isArray(json.documents)) throw new TravelError('api_error');
    const doc = json.documents[0];
    if (!doc) throw new TravelError('no_place');
    const x = String(doc.x ?? '');
    const y = String(doc.y ?? '');
    if (!x || !y) throw new TravelError('no_place');
    const label = address ? doc.address_name : doc.place_name;
    return { x, y, name: typeof label === 'string' && label ? label : name };
  }

  async function drive(from: Point, to: Point): Promise<number> {
    const url = `${DIRECTIONS_URL}?origin=${from.x},${from.y}&destination=${to.x},${to.y}`;
    const json = (await getJson(doFetch, url, opts.apiKey)) as {
      routes?: { result_code?: number; summary?: { duration?: number } }[];
    } | null;
    const route = json?.routes?.[0];
    const seconds = route?.summary?.duration;
    if (!route || route.result_code !== 0 || typeof seconds !== 'number') throw new TravelError('api_error');
    return Math.ceil(seconds / 60);
  }

  return {
    async estimate(from: string, to: string, mode: TravelMode): Promise<TravelResult> {
      if (!opts.enabled) return { ok: false, reason: 'disabled' };
      if (norm(from) === norm(to)) return { ok: false, reason: 'same_place' };
      // 대중교통 경로 API(2026-07 공개)는 엔드포인트·응답 형식을 문서로 확인하지 못해 아직 쓰지 않는다
      if (mode === 'transit') return { ok: false, reason: 'api_error' };
      // 키 미설정: 외부 호출 없이 실패(TRAVEL_UNKNOWN, 정보 등급이라 사용자 문장에 나오지 않음)
      if (!opts.apiKey) return { ok: false, reason: 'api_error' };
      try {
        const settled = await Promise.allSettled([locate(from), locate(to)]);
        const errors = settled.flatMap((s) => (s.status === 'rejected' ? [s.reason] : []));
        if (errors.length > 0) {
          const reasons = errors.map((e) => (e instanceof TravelError ? e.reason : 'api_error'));
          return { ok: false, reason: reasons.includes('api_error') ? 'api_error' : 'no_place' };
        }
        const [a, b] = settled.map((s) => (s as PromiseFulfilledResult<Point>).value) as [Point, Point];
        const minutes = await drive(a, b);
        return { ok: true, minutes, from_name: a.name, to_name: b.name, mode };
      } catch (e) {
        return { ok: false, reason: e instanceof TravelError ? e.reason : 'api_error' };
      }
    },
  };
}

/** 평가 모드용: eval/travel-fixtures.json 값만 쓴다. 정방향 → 역방향 → no_place */
export function createFixtureTravel(fixtures: TravelFixture[]): TravelPort {
  const find = (from: string, to: string, mode: TravelMode) =>
    fixtures.find((f) => norm(f.from) === norm(from) && norm(f.to) === norm(to) && f.mode === mode);
  return {
    async estimate(from, to, mode) {
      const hit = find(from, to, mode) ?? find(to, from, mode);
      if (!hit) return { ok: false, reason: 'no_place' };
      return { ok: true, minutes: hit.minutes, from_name: from, to_name: to, mode };
    },
  };
}
