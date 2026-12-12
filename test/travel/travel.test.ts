// A4 이동 시간 테스트 (D-27). 가짜 fetch만 쓴다(실제 카카오 호출 없음)
import { describe, expect, it } from 'vitest';
import { createFixtureTravel, createKakaoTravel, type KakaoTravelOptions } from '../../src/travel';

interface Call {
  url: URL;
  auth: string | null;
}

type Handler = (url: URL) => Response | Promise<Response> | 'throw' | 'hang';

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

/** 기본: 키워드·주소 검색은 query 이름으로 좌표, 길찾기는 1234초 */
const defaultHandler: Handler = (url) => {
  if (url.pathname.endsWith('/keyword.json')) {
    const q = url.searchParams.get('query') ?? '';
    return json({ documents: [{ place_name: `${q} 본점`, x: '127.1', y: '37.4' }] });
  }
  if (url.pathname.endsWith('/address.json')) {
    return json({ documents: [{ address_name: url.searchParams.get('query'), x: '127.0', y: '37.5' }] });
  }
  return json({ routes: [{ result_code: 0, summary: { duration: 1234 } }] });
};

function setup(handler: Handler = defaultHandler, opts: Partial<KakaoTravelOptions> = {}) {
  const calls: Call[] = [];
  const fakeFetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input));
    calls.push({ url, auth: new Headers(init?.headers).get('Authorization') });
    const r = await handler(url);
    if (r === 'throw') throw new TypeError('network');
    if (r === 'hang')
      return new Promise<Response>((_, reject) => init?.signal?.addEventListener('abort', () => reject(new Error('aborted'))));
    return r;
  }) as typeof fetch;
  const travel = createKakaoTravel({ apiKey: 'test-key', places: {}, enabled: true, fetch: fakeFetch, ...opts });
  return { travel, calls };
}

/** 모든 URL의 쿼리 값이 허용된 값(장소 문자열·좌표·size)뿐인지 */
function expectOnlyPlaceData(calls: Call[], allowed: string[]) {
  for (const { url } of calls) {
    for (const [k, v] of url.searchParams) {
      if (k === 'size') expect(v).toBe('1');
      else if (k === 'origin' || k === 'destination') expect(v).toMatch(/^[\d.]+,[\d.]+$/);
      else {
        expect(k).toBe('query');
        expect(allowed).toContain(v);
      }
    }
  }
}

