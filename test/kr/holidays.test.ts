// A2 공휴일 테스트 (D-17, D-33). 가짜 fetch·메모리 KV·고정 Clock(F1 전이라 테스트 안의 최소 가짜)
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { KvStore } from '../../src/contracts';
import { createFixtureHolidays, createHolidayService, parseHolidayResponse } from '../../src/kr/holidays';

const fixture = (name: string): unknown => JSON.parse(readFileSync(join(__dirname, 'fixtures', name), 'utf8'));
const NONE = fixture('holidays-none.json');
const ONE = fixture('holidays-one.json');
const MANY = fixture('holidays-many.json');

function memoryKv(): KvStore & { data: Map<string, string> } {
  const data = new Map<string, string>();
  return {
    data,
    get: async (k) => data.get(k) ?? null,
    put: async (k, v) => void data.set(k, v),
    delete: async (k) => void data.delete(k),
  };
}

/** 달('YYYY-MM') → 응답 JSON. 'fail'이면 HTTP 500, 'throw'면 네트워크 오류 */
function fakeFetch(byMonth: Record<string, unknown>) {
  const calls: string[] = [];
  const fn = (async (input: RequestInfo | URL) => {
    const url = String(input);
    calls.push(url);
    const u = new URL(url);
    const month = `${u.searchParams.get('solYear')}-${u.searchParams.get('solMonth')}`;
    const body = byMonth[month] ?? NONE;
    if (body === 'throw') throw new TypeError('network');
    if (body === 'fail') return new Response('error', { status: 500 });
    return new Response(typeof body === 'string' ? body : JSON.stringify(body), { status: 200 });
  }) as typeof fetch;
  return { fn, calls };
}

function setup(byMonth: Record<string, unknown>, serviceKey = 'key+with/special=') {
  let now = '2026-12-12T09:00:00+09:00';
  const kv = memoryKv();
  const f = fakeFetch(byMonth);
  const service = createHolidayService({ kv, serviceKey, clock: { now: () => now }, fetch: f.fn });
  return { service, kv, calls: f.calls, setNow: (n: string) => (now = n) };
}

describe('parseHolidayResponse: 세 형태', () => {
  it("items '' → []", () => expect(parseHolidayResponse(NONE)).toEqual([]));
  it('item 하나(객체), locdate 숫자', () => {
    expect(parseHolidayResponse(ONE)).toEqual([{ date: '2026-12-25', name: '기독탄신일', substitute: false }]);
  });
  it("item 여럿(배열), isHoliday 'Y'만, 대체면 substitute", () => {
    expect(parseHolidayResponse(MANY)).toEqual([
      { date: '2027-02-06', name: '설날', substitute: false },
      { date: '2027-02-07', name: '설날', substitute: false },
      { date: '2027-02-08', name: '설날', substitute: false },
      { date: '2027-02-09', name: '대체공휴일(설날)', substitute: true },
    ]);
  });
  it("resultCode가 '00'이 아니면 null", () => {
    expect(parseHolidayResponse({ response: { header: { resultCode: '30' } } })).toBeNull();
    expect(parseHolidayResponse('<OpenAPI_ServiceResponse/>')).toBeNull();
  });
});

