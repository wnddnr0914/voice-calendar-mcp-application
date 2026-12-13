import { afterEach, expect, it, vi } from 'vitest';
import { register as registerLoader } from 'node:module';
import { userIdFromEmail } from '../../src/auth';
import { NotImplementedError, ToolFailure, type ToolDef } from '../../src/contracts';
import { runTool } from '../../src/mcp';
import { TOOLS } from '../../src/tools';
import { makeDeps, MemoryKv } from '../fakes';

const mcpFetch = vi.hoisted(() => vi.fn(async (request: Request, env: Env, ctx: ExecutionContext) => {
  return Response.json({
    props: ctx.props,
    object: env.MCP_OBJECT.idFromName('streamable-http:test'),
    authorization: request.headers.get('Authorization'),
  });
}));
vi.mock('agents/mcp', () => ({
  McpAgent: class { static serve() { return { fetch: mcpFetch }; } },
}));

// OAuthProvider의 Worker 베이스 클래스만 Node용으로 제공한다.
registerLoader('data:text/javascript,' + encodeURIComponent(`
  export function resolve(specifier, context, nextResolve) {
    if (specifier === 'cloudflare:workers') {
      return { url: 'data:text/javascript,export class WorkerEntrypoint {}', shortCircuit: true };
    }
    return nextResolve(specifier, context);
  }
`));
const { default: worker } = await import('../../src/index');

const origin = 'https://worker.example';
const localOrigin = 'http://localhost:8787';
const callback = 'https://claude.ai/api/mcp/auth_callback';
const fakeEmail = 'oauth-test@example.com';
const evalSecret = 'fake-eval-secret';

function setup(vars: Partial<Env> = {}) {
  const kv = new MemoryKv();
  const oauthKv = new MemoryKv();
  const oauth = {
    async get(key: string, options?: { type?: string }) {
      const value = await oauthKv.get(key);
      return value && options?.type === 'json' ? JSON.parse(value) : value;
    },
    put: oauthKv.put.bind(oauthKv),
    delete: oauthKv.delete.bind(oauthKv),
    async list() { return { keys: [], list_complete: true }; },
  };
  const env = {
    KV: kv, OAUTH_KV: oauth, AUTH_MODE: 'oauth', EVAL_MODE: '0',
    MCP_OBJECT: { idFromName: (name: string) => name }, ...vars,
  } as Env;
  const request = (path: string, init?: RequestInit, base = origin) =>
    worker.fetch(new Request(new URL(path, base), init) as Parameters<typeof worker.fetch>[0], env, {
      waitUntil: vi.fn(), passThroughOnException: vi.fn(),
    } as unknown as ExecutionContext);
  return { env, kv, request };
}

const json = (value: unknown) => ({
  method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(value),
});
const register = (uri: string) => json({ redirect_uris: [uri], token_endpoint_auth_method: 'none' });

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  mcpFetch.mockClear();
});

it('keeps health public and protects MCP in production and on non-local development hosts', async () => {
  const prod = setup({ EVAL_SECRET: evalSecret });
  expect(await (await prod.request('/health')).json()).toMatchObject({ auth_mode: 'oauth', eval_mode: '0' });
  const unauth = await prod.request('/mcp', { headers: { Authorization: 'Bearer ' + evalSecret } });
  expect(unauth.status).toBe(401);
  expect(unauth.headers.get('WWW-Authenticate')).toContain('/.well-known/oauth-protected-resource/mcp');
  expect(await (await prod.request('/.well-known/oauth-protected-resource/mcp')).json()).toMatchObject({
    resource: origin + '/mcp', authorization_servers: [origin],
  });
  expect((await prod.request('/__eval/state', { method: 'POST' })).status).toBe(404);
  expect(mcpFetch).not.toHaveBeenCalled();

  const dev = setup({ AUTH_MODE: 'none' });
  expect((await dev.request('/mcp')).status).toBe(403);
  expect(await (await dev.request('/mcp', undefined, localOrigin)).json()).toEqual({
    props: { user_id: 'u_dev' }, object: 'streamable-http:test:u_dev', authorization: null,
  });
});

it('restricts evaluation state and bearer access to a configured evaluation deployment', async () => {
  const { request, kv, env } = setup({ EVAL_MODE: '1', EVAL_SECRET: evalSecret });
  const state = { now: '2026-12-13T09:30+09:00', calendar_id: 'fixture@group.calendar.google.com' };
  const post = (value: unknown, secret = evalSecret) => request('/__eval/state', {
    ...json(value), headers: { 'x-eval-secret': secret },
  });
  expect((await post(state, 'incorrect')).status).toBe(401);
  expect(await kv.get('eval:state')).toBeNull();
  expect((await request('/__eval/state')).status).toBe(405);
  expect((await post({ now: '2026-02-31T12:00:00+09:00' })).status).toBe(400);
  for (const invalid of ['..', 'primary', 'person@example.test']) {
    expect((await post({ calendar_id: invalid })).status).toBe(400);
  }
  expect((await post(state)).status).toBe(200);
  expect(JSON.parse((await kv.get('eval:state'))!)).toEqual(state);
  expect((await post({ now: null })).status).toBe(200);

  const mcp = (token: string) => request('/mcp', { headers: { Authorization: 'Bearer ' + token } });
  expect((await mcp('incorrect')).status).toBe(401);
  expect((await mcp(evalSecret)).status).toBe(503);
  env.ALLOWED_EMAILS = ' ,  OAUTH-TEST@example.com , ignored@example.com ';
  const uid = await userIdFromEmail(fakeEmail);
  expect(await (await mcp(evalSecret)).json()).toEqual({
    props: { user_id: uid }, object: 'streamable-http:test:' + uid, authorization: null,
  });
  delete env.EVAL_SECRET;
  expect((await mcp(evalSecret)).status).toBe(401);
  expect((await post(state)).status).toBe(401);
});

