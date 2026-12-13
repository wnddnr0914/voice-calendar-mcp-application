// A2 공휴일 테스트 (D-17, D-33). 가짜 fetch·메모리 KV·고정 Clock(F1 전이라 테스트 안의 최소 가짜)
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { convertV4MiniflareOptions, Miniflare, Response as WorkerdResponse } from 'miniflare';
import ts from 'typescript';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { unstable_readConfig } from 'wrangler';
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
  const redirects: unknown[] = [];
  const fn = (async (input: RequestInfo | URL, init?: RequestInit) => {
    redirects.push(init?.redirect);
    const url = String(input);
    calls.push(url);
    const u = new URL(url);
    const month = `${u.searchParams.get('solYear')}-${u.searchParams.get('solMonth')}`;
    const body = byMonth[month] ?? NONE;
    if (body === 'throw') throw new TypeError('network');
    if (body === 'fail') return new Response('error', { status: 500 });
    return new Response(typeof body === 'string' ? body : JSON.stringify(body), { status: 200 });
  }) as typeof fetch;
  return { fn, calls, redirects };
}

function setup(byMonth: Record<string, unknown>, serviceKey = 'key+with/special=') {
  let now = '2026-12-12T09:00:00+09:00';
  const kv = memoryKv();
  const f = fakeFetch(byMonth);
  const service = createHolidayService({ kv, serviceKey, clock: { now: () => now }, fetch: f.fn });
  return { service, kv, calls: f.calls, redirects: f.redirects, setNow: (n: string) => (now = n) };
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
    const { service, calls, redirects } = setup({ '2026-12': ONE });
    await service.between('2026-12-01', '2026-12-31');
    expect(redirects).toEqual(['error']);
    expect(calls).toEqual([
      'https://apis.data.go.kr/B090041/openapi/service/SpcdeInfoService/getRestDeInfo' +
        '?serviceKey=key%2Bwith%2Fspecial%3D&solYear=2026&solMonth=12&_type=json&numOfRows=50',
    ]);
  });

  it('공휴일 없는 달은 0건이 확인되면 캐시한다', async () => {
    const { service, calls, kv } = setup({ '2026-11': NONE });
    for (let i = 0; i < 2; i++) {
      expect(await service.between('2026-11-01', '2026-11-30')).toEqual({ holidays: [], failed: false });
    }
    expect(calls).toHaveLength(1);
    expect(kv.data.has('hol:2026-11')).toBe(true);
  });

  const row = { locdate: '20261225', dateName: '기독탄신일', isHoliday: 'Y' };
  it.each([
    undefined, null, {}, { items: null }, { items: {} }, { items: '' }, { items: '', totalCount: 1 },
    { items: { item: null } }, { items: { item: [] }, totalCount: 2 },
    { items: { item: row }, totalCount: 0 }, { items: { item: row }, totalCount: 2 },
    { items: { item: [row, null] } }, { items: { item: [row, { ...row, dateName: ' ' }] } },
    { items: { item: { ...row, locdate: '2026-12-25' } } },
    { items: { item: { ...row, locdate: 20261130 } } },
    { items: { item: { ...row, isHoliday: 'unknown' } } },
  ])('비정상 응답 #%#은 실패를 알리고 캐시하지 않는다', async body => {
    const { service, kv } = setup({ '2026-12': { response: { header: { resultCode: '00' }, body } } });
    expect(await service.between('2026-12-25', '2026-12-25')).toEqual({ holidays: [], failed: true });
    expect(kv.data.size).toBe(0);
  });

  it('윤일과 문자열 건수는 허용하고 존재하지 않는 날짜는 거절한다', () => {
    const response = (locdate: number) => ({ response: { header: { resultCode: '00' },
      body: { items: { item: { ...row, locdate } }, totalCount: '1' } } });
    expect(parseHolidayResponse(response(20240229))?.[0]?.date).toBe('2024-02-29');
    expect(parseHolidayResponse(response(20260229))).toBeNull();
  });

  it.each(['<OpenAPI_ServiceResponse>SERVICE_KEY_IS_NOT_REGISTERED_ERROR</OpenAPI_ServiceResponse>',
    {response:{header:{resultCode:'30'}}}, 'fail', 'throw', '{broken'])(
    '인증 오류, 장애, 파싱 실패 후 정상 재조회 가능 #%#', async failure => {
      const responses: Record<string, unknown> = { '2026-12': failure };
      const { service, kv, calls } = setup(responses);
      const query = () => service.between('2026-12-25','2026-12-25');
      expect((await query()).failed).toBe(true);
      expect(kv.data.size).toBe(0);
      responses['2026-12'] = ONE;
      expect(await query()).toEqual({failed:false, holidays:[{date:'2026-12-25',name:'기독탄신일',substitute:false}]});
      expect(calls).toHaveLength(2);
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

// 운영 회귀: workerd는 redirect: 'error'를 fetch_redirect_error 플래그 없이 거부한다(Node 가짜 fetch로는 안 잡힘).
// wrangler.jsonc의 플래그로 실제 workerd를 띄우고, 바깥 요청은 Miniflare outboundService의 로컬 가짜만 받는다.
const ROOT = resolve(__dirname, '../..');
const readEnvConfig = (env: string) => unstable_readConfig({ config: join(ROOT, 'wrangler.jsonc'), env });

describe('wrangler 설정: 배포 환경 모두 fetch_redirect_error', () => {
  it.each(['production', 'eval'])('%s', (env) => {
    expect(readEnvConfig(env).compatibility_flags).toContain('fetch_redirect_error');
  });
});

describe('createHolidayService: workerd 런타임', () => {
  const API_ORIGIN = 'https://apis.data.go.kr';
  const REDIRECTED = API_ORIGIN + '/redirected';
  let mode: 'json' | 'redirect' = 'json';
  const outbound: string[] = [];
  let mf: Miniflare;

  // 가짜 공휴일 API. 리디렉션 목적지도 정상 JSON을 줘서, 리디렉션을 따라가면 테스트가 실패하게 한다.
  function outboundService(request: Request): WorkerdResponse {
    const url = new URL(request.url);
    outbound.push(url.origin + url.pathname);
    if (url.origin !== API_ORIGIN) return new WorkerdResponse(null, { status: 501 });
    if (mode === 'redirect' && url.href !== REDIRECTED) {
      return new WorkerdResponse(null, { status: 302, headers: { Location: REDIRECTED } });
    }
    return new WorkerdResponse(JSON.stringify(ONE), { headers: { 'Content-Type': 'application/json' } });
  }

  // 공휴일 모듈을 타입만 지워 그대로 올린다. 기본 fetch(전역)를 쓰도록 opts.fetch는 넘기지 않는다.
  const holidaysJs = ts.transpileModule(readFileSync(join(ROOT, 'src/kr/holidays.ts'), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.ES2022, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const entryJs = `
    import { createHolidayService } from './holidays.js';
    export default {
      async fetch() {
        const data = new Map();
        const kv = {
          get: async (k) => data.get(k) ?? null,
          put: async (k, v) => void data.set(k, v),
          delete: async (k) => void data.delete(k),
        };
        const service = createHolidayService({ kv, serviceKey: 'mock-key', clock: { now: () => '2026-12-12T09:00:00+09:00' } });
        const result = await service.between('2026-12-01', '2026-12-31');
        return Response.json({ ...result, cached: [...data.keys()] });
      },
    };`;

  beforeAll(async () => {
    const config = readEnvConfig('production');
    const dir = join(ROOT, '.wrangler', 'holidays-workerd');
    mf = new Miniflare(convertV4MiniflareOptions({
      telemetry: { enabled: false },
      workers: [{
        name: 'holidays-workerd',
        modules: [
          { type: 'ESModule', path: join(dir, 'entry.mjs'), contents: entryJs },
          { type: 'ESModule', path: join(dir, 'holidays.js'), contents: holidaysJs },
        ],
        compatibilityDate: config.compatibility_date,
        compatibilityFlags: config.compatibility_flags,
        outboundService,
      }],
    }));
    await mf.ready;
  }, 60_000);
  afterAll(async () => {
    await mf?.dispose();
  });

  async function between(next: typeof mode) {
    mode = next;
    outbound.length = 0;
    const res = await mf.dispatchFetch('http://localhost/');
    return (await res.json()) as { holidays: unknown[]; failed: boolean; cached: string[] };
  }

  it('정상 JSON → 공휴일 반환, 캐시', async () => {
    expect(await between('json')).toEqual({
      holidays: [{ date: '2026-12-25', name: '기독탄신일', substitute: false }],
      failed: false,
      cached: ['hol:2026-12'],
    });
    expect(outbound).toEqual([API_ORIGIN + '/B090041/openapi/service/SpcdeInfoService/getRestDeInfo']);
  });

  it('3xx 리디렉션 → 따라가지 않고 failed, 캐시 없음', async () => {
    expect(await between('redirect')).toEqual({ holidays: [], failed: true, cached: [] });
    expect(outbound).toEqual([API_ORIGIN + '/B090041/openapi/service/SpcdeInfoService/getRestDeInfo']);
  });
});