describe('createHolidayService', () => {
  it('URL은 D-33 형식, serviceKey는 encodeURIComponent', async () => {
    const { service, calls } = setup({ '2026-12': ONE });
    await service.between('2026-12-01', '2026-12-31');
    expect(calls).toEqual([
      'http://apis.data.go.kr/B090041/openapi/service/SpcdeInfoService/getRestDeInfo' +
        '?serviceKey=key%2Bwith%2Fspecial%3D&solYear=2026&solMonth=12&_type=json&numOfRows=50',
    ]);
  });

  it('캐시: 처음엔 호출, 다음엔 호출 없음, 31일 뒤엔 다시 호출', async () => {
    const { service, calls, kv, setNow } = setup({ '2026-12': ONE });
    expect(await service.between('2026-12-20', '2026-12-31')).toEqual({
      holidays: [{ date: '2026-12-25', name: '기독탄신일', substitute: false }],
      failed: false,
    });
    expect(calls).toHaveLength(1);
    expect(JSON.parse(kv.data.get('hol:2026-12') as string)).toMatchObject({ fetched_at: '2026-12-12T09:00:00+09:00' });
    await service.between('2026-12-20', '2026-12-31');
    expect(calls).toHaveLength(1);
    setNow('2027-01-12T09:00:00+09:00');
    await service.between('2026-12-20', '2026-12-31');
    expect(calls).toHaveLength(2);
  });

  it('API 실패 + 오래된 캐시 → 캐시 값, failed false', async () => {
    const { service, kv, calls } = setup({ '2026-12': 'fail' });
    kv.data.set('hol:2026-12', JSON.stringify({ fetched_at: '2026-10-01T09:00:00+09:00', holidays: [{ date: '2026-12-25', name: '기독탄신일', substitute: false }] }));
    expect(await service.between('2026-12-01', '2026-12-31')).toEqual({
      holidays: [{ date: '2026-12-25', name: '기독탄신일', substitute: false }],
      failed: false,
    });
    expect(calls).toHaveLength(1);
  });

  it.each(['fail', 'throw', '<OpenAPI_ServiceResponse>SERVICE_KEY_IS_NOT_REGISTERED_ERROR</OpenAPI_ServiceResponse>', { response: { header: { resultCode: '22' } } }])(
    'API 실패(%s) + 캐시 없음 → failed true',
    async (body) => {
      const { service, kv } = setup({ '2026-12': body });
      expect(await service.between('2026-12-01', '2026-12-31')).toEqual({ holidays: [], failed: true });
      expect(kv.data.size).toBe(0);
    },
  );

  it('두 달에 걸친 범위(12-20~01-10) → 두 달 호출, 합침, 범위 밖 제거', async () => {
    const jan = { response: { header: { resultCode: '00' }, body: { items: { item: [
      { dateName: '1월1일', isHoliday: 'Y', locdate: 20270101 },
      { dateName: '가짜 휴일', isHoliday: 'Y', locdate: 20270120 },
    ] } } } };
    const dec = { response: { header: { resultCode: '00' }, body: { items: { item: [
      { dateName: '가짜 휴일', isHoliday: 'Y', locdate: 20261205 },
      { dateName: '기독탄신일', isHoliday: 'Y', locdate: 20261225 },
    ] } } } };
    const { service, calls } = setup({ '2026-12': dec, '2027-01': jan });
    expect(await service.between('2026-12-20', '2027-01-10')).toEqual({
      holidays: [
        { date: '2026-12-25', name: '기독탄신일', substitute: false },
        { date: '2027-01-01', name: '1월1일', substitute: false },
      ],
      failed: false,
    });
    expect(calls).toHaveLength(2);
  });

  it('한 달은 실패, 한 달은 성공 → 성공한 달 값 + failed true', async () => {
    const { service } = setup({ '2026-12': ONE, '2027-01': 'fail' });
    expect(await service.between('2026-12-20', '2027-01-10')).toEqual({
      holidays: [{ date: '2026-12-25', name: '기독탄신일', substitute: false }],
      failed: true,
    });
  });

  it('서비스 키 미설정: API를 부르지 않고 캐시가 없으면 failed', async () => {
    const { service, calls, kv } = setup({ '2026-12': ONE }, '');
    expect(await service.between('2026-12-01', '2026-12-31')).toEqual({ holidays: [], failed: true });
    expect(calls).toHaveLength(0);
    kv.data.set('hol:2026-12', JSON.stringify({ fetched_at: '2026-01-01T00:00:00+09:00', holidays: [{ date: '2026-12-25', name: '기독탄신일', substitute: false }] }));
    expect((await service.between('2026-12-01', '2026-12-31')).failed).toBe(false);
    expect(calls).toHaveLength(0);
  });
});

describe('createFixtureHolidays', () => {
  const list = [
    { date: '2027-01-01', name: '1월1일', substitute: false },
    { date: '2026-12-25', name: '기독탄신일', substitute: false },
    { date: '2027-02-09', name: '대체공휴일(설날)', substitute: true },
  ];
  it('범위로 거르고 날짜 순, failed false', async () => {
    expect(await createFixtureHolidays(list).between('2026-12-20', '2027-01-10')).toEqual({
      holidays: [list[1], list[0]],
      failed: false,
    });
  });
  it('범위 밖이면 빈 목록', async () => {
    expect(await createFixtureHolidays(list).between('2027-03-01', '2027-03-31')).toEqual({ holidays: [], failed: false });
  });
});