it('enforces the DCR callback allowlist and handles malformed or unconfigured OAuth', async () => {
  const { request } = setup();
  expect((await request('/register', register('https://example.net/callback'))).status).toBe(400);
  expect((await request('/register', register('http://localhost:3000/callback'))).status).toBe(400);
  expect((await request('/register', register('http://localhost:3000/callback'), localOrigin)).status).toBe(201);
  expect((await request('/register', register(callback))).status).toBe(201);
  expect((await request('/token', { method: 'POST', body: new URLSearchParams({ grant_type: 'invalid' }) })).status).toBe(401);
  expect((await request('/authorize')).status).toBe(500);
});

it('links Google OAuth to a provider grant using mocked Google responses', async () => {
  const { env, kv, request } = setup({
    GOOGLE_CLIENT_ID: 'fake-client', GOOGLE_CLIENT_SECRET: 'fake-client-secret',
    COOKIE_ENCRYPTION_KEY: 'fake-cookie-key', TOKEN_ENC_KEY: btoa('x'.repeat(32)), ALLOWED_EMAILS: fakeEmail,
  });
  const fetch = vi.fn<typeof globalThis.fetch>()
    .mockResolvedValueOnce(Response.json({ access_token: 'mock-google-access', scope: 'openid email https://www.googleapis.com/auth/calendar.events', refresh_token: 'mock-google-refresh', expires_in: 3600 }))
    .mockResolvedValueOnce(Response.json({ email: fakeEmail, email_verified: true }));
  vi.stubGlobal('fetch', fetch);

  const registration = await request('/register', register(callback));
  expect(registration.status).toBe(201);
  const { client_id } = await registration.json<{ client_id: string }>();
  const verifier = 'a'.repeat(43);
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier));
  const challenge = Buffer.from(hash).toString('base64url');
  const query = new URLSearchParams({
    client_id, redirect_uri: callback, state: 'fake-claude-state', response_type: 'code',
    code_challenge: challenge, code_challenge_method: 'S256', resource: origin + '/mcp',
  });
  const authorize = await request('/authorize?' + query);
  expect(authorize.status).toBe(302);
  const google = new URL(authorize.headers.get('Location')!);
  expect(google.origin).toBe('https://accounts.google.com');
  expect(google.searchParams.get('redirect_uri')).toBe(origin + '/callback');
  expect(google.searchParams.get('scope')).toContain('/auth/calendar.events');
  const cbQuery = new URLSearchParams({ state: google.searchParams.get('state')!, code: 'mock-google-code' });
  expect((await request('/callback?' + cbQuery)).status).toBe(400);
  expect(fetch).not.toHaveBeenCalled();

  const cookie = authorize.headers.get('Set-Cookie')!.split(';')[0]!;
  const cb = await request('/callback?' + cbQuery, { headers: { Cookie: cookie } });
  expect(cb.status).toBe(302);
  const approved = new URL(cb.headers.get('Location')!);
  expect(approved.searchParams.get('state')).toBe('fake-claude-state');
  const uid = await userIdFromEmail(fakeEmail);
  expect(await kv.get('goog:' + uid)).toMatch(/^[\w+/=]+\.[\w+/=]+$/);
  expect(await kv.get('goog:' + uid)).not.toContain('mock-google-refresh');

  const token = await request('/token', {
    method: 'POST',
    body: new URLSearchParams({
      client_id, grant_type: 'authorization_code', code: approved.searchParams.get('code')!,
      redirect_uri: callback, code_verifier: verifier, resource: origin + '/mcp',
    }),
  });
  expect(token.status).toBe(200);
  const { access_token } = await token.json<{ access_token: string }>();
  const headers = { Authorization: 'Bearer ' + access_token };
  expect(await (await request('/mcp', { headers })).json()).toEqual({
    props: { user_id: uid }, object: 'streamable-http:test:' + uid, authorization: null,
  });
  env.ALLOWED_EMAILS = 'different@example.com';
  expect((await request('/mcp', { headers })).status).toBe(403);
});

it('reports safe errors for validation, setup failures and handler failures', async () => {
  const base = TOOLS.find((tool) => tool.name === 'prepare_event')!;
  const { deps, logs } = makeDeps();
  const privateInput = { title: '비공개 제목', location: '비공개 장소', start: '2026-12-14T15:00:00+09:00', utterance: '' };
  const load = vi.fn(async () => deps);
  expect((await runTool(base, { title: 2 }, deps)).data?.error_code).toBe('E_INVALID_INPUT');

  const quiet = vi.spyOn(console, 'log').mockImplementation(() => {});
  expect((await runTool(base, { title: 2 }, load)).data?.error_code).toBe('E_INVALID_INPUT');
  expect(load).not.toHaveBeenCalled();
  load.mockRejectedValueOnce(new Error(privateInput.title));
  expect((await runTool(base, privateInput, load)).data?.error_code).toBe('E_INTERNAL');
  expect(quiet).toHaveBeenCalledTimes(2);
  const toolWithError = (error: Error): ToolDef => ({ ...base, async handler() { throw error; } });
  expect((await runTool(toolWithError(new NotImplementedError('I1', 'fixture')), privateInput, deps)).data?.error_code)
    .toBe('E_NOT_IMPLEMENTED');
  expect(await runTool(toolWithError(new ToolFailure('E_AUTH')), privateInput, deps))
    .toEqual({ status: 'error', speak: '캘린더 연결이 끊겼어요. 커넥터를 다시 연결해 주세요.', data: { error_code: 'E_AUTH' } });
  expect(JSON.stringify([logs, quiet.mock.calls])).not.toMatch(/비공개 제목|비공개 장소/);
});
