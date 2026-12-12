/**
 * A2 공휴일. 명세: docs/wp/A2.md, 결정: D-17(hol:YYYY-MM), D-19(평가 모드), D-33(특일 정보 API)
 * 한국천문연구원 특일 정보 API를 달별로 부르고 KV에 캐시한다. 실패는 값으로 돌려주고 예외를 던지지 않는다.
 */
import type { Clock, Holiday, HolidayPort, IsoDate, KvStore } from '../contracts';

export interface HolidayServiceOptions {
  kv: KvStore;
  /** 공공데이터포털 서비스 키(디코딩 키). 비어 있으면 API를 부르지 않는다 */
  serviceKey: string;
  clock: Clock;
  fetch?: typeof fetch;
}

interface CacheEntry {
  fetched_at: string;
  holidays: Holiday[];
}

const API_URL = 'http://apis.data.go.kr/B090041/openapi/service/SpcdeInfoService/getRestDeInfo';
const CACHE_DAYS = 30;
const TIMEOUT_MS = 3000;
const DAY_MS = 86_400_000;

const pad = (n: number): string => String(n).padStart(2, '0');

/** from~to에 걸친 달 목록 'YYYY-MM' */
function monthsBetween(from: IsoDate, to: IsoDate): string[] {
  const months: string[] = [];
  let [y, m] = [Number(from.slice(0, 4)), Number(from.slice(5, 7))];
  const [ty, tm] = [Number(to.slice(0, 4)), Number(to.slice(5, 7))];
  while (y < ty || (y === ty && m <= tm)) {
    months.push(`${y}-${pad(m)}`);
    [y, m] = m === 12 ? [y + 1, 1] : [y, m + 1];
  }
  return months;
}

/** 특일 정보 응답 → Holiday[]. items는 ''(없음), {item:{}}(하나), {item:[]}(여럿) 세 형태다 */
export function parseHolidayResponse(json: unknown): Holiday[] | null {
  const response = (json as { response?: { header?: { resultCode?: unknown }; body?: { items?: unknown } } } | null)?.response;
  if (!response || String(response.header?.resultCode) !== '00') return null;
  const items = response.body?.items;
  if (items === '' || items === undefined || items === null) return [];
  const raw = (items as { item?: unknown }).item;
  const list = raw === undefined ? [] : Array.isArray(raw) ? raw : [raw];
  const holidays: Holiday[] = [];
  for (const it of list as { locdate?: unknown; dateName?: unknown; isHoliday?: unknown }[]) {
    if (it.isHoliday !== 'Y') continue;
    const d = String(it.locdate ?? '');
    if (!/^\d{8}$/.test(d)) continue;
    const name = String(it.dateName ?? '');
    holidays.push({ date: `${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6, 8)}`, name, substitute: name.includes('대체') });
  }
  return holidays;
}

const inRange = (h: Holiday, from: IsoDate, to: IsoDate): boolean => h.date >= from && h.date <= to;
const byDate = (a: Holiday, b: Holiday): number => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0);

/** 특일 정보 API + KV 월별 캐시(30일). 실패면 오래된 캐시, 그것도 없으면 그 달은 비우고 failed */
export function createHolidayService(opts: HolidayServiceOptions): HolidayPort {
  const doFetch = opts.fetch ?? fetch;

  async function readCache(month: string): Promise<CacheEntry | null> {
    try {
      const raw = await opts.kv.get(`hol:${month}`);
      if (!raw) return null;
      const parsed = JSON.parse(raw) as CacheEntry;
      return Array.isArray(parsed.holidays) && typeof parsed.fetched_at === 'string' ? parsed : null;
    } catch {
      return null;
    }
  }

  async function callApi(month: string): Promise<Holiday[] | null> {
    if (!opts.serviceKey) return null; // 키 미설정: 외부 호출 없이 실패로 본다
    const [y, m] = month.split('-');
    const url = `${API_URL}?serviceKey=${encodeURIComponent(opts.serviceKey)}&solYear=${y}&solMonth=${m}&_type=json&numOfRows=50`;
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
    try {
      const res = await doFetch(url, { signal: ctrl.signal });
      if (!res.ok) return null;
      // 키가 틀리면 _type=json이어도 XML 오류가 온다 → JSON 해석 실패로 처리
      return parseHolidayResponse(JSON.parse(await res.text()));
    } catch {
      return null;
    } finally {
      clearTimeout(timer);
    }
  }

  async function loadMonth(month: string): Promise<{ holidays: Holiday[]; failed: boolean }> {
    const cached = await readCache(month);
    const now = opts.clock.now();
    if (cached && Date.parse(now) - Date.parse(cached.fetched_at) < CACHE_DAYS * DAY_MS) {
      return { holidays: cached.holidays, failed: false };
    }
    const fresh = await callApi(month);
    if (fresh) {
      try {
        await opts.kv.put(`hol:${month}`, JSON.stringify({ fetched_at: now, holidays: fresh } satisfies CacheEntry));
      } catch {
        /* 캐시 쓰기 실패는 결과에 영향 없음 */
      }
      return { holidays: fresh, failed: false };
    }
    if (cached) return { holidays: cached.holidays, failed: false };
    return { holidays: [], failed: true };
  }

  return {
    async between(from, to) {
      // 여러 달은 동시에, 같은 달은 한 번만
      const results = await Promise.all(monthsBetween(from, to).map(loadMonth));
      return {
        holidays: results.flatMap((r) => r.holidays).filter((h) => inRange(h, from, to)).sort(byDate),
        failed: results.some((r) => r.failed),
      };
    },
  };
}

/** 평가 모드용: eval/holidays.json 목록만 쓴다(API 호출 없음, D-19) */
export function createFixtureHolidays(holidays: Holiday[]): HolidayPort {
  return {
    async between(from, to) {
      return { holidays: holidays.filter((h) => inRange(h, from, to)).sort(byDate), failed: false };
    },
  };
}
