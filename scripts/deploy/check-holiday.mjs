// PowerShell supplies a private pipe. Return only a fixed exit code, never provider data.
import { readFileSync } from 'node:fs';
import { createHolidayService } from '../../src/kr/holidays.ts';

async function check() {
  const live = process.argv.length === 3 && process.argv[2] === '--live';
  if (!live && process.argv.length !== 2) return 2;
  const serviceKey = readFileSync(0, 'utf8').trim();
  if (!live && serviceKey !== 'fixture+/=') return 2;
  if (!serviceKey || /[\s%]/.test(serviceKey)) return 2;
  let failure = 3;
  const service = createHolidayService({
    serviceKey,
    clock: { now: () => '2026-12-01T00:00:00+09:00' },
    kv: { get: async () => null, put: async () => {}, delete: async () => {} },
    async fetch(input, init) {
      const url = new URL(input);
      if (url.origin !== 'https://apis.data.go.kr' ||
          url.pathname !== '/B090041/openapi/service/SpcdeInfoService/getRestDeInfo' ||
          init.redirect !== 'error' || url.searchParams.get('serviceKey') !== serviceKey) throw new Error();
      const response = live ? await fetch(input, init) :
        new globalThis.Response(readFileSync(new URL('../../test/kr/fixtures/holidays-one.json', import.meta.url)));
      if (!response.ok) {
        failure = 4;
        return response;
      }
      const text = await response.text();
      failure = text.trimStart().startsWith('<') ? 5 : 6;
      return new globalThis.Response(text);
    },
  });
  const result = await service.between('2026-12-01', '2026-12-31');
  if (result.failed) return failure;
  return result.holidays.some(h => h.date === '2026-12-25') ? 0 : 7;
}

process.exitCode = await check().catch(() => 1);
