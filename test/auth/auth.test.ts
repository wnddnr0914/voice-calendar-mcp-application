import { afterEach, expect, it, vi } from 'vitest';
import { createAuthHandler, getGoogleAccessToken, userIdFromEmail } from '../../src/auth';
import { openToken, seal } from '../../src/auth/crypto';
import { saveTokens } from '../../src/auth/google';

const origin = 'https://worker.example.com';
const redirectUri = 'https://claude.ai/api/mcp/auth_callback';
const uid = 'u_b4c9a289323b21a0';
const key = btoa('x'.repeat(32));
const tokens = { scope: 'openid https://www.googleapis.com/auth/calendar.events email', access_token: 'test-access', refresh_token: 'test-refresh', expires_in: 3600 };

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function setup(uri = redirectUri, host = origin) {
  const kv = new Map<string, string>();
  const auth = { clientId: 'app', redirectUri: uri, responseType: 'code', scope: ['mcp'], state: '원래 상태' };
  const provider = {
    parseAuthRequest: vi.fn(async () => auth),
    lookupClient: vi.fn(async (): Promise<object | null> => ({ clientId: 'app' })),
    completeAuthorization: vi.fn(async () => ({ redirectTo: uri + '?code=ok' })),
  };
  const env = {
    GOOGLE_CLIENT_ID: 'client', GOOGLE_CLIENT_SECRET: 'secret', ALLOWED_EMAILS: ' other@example.com, USER@Example.com ',
    TOKEN_ENC_KEY: key, COOKIE_ENCRYPTION_KEY: 'c'.repeat(64),
    OAUTH_PROVIDER: provider,
    KV: {
      get: async (k: string) => kv.get(k) ?? null,
      put: async (k: string, v: string) => { kv.set(k, v); },
    },
  } as unknown as Env;
  const http = vi.fn<typeof fetch>().mockRejectedValue(new Error('unexpected request'));
  vi.stubGlobal('fetch', http);
  const handler = createAuthHandler();
  async function run(path: string, cookie = '') {
    return handler.fetch!(new Request(host + path, { headers: { Cookie: cookie } }), env, {} as ExecutionContext);
  }
  async function start() {
    const response = await run('/authorize');
    expect(response.status).toBe(302);
    const google = new URL(response.headers.get('location')!);
    const cookie = response.headers.get('set-cookie')!.split(';')[0]!;
    const state = google.searchParams.get('state')!;
    const path = '/callback?code=test&state=' + state;
    return { google, cookie, state, path };
  }
  return { env, auth, kv, provider, http, run, start };
}

it.each([redirectUri, 'https://claude.com/api/mcp/auth_callback'])('Claude 콜백 %s와 Google 동의 옵션', async uri => {
  const { start } = setup(uri);
  const { google, state } = await start();
  expect(google.origin + google.pathname).toBe('https://accounts.google.com/o/oauth2/v2/auth');
  expect(Object.fromEntries(google.searchParams)).toEqual({
    client_id: 'client', redirect_uri: origin + '/callback', scope: 'openid email https://www.googleapis.com/auth/calendar.events',
    response_type: 'code', prompt: 'consent', access_type: 'offline', state,
  });
  expect(state).toMatch(/^[\w-]+\.[\w-]{43}$/);
});

it.each(['https://claude.ai.evil.example/api/mcp/auth_callback', redirectUri + '/extra',
  'http://localhost:8787/callback', 'https://example.com'])('배포 환경에서 허용되지 않은 URI 거부 %s', async uri => {
  expect((await setup(uri).run('/authorize')).status).toBe(400);
});

it('로컬에서만 localhost 포트 허용, 미등록 클라이언트와 다른 경로 거부', async () => {
  const { provider, run } = setup('http://localhost:9000/callback', 'http://localhost:8787');
  expect((await run('/authorize')).status).toBe(302);
  provider.lookupClient.mockResolvedValue(null);
  expect((await run('/authorize')).status).toBe(400);
  expect((await run('/unknown')).status).toBe(404);
});

it('서명 변조, 다른 브라우저, 만료 시 코드 교환 전에 거절', async () => {
  vi.useFakeTimers();
  const { run, start, http } = setup();
  const { path, cookie, state } = await start();
  const altered = (state.startsWith('a') ? 'b' : 'a') + state.slice(1);
  expect((await run(path.replace(state, altered), cookie)).status).toBe(400);
  expect((await run(path)).status).toBe(400);
  vi.advanceTimersByTime(600001);
  expect((await run(path, cookie)).status).toBe(400);
  expect(http).not.toHaveBeenCalled();
});

it.each([['user@example.com', false], ['unknown@example.com', true]])('미검증 또는 목록 밖 이메일 %s', async (email, verified) => {
  const { run, start, http, kv, provider } = setup();
  const { path, cookie } = await start();
  http.mockResolvedValueOnce(Response.json(tokens))
    .mockResolvedValueOnce(Response.json({ email, email_verified: verified }));
  const response = await run(path, cookie);
  expect(response.status).toBe(403);
  expect(response.headers.get('content-type')).toContain('text/html');
  expect(await response.text()).not.toContain(email);
  expect(kv.size).toBe(0);
  expect(provider.completeAuthorization).not.toHaveBeenCalled();
});