describe('createKakaoTravel', () => {
  it('키워드 검색 → 길찾기 성공(초를 분으로 올림), 헤더 KakaoAK', async () => {
    const { travel, calls } = setup();
    expect(await travel.estimate('강남역', '판교역', 'car')).toEqual({
      ok: true,
      minutes: 21,
      from_name: '강남역 본점',
      to_name: '판교역 본점',
      mode: 'car',
    });
    expect(calls).toHaveLength(3);
    expect(calls.every((c) => c.auth === 'KakaoAK test-key')).toBe(true);
    const dir = calls.find((c) => c.url.host === 'apis-navi.kakaomobility.com');
    expect(dir?.url.searchParams.get('origin')).toBe('127.1,37.4');
    expectOnlyPlaceData(calls, ['강남역', '판교역']);
  });

  it('places에 있으면 그 주소로 주소 검색, 이름은 address_name', async () => {
    const { travel, calls } = setup(defaultHandler, { places: { 회사: '경기 성남시 분당구 판교역로 166' } });
    const r = await travel.estimate(' 회 사 ', '강남역', 'car');
    expect(r).toMatchObject({ ok: true, from_name: '경기 성남시 분당구 판교역로 166', to_name: '강남역 본점' });
    expect(calls.some((c) => c.url.pathname.endsWith('/address.json'))).toBe(true);
    expectOnlyPlaceData(calls, ['경기 성남시 분당구 판교역로 166', '강남역']);
  });

  it('검색 결과 없음 → no_place', async () => {
    const { travel } = setup((url) => (url.pathname.endsWith('/keyword.json') ? json({ documents: [] }) : defaultHandler(url)));
    expect(await travel.estimate('없는곳', '강남역', 'car')).toEqual({ ok: false, reason: 'no_place' });
  });

  it('길찾기 result_code ≠ 0 → api_error', async () => {
    const { travel } = setup((url) =>
      url.host === 'apis-navi.kakaomobility.com' ? json({ routes: [{ result_code: 104, result_msg: '5m 이내' }] }) : defaultHandler(url),
    );
    expect(await travel.estimate('강남역', '역삼역', 'car')).toEqual({ ok: false, reason: 'api_error' });
  });

  it('HTTP 500 → api_error', async () => {
    const { travel } = setup(() => json({ msg: 'error' }, 500));
    expect(await travel.estimate('강남역', '판교역', 'car')).toEqual({ ok: false, reason: 'api_error' });
  });

  it('네트워크 오류 → api_error(예외를 던지지 않음)', async () => {
    const { travel } = setup(() => 'throw');
    await expect(travel.estimate('강남역', '판교역', 'car')).resolves.toEqual({ ok: false, reason: 'api_error' });
  });

  it('시간 초과(1500ms) → api_error', async () => {
    const { travel } = setup((url) => (url.host === 'apis-navi.kakaomobility.com' ? 'hang' : defaultHandler(url)));
    const started = performance.now();
    expect(await travel.estimate('강남역', '판교역', 'car')).toEqual({ ok: false, reason: 'api_error' });
    expect(performance.now() - started).toBeLessThan(3000);
  });

  it('disabled → fetch 0회', async () => {
    const { travel, calls } = setup(defaultHandler, { enabled: false });
    expect(await travel.estimate('강남역', '판교역', 'car')).toEqual({ ok: false, reason: 'disabled' });
    expect(calls).toHaveLength(0);
  });

  it('same_place(공백·대소문자 무시) → fetch 0회', async () => {
    const { travel, calls } = setup();
    expect(await travel.estimate('강남 역', '강남역', 'car')).toEqual({ ok: false, reason: 'same_place' });
    expect(await travel.estimate('Starbucks', 'starbucks', 'car')).toEqual({ ok: false, reason: 'same_place' });
    expect(calls).toHaveLength(0);
  });

  it('API 키 미설정 → api_error, fetch 0회', async () => {
    const { travel, calls } = setup(defaultHandler, { apiKey: '' });
    expect(await travel.estimate('강남역', '판교역', 'car')).toEqual({ ok: false, reason: 'api_error' });
    expect(calls).toHaveLength(0);
  });

  it('대중교통은 문서 확인 전이라 api_error, fetch 0회', async () => {
    const { travel, calls } = setup();
    expect(await travel.estimate('강남역', '판교역', 'transit')).toEqual({ ok: false, reason: 'api_error' });
    expect(calls).toHaveLength(0);
  });

  it('같은 인스턴스로 두 번 부르면 fetch도 두 번 일어남(캐시 없음)', async () => {
    const { travel, calls } = setup();
    await travel.estimate('강남역', '판교역', 'car');
    await travel.estimate('강남역', '판교역', 'car');
    expect(calls).toHaveLength(6);
  });
});

describe('createFixtureTravel', () => {
  const travel = createFixtureTravel([
    { from: '강남역', to: '판교역', mode: 'car', minutes: 30 },
    { from: '회사', to: '집', mode: 'transit', minutes: 50 },
  ]);
  it('정방향(공백·대소문자 무시)', async () => {
    expect(await travel.estimate('강남 역', '판교역', 'car')).toEqual({ ok: true, minutes: 30, from_name: '강남 역', to_name: '판교역', mode: 'car' });
  });
  it('역방향', async () => {
    expect(await travel.estimate('집', '회사', 'transit')).toMatchObject({ ok: true, minutes: 50 });
  });
  it('없음(모드가 다르면 없음)', async () => {
    expect(await travel.estimate('강남역', '판교역', 'transit')).toEqual({ ok: false, reason: 'no_place' });
    expect(await travel.estimate('서울역', '판교역', 'car')).toEqual({ ok: false, reason: 'no_place' });
  });
});
