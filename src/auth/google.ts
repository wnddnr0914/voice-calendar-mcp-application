import { ToolFailure } from '../contracts';
import { openToken, seal } from './crypto';

interface GoogleTokens {
  access_token: string;
  refresh_token?: string;
  expires_at: number;
}

export const calendarScope = 'https://www.googleapis.com/auth/calendar.events';

/** Google 토큰 응답의 공백 구분 범위만 신뢰한다. 읽기 전용 권한은 제외한다. */
export function permitsEvents(scope: unknown): boolean {
  return typeof scope === 'string' && scope.split(/\s+/).some(s =>
    s === calendarScope || s === 'https://www.googleapis.com/auth/calendar');
}

interface Exchange {
  scope?: string;
  access_token: string;
  refresh_token?: string;
  expires_in: number;
}

/** 코드 교환과 갱신에 공통인 Google 토큰 요청을 처리한다. */
export async function exchange(env: Env, params: Record<string, string>): Promise<Exchange> {
  if (!env.GOOGLE_CLIENT_ID || !env.GOOGLE_CLIENT_SECRET) throw new ToolFailure('E_AUTH');
  const response = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    body: new URLSearchParams({
      client_id: env.GOOGLE_CLIENT_ID, client_secret: env.GOOGLE_CLIENT_SECRET, ...params,
    }),
  });
  if (!response.ok) throw new ToolFailure('E_AUTH');
  const result = await response.json<Exchange & { error?: string }>();
  if (result.error || !result.access_token || !Number.isFinite(result.expires_in) || result.expires_in <= 0) {
    throw new ToolFailure('E_AUTH');
  }
  return result;
}

async function load(env: Env, uid: string): Promise<GoogleTokens | null> {
  const encrypted = await env.KV.get('goog:' + uid);
  if (!encrypted) return null;
  return JSON.parse(await openToken(env.TOKEN_ENC_KEY, uid, encrypted));
}

/** 갱신 토큰을 다시 발급하지 않은 경우 기존 값을 유지한다. */
export async function saveTokens(env: Env, uid: string, result: Exchange, previous?: GoogleTokens) {
  const tokens: GoogleTokens = {
    access_token: result.access_token,
    refresh_token: result.refresh_token || (previous ?? await load(env, uid))?.refresh_token,
    expires_at: Date.now() + result.expires_in * 1000,
  };
  const encrypted = await seal(env.TOKEN_ENC_KEY, uid, JSON.stringify(tokens));
  await env.KV.put('goog:' + uid, encrypted);
}

/** 유효 시간이 60초 미만인 Google 액세스 토큰을 갱신한다. */
export async function getGoogleAccessToken(env: Env, uid: string): Promise<string> {
  try {
    const tokens = await load(env, uid);
    if (tokens?.access_token && tokens.expires_at >= Date.now() + 60_000) return tokens.access_token;
    if (!tokens?.refresh_token) throw new ToolFailure('E_AUTH');
    const result = await exchange(env, { grant_type: 'refresh_token', refresh_token: tokens.refresh_token });
    // 갱신 응답은 기존 범위가 그대로이면 scope를 생략할 수 있다.
    if (result.scope !== undefined && !permitsEvents(result.scope)) throw new ToolFailure('E_AUTH');
    await saveTokens(env, uid, result, tokens);
    return result.access_token;
  } catch {
    throw new ToolFailure('E_AUTH');
  }
}