it('코드 교환, 계정 정규화, 암호화, 승인 및 기존 refresh_token 보존', async () => {
  const { env, auth, http, provider, start, run, kv } = setup();
  expect(await userIdFromEmail(' USER@example.com ')).toBe(uid);
  await saveTokens(env, uid, tokens);
  const { cookie, path } = await start();
  http.mockResolvedValueOnce(Response.json({ scope: tokens.scope, access_token: 'updated', expires_in: 3600 }))
    .mockResolvedValueOnce(Response.json({ email: ' User@EXAMPLE.COM ', email_verified: true }));
  const response = await run(path, cookie);
  expect(response.status).toBe(302);
  expect(response.headers.get('location')).toBe(redirectUri + '?code=ok');
  expect(response.headers.get('set-cookie')).toContain('Max-Age=0');
  expect(http.mock.calls[0]![0]).toBe('https://oauth2.googleapis.com/token');
  expect(Object.fromEntries(http.mock.calls[0]![1]!.body as URLSearchParams)).toMatchObject({
    grant_type: 'authorization_code', code: 'test', redirect_uri: origin + '/callback',
  });
  expect(http.mock.calls[1]).toEqual(['https://openidconnect.googleapis.com/v1/userinfo',
    { headers: { Authorization: 'Bearer updated' } }]);
  expect(provider.completeAuthorization).toHaveBeenCalledWith({
    request: auth, userId: uid, props: { email: 'user@example.com', user_id: uid },
    metadata: { label: 'voice-calendar' }, scope: auth.scope,
  });
  const value = kv.get('goog:' + uid)!;
  expect(value).not.toContain('test-refresh');
  expect(JSON.parse(await openToken(key, uid, value))).toMatchObject({
    access_token: 'updated', refresh_token: 'test-refresh',
  });
  expect(await getGoogleAccessToken(env, uid)).toBe('updated');
  expect(http).toHaveBeenCalledTimes(2);
});

it('AES-GCM은 매번 새 12바이트 IV를 쓰고 잘못된 키와 다른 사용자를 거부한다', async () => {
  const value = await seal(key, uid, '테스트');
  expect(atob(value.split('.')[0]!)).toHaveLength(12);
  expect(value).not.toBe(await seal(key, uid, '테스트'));
  expect(await openToken(key, uid, value)).toBe('테스트');
  await expect(openToken(btoa('y'.repeat(32)), uid, value)).rejects.toThrow();
  await expect(openToken(key, 'other', value)).rejects.toThrow();
});

it('잔여 60초는 그대로 사용하고 59초에는 갱신 후 저장한다', async () => {
  vi.useFakeTimers();
  const { env, http } = setup();
  await saveTokens(env, uid, { ...tokens, expires_in: 60 });
  expect(await getGoogleAccessToken(env, uid)).toBe('test-access');
  expect(http).not.toHaveBeenCalled();
  vi.advanceTimersByTime(1000);
  http.mockResolvedValueOnce(Response.json({ access_token: 'fresh', expires_in: 3600 }));
  expect(await getGoogleAccessToken(env, uid)).toBe('fresh');
  expect(Object.fromEntries(http.mock.calls[0]![1]!.body as URLSearchParams)).toMatchObject({
    grant_type: 'refresh_token', refresh_token: 'test-refresh',
  });
  expect(await getGoogleAccessToken(env, uid)).toBe('fresh');
  expect(http).toHaveBeenCalledTimes(1);
});

it('저장값 없음, 손상, invalid_grant는 원문 없이 E_AUTH', async () => {
  const { env, http, kv } = setup();
  const denied = { code: 'E_AUTH', message: 'E_AUTH' };
  await expect(getGoogleAccessToken(env, uid)).rejects.toMatchObject(denied);
  kv.set('goog:' + uid, 'bad');
  await expect(getGoogleAccessToken(env, uid)).rejects.toMatchObject(denied);
  await saveTokens(env, uid, { ...tokens, expires_in: 20 });
  http.mockResolvedValueOnce(Response.json({ error: 'invalid_grant' }, { status: 400 }));
  await expect(getGoogleAccessToken(env, uid)).rejects.toMatchObject(denied);
});

it.each([undefined, '', 'openid email', 'https://www.googleapis.com/auth/calendar.events.readonly'])(
  '실제 일정 권한이 없거나 확인할 수 없으면 기존 토큰과 MCP 승인을 건드리지 않는다 (%s)', async scope => {
    const { env, run, start, http, kv, provider } = setup();
    await saveTokens(env, uid, tokens);
    const before = new Map(kv);
    const { path, cookie } = await start();
    http.mockResolvedValueOnce(Response.json({ ...tokens, scope }));
    const result = await run(path + '&scope=' + encodeURIComponent(tokens.scope), cookie);
    expect(result.status).toBe(403);
    const html = await result.text();
    expect(html).toContain('캘린더 일정 조회 및 수정');
    expect(html).not.toMatch(/test-access|test-refresh/);
    expect(kv).toEqual(before);
    expect(provider.completeAuthorization).not.toHaveBeenCalled();
    expect(http).toHaveBeenCalledTimes(1);
  });

it('갱신 응답에 일정 권한이 사라지면 저장하지 않는다', async () => {
  const { env, http, kv } = setup();
  await saveTokens(env, uid, { ...tokens, expires_in: 10 });
  const before = new Map(kv);
  http.mockResolvedValueOnce(Response.json({ ...tokens, scope: 'openid email' }));
  await expect(getGoogleAccessToken(env, uid)).rejects.toMatchObject({ code: 'E_AUTH' });
  expect(kv).toEqual(before);
});
