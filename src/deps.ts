/**
 * 사용자별 포트와 평가 상태를 조립한다 (소유: I1). 명세: docs/wp/I1.md
 */
import { createHash } from 'node:crypto';
import { z } from 'zod';
import { getGoogleAccessToken, type AuthProps } from './auth';
import { createGoogleCalendar } from './calendar';
import { IsoDateTimeSchema, ToolFailure, type CalendarPort, type Clock, type Deps, type Holiday, type LogEntry, type TokenStore, type TravelFixture } from './contracts';
import { createFixtureHolidays, createHolidayService } from './kr/holidays';
import { createLunar } from './kr/lunar';
import { createHistoryStore, createRulesStore, createTokenStore } from './store';
import { createFixtureTravel, createKakaoTravel } from './travel';

export type SessionProps = Pick<AuthProps, 'user_id'>;
export type TokenStoreFactory = (scope: string, clock: Clock) => TokenStore;

function toSeoul(time: number): string {
  return new Date(time + 9 * 3_600_000).toISOString().slice(0, 19) + '+09:00';
}

/** 현재 시각을 +09:00 ISO 문자열로 반환한다 (D-01). */
export function nowSeoul(): string {
  return toSeoul(Date.now());
}

export const evalStateSchema = z.strictObject({
  now: IsoDateTimeSchema.refine((value) => {
    const time = Date.parse(value);
    return Number.isFinite(time) && toSeoul(time).slice(0, value.length - 6) === value.slice(0, -6);
  }).nullable().optional(),
  calendar_id: z.string().max(1024).regex(/^[\w.+-]+@group\.calendar\.google\.com$/).optional(),
});

function holidaysFixture(): Holiday[] {
  try {
    // esbuild는 E3 파일이 있으면 이 정적 경로를 번들하고, 없으면 런타임 예외를 아래에서 처리한다.
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    return require('../eval/holidays.json') as Holiday[];
  } catch {
    return [];
  }
}

function travelFixture(): TravelFixture[] {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    return require('../eval/travel-fixtures.json') as TravelFixture[];
  } catch {
    return [];
  }
}

/** D-20에 정의된 도구 실행 메타데이터만 기록한다. */
export function logTool(entry: LogEntry): void {
  console.log(JSON.stringify(entry));
}

/** 요청이나 예외 원문을 남기지 않는 Agent 장애 로그. */
export function logAgentError(): void {
  console.error(JSON.stringify({ event: 'agent_error', error_code: 'E_INTERNAL' }));
}

function unconfiguredCalendar(): CalendarPort {
  const fail = async (): Promise<never> => { throw new ToolFailure('E_CALENDAR'); };
  return { list: fail, get: fail, insert: fail, update: fail, remove: fail, restore: fail };
}

/** 인증된 사용자의 저장소, 시각, 외부 서비스 포트를 만든다. */
export async function createDeps(env: Env, props?: SessionProps, tokenStoreFor?: TokenStoreFactory): Promise<Deps> {
  const uid = props?.user_id ?? 'u_dev';
  const evalMode = env.AUTH_MODE === 'oauth' && env.EVAL_MODE === '1';
  const rawState = evalMode ? await env.KV.get('eval:state') : null;
  const state = rawState === null ? {} : evalStateSchema.parse(JSON.parse(rawState));
  const clock = { now: () => state.now ?? nowSeoul() };
  const calendarId = state.calendar_id;
  const scope = evalMode
    ? uid + ':eval:' + (calendarId ? createHash('sha256').update(calendarId).digest('hex') : 'unconfigured')
    : uid;
  const rules = createRulesStore(env.KV, uid);
  const travel = evalMode
    ? createFixtureTravel(travelFixture())
    : await rules.get().then(({ rules }) => createKakaoTravel({
        apiKey: env.KAKAO_REST_API_KEY ?? '',
        places: rules.places,
        enabled: rules.travel.check,
      }));

  return {
    clock,
    calendar: evalMode && !calendarId ? unconfiguredCalendar() : createGoogleCalendar({
      async getAccessToken() {
        if (!env.GOOGLE_CLIENT_ID || !env.GOOGLE_CLIENT_SECRET || !env.TOKEN_ENC_KEY) {
          throw new ToolFailure('E_AUTH');
        }
        return getGoogleAccessToken(env, uid);
      },
      calendarId,
      evalMode,
    }),
    holidays: evalMode
      ? createFixtureHolidays(holidaysFixture())
      : createHolidayService({ kv: env.KV, serviceKey: env.HOLIDAY_API_KEY ?? '', clock }),
    lunar: createLunar(),
    travel,
    rules,
    tokens: tokenStoreFor?.(scope, clock) ?? createTokenStore(env.KV, clock, scope),
    history: createHistoryStore(env.KV, scope, clock),
    log: logTool,
    eval_mode: evalMode,
  };
}
