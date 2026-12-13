// Run against Wrangler --dry-run bundles. Miniflare intercepts all outbound fetches.
import assert from 'node:assert/strict';
import console from 'node:console';
import { createHash, randomBytes } from 'node:crypto';
import { resolve } from 'node:path';
import { URL, URLSearchParams } from 'node:url';
import { convertV4MiniflareOptions, Miniflare } from 'miniflare';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { fakeServices } from './mock-worker-services.mjs';

const origin = 'http://localhost:8787';
const callback = 'https://claude.ai/api/mcp/auth_callback';
const evalSecret = 'mock-eval-key-release';
const testCalendar = 'release-fixture@group.calendar.google.com';
const privateTitle = '릴리스 테스트용 비공개 제목';
const privateLocation = '릴리스 테스트용 비공개 장소';
const bindings = {
  AUTH_MODE: 'oauth',
  GOOGLE_CLIENT_ID: 'mock-google-id-release',
  GOOGLE_CLIENT_SECRET: 'mock-google-secret-release',
  COOKIE_ENCRYPTION_KEY: 'mock-cookie-secret-release',
  TOKEN_ENC_KEY: globalThis.btoa('t'.repeat(32)),
  ALLOWED_EMAILS: 'alpha@example.test,beta@example.test',
};
const json = (payload) => ({
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify(payload),
});
const auth = (token) => ({ Authorization: 'Bearer ' + token });
const slot = (date, time) => date + 'T' + time + ':00+09:00';
const addDays = (date, days) =>
  new Date(Date.parse(date + 'T00:00:00Z') + days * 86_400_000).toISOString().slice(0, 10);

async function usingWorker(environment, test) {
  const fake = fakeServices();
  const messages = [];
  const mf = new Miniflare(convertV4MiniflareOptions({
    handleStructuredLogs: (value) => messages.push(JSON.stringify(value.args ?? value)),
    telemetry: { enabled: false },
    workers: [{
      name: 'release-smoke',
      modules: true,
      scriptPath: resolve('dist', environment, 'index.js'),
      compatibilityDate: '2026-12-01',
      compatibilityFlags: ['nodejs_compat'],
      durableObjects: { MCP_OBJECT: { className: 'VoiceCalendarMCP', useSQLite: true } },
      kvNamespaces: ['KV', 'OAUTH_KV'],
      bindings: {
        ...bindings,
        EVAL_MODE: environment === 'eval' ? '1' : '0',
        // Production refuses evaluation even if this key was accidentally registered.
        EVAL_SECRET: evalSecret,
      },
      outboundService: fake.outboundService,
    }],
  }));
  const request = (path, options) => mf.dispatchFetch(new URL(path, origin), { ...options, redirect: 'manual' });
  const sessions = [];
  async function connect(token) {
    const transport = new StreamableHTTPClientTransport(new URL('/mcp', origin), {
      fetch: (input, init) => mf.dispatchFetch(input, init),
      requestInit: { headers: auth(token) },
    });
    const client = new Client({ name: 'release-smoke', version: '1' });
    await client.connect(transport);
    sessions.push({ client, transport });
    return {
      listTools: () => client.listTools(),
      sessionId: transport.sessionId,
      async call(name, args = {}) {
        const result = await client.callTool({ name, arguments: args });
        assert.equal(result.isError, undefined, name);
        return JSON.parse(result.content[0].text);
      },
    };
  }
  try {
    await mf.ready;
    await test({ request, connect, fake, mf });
    assert.ok(messages.some((line) => line.includes('prepare_event')), 'Tool logs must be captured');
    assert.equal(messages.some((line) => line.includes('agent_error')), false, 'Unexpected app runtime error');
    const privateValues = [privateTitle, privateLocation, 'alpha@example.test', 'beta@example.test',
      bindings.GOOGLE_CLIENT_SECRET, bindings.COOKIE_ENCRYPTION_KEY, bindings.TOKEN_ENC_KEY, 'mock-google-alpha', 'mock-refresh-alpha', 'fixture-state', evalSecret];
    for (const value of privateValues) {
      assert.equal(messages.some((line) => line.includes(value)), false, 'private values must stay out of application logs');
    }
    assert.equal(fake.requests.some(({ origin }) =>
      !['https://www.googleapis.com', 'https://oauth2.googleapis.com', 'https://openidconnect.googleapis.com'].includes(origin)), false);
  } finally {
    for (const { client, transport } of sessions) {
      await transport.terminateSession().catch(() => {});
      await client.close();
    }
    await mf.dispose();
  }
}

// The normal registration, authorization, callback and token endpoints are used.
async function oauthGrant(request, account, expectedCallback = 302) {
  const registration = await request('/register', json({
    redirect_uris: [callback], token_endpoint_auth_method: 'none',
  }));
  assert.equal(registration.status, 201);
  const { client_id } = await registration.json();
  const verifier = randomBytes(32).toString('base64url');
  const authorization = await request('/authorize?' + new URLSearchParams({
    client_id, redirect_uri: callback, response_type: 'code', state: 'fixture-state',
    code_challenge: createHash('sha256').update(verifier).digest('base64url'),
    code_challenge_method: 'S256', resource: origin + '/mcp',
  }));
  assert.equal(authorization.status, 302);
  const google = new URL(authorization.headers.get('Location'));
  assert.equal(google.origin, 'https://accounts.google.com');
  assert.equal(google.searchParams.get('redirect_uri'), origin + '/callback');
  const cookie = authorization.headers.get('Set-Cookie').split(';')[0];
  const path = '/callback?' + new URLSearchParams({ state: google.searchParams.get('state'), code: account });
  assert.equal((await request(path)).status, 400);
  const finished = await request(path, { headers: { Cookie: cookie } });
  assert.equal(finished.status, expectedCallback);
  if (expectedCallback !== 302) return undefined;
  const approved = new URL(finished.headers.get('Location'));
  assert.equal(approved.searchParams.get('state'), 'fixture-state');
  const token = await request('/token', {
    method: 'POST',
    body: new URLSearchParams({
      client_id, redirect_uri: callback, grant_type: 'authorization_code', code_verifier: verifier,
      code: approved.searchParams.get('code'), resource: origin + '/mcp',
    }),
  });
  assert.equal(token.status, 200);
  return (await token.json()).access_token;
}

await usingWorker('production', async ({ request, connect, fake, mf }) => {
  const health = await (await request('/health')).json();
  assert.equal(health.eval_mode, '0');
  assert.equal((await request('/mcp')).status, 401);
  assert.equal((await request('/mcp', { headers: auth(evalSecret) })).status, 401);
  assert.equal((await request('/__eval/state', json({}))).status, 404);
  assert.equal((await (await request('/.well-known/oauth-protected-resource/mcp')).json()).resource, origin + '/mcp');
  await oauthGrant(request, 'outsider', 403);
  const alphaToken = await oauthGrant(request, 'alpha');
  const betaToken = await oauthGrant(request, 'beta');
  const alpha = await connect(alphaToken);
  const secondAlpha = await connect(alphaToken);
  const beta = await connect(betaToken);
  const tools = (await alpha.listTools()).tools.map(({ name }) => name).sort();
  assert.deepEqual(tools, [
    'confirm', 'convert_lunar', 'find_free_time', 'get_context', 'list_events',
    'prepare_delete', 'prepare_event', 'prepare_update', 'undo_last', 'update_rules',
  ]);
  assert.notEqual(alpha.sessionId, beta.sessionId);
  const otherSession = await request('/mcp', {
    ...json({ jsonrpc: '2.0', id: 'fixture', method: 'tools/list', params: {} }),
    headers: {
      ...auth(betaToken), 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream',
      'Mcp-Session-Id': alpha.sessionId,
    },
  });
  assert.equal(otherSession.status, 404);

  const context = await alpha.call('get_context');
  assert.equal(context.status, 'ok');
  assert.equal((await alpha.call('update_rules', { buffer_min: 25 })).status, 'ok');
  assert.equal((await alpha.call('get_context')).data.rules.buffer_min, 25);
  assert.notEqual((await beta.call('get_context')).data.rules.buffer_min, 25);
  const lunar = await alpha.call('convert_lunar', { month: 1, day: 1, years: [2026] });
  assert.equal(lunar.status, 'ok');
  assert.equal(lunar.data.results[0].date, '2026-02-17');

  const date = addDays(context.data.now.slice(0, 10), 4);
  const from = slot(date, '00:00'), to = slot(addDays(date, 5), '00:00');
  assert.equal((await alpha.call('find_free_time', { from, to, duration_min: 30 })).status, 'ok');
  const prepared = await alpha.call('prepare_event', {
    title: privateTitle, location: privateLocation, start: slot(date, '15:00'), utterance: '',
  });
  assert.equal(prepared.status, 'needs_confirmation');
  const confirm = { confirm_token: prepared.confirm_token };
  assert.equal(fake.writes().length, 0);

  const denied = await beta.call('confirm', confirm);
  assert.equal(denied.data.error_code, 'E_TOKEN_TAMPERED');
  assert.equal(fake.writes().length, 0);

  const store = await mf.getKVNamespace('KV');
  const tokenKey = 'tok:' + prepared.confirm_token;
  const saved = await store.get(tokenKey);
  assert.ok(saved);
  const race = await Promise.all([alpha.call('confirm', confirm), secondAlpha.call('confirm', confirm)]);
  assert.equal(race.filter((result) => result.status === 'ok').length, 1);
  assert.equal(race.filter((result) => result.data.error_code === 'E_TOKEN_NOT_FOUND').length, 1);
  assert.equal(fake.writes().length, 1);
  await store.put(tokenKey, saved, { expirationTtl: 300 }); // Model a stale read after KV deletion.
  assert.equal((await alpha.call('confirm', confirm)).data.error_code, 'E_TOKEN_NOT_FOUND');
  assert.equal(fake.writes().length, 1);
  await store.delete(tokenKey);

  const listed = await alpha.call('list_events', { from, to });
  assert.equal(listed.candidates[0].title, privateTitle);
  assert.equal((await beta.call('list_events', { from, to })).data.total, 0);
  assert.equal((await beta.call('undo_last')).data.error_code, 'E_NOTHING_TO_UNDO');
  const id = listed.candidates[0].id;
  const update = await alpha.call('prepare_update', { target: { event_id: id }, changes: { shift_min: 30 }, utterance: '' });
  assert.equal(update.status, 'needs_confirmation');
  assert.equal(fake.writes().length, 1);
  assert.equal((await alpha.call('confirm', { confirm_token: update.confirm_token })).status, 'ok');
  assert.equal((await alpha.call('list_events', { from, to })).candidates[0].start, slot(date, '15:30'));

  const removal = await alpha.call('prepare_delete', { target: { event_id: id } });
  assert.equal(removal.status, 'needs_confirmation');
  assert.equal(fake.writes().length, 2);
  assert.equal((await alpha.call('confirm', { confirm_token: removal.confirm_token })).status, 'ok');
  assert.equal((await alpha.call('list_events', { from, to })).data.total, 0);
  assert.equal((await alpha.call('undo_last')).status, 'ok');
  assert.equal((await alpha.call('list_events', { from, to })).candidates[0].start, slot(date, '15:30'));

  const repeated = await alpha.call('prepare_event', {
    title: 'fixture repeat', start: slot(addDays(date, 1), '15:00'),
    recurrence: { freq: 'daily', count: 3 }, utterance: '',
  });
  assert.equal(repeated.status, 'needs_confirmation');
  assert.equal(fake.writes().length, 4);
  assert.equal((await alpha.call('confirm', { confirm_token: repeated.confirm_token })).status, 'ok');
  assert.equal((await alpha.call('confirm', { confirm_token: repeated.confirm_token })).data.error_code, 'E_TOKEN_NOT_FOUND');
  assert.equal((await alpha.call('list_events', { from, to, query: 'fixture repeat' })).data.total, 3);
  assert.equal(fake.writes().length, 5);
  fake.rejectCalendar(403);
  const refused = await alpha.call('list_events', { from, to });
  assert.equal(refused.data.error_code, 'E_CALENDAR');
  assert.equal(refused.data.reason, 'calendar_scope');
  assert.match(refused.speak, /다시 연결/);
  assert.doesNotMatch(JSON.stringify(refused), /private diagnostic/);
  assert.equal(fake.writes().length, 5);
  fake.rejectCalendar();
  assert.equal((await alpha.call('list_events', { from, to })).data.error_code, 'E_AUTH');
});
console.info('Production Workerd: OAuth, 10 MCP tools, CRUD/restore, repeat, privacy, auth isolation and one-write confirmation OK');

await usingWorker('eval', async ({ request, connect, fake }) => {
  const setState = (value, secret = evalSecret) => request('/__eval/state', {
    ...json(value), headers: { 'Content-Type': 'application/json', 'x-eval-secret': secret },
  });
  assert.equal((await (await request('/health')).json()).eval_mode, '1');
  assert.equal((await request('/mcp')).status, 401);
  assert.equal((await setState({ now: null }, 'wrong')).status, 401);
  assert.equal((await setState({ calendar_id: 'primary' })).status, 400);
  await oauthGrant(request, 'alpha');
  const evaluation = await connect(evalSecret);
  const from = slot('2026-12-14', '00:00'), to = slot('2026-12-15', '00:00');
  const calendarRequests = () => fake.requests.filter(({ origin }) => origin === 'https://www.googleapis.com');
  assert.equal((await evaluation.call('list_events', { from, to })).data.error_code, 'E_CALENDAR');
  assert.equal(calendarRequests().length, 0);

  assert.equal((await setState({ calendar_id: testCalendar, now: slot('2026-12-22', '09:00') })).status, 200);
  const context = await evaluation.call('get_context');
  assert.equal(context.data.now, slot('2026-12-22', '09:00'));
  assert.ok(context.data.holidays.some(({ date }) => date === '2026-12-25'));

  assert.equal((await setState({ calendar_id: testCalendar, now: slot('2026-12-12', '09:00') })).status, 200);
  fake.eventsFor('alpha', testCalendar).set('fixture-neighbor', {
    id: 'fixture-neighbor', summary: 'fixture', location: '강남',
    start: { dateTime: slot('2026-12-14', '15:00') }, end: { dateTime: slot('2026-12-14', '16:00') },
  });
  const prepared = await evaluation.call('prepare_event', {
    title: 'fixture travel', location: '여의도', start: slot('2026-12-14', '16:30'),
    utterance: '월요일 오후 네 시 반 여의도 일정',
  });
  assert.equal(prepared.status, 'needs_confirmation');
  const travel = prepared.issues.find(({ code }) => code === 'TRAVEL_TIGHT');
  assert.equal(travel.data.minutes, 35);
  assert.equal(travel.data.gap_min, 30);
  assert.equal(fake.writes().length, 0);
  assert.equal((await setState({ calendar_id: testCalendar, now: slot('2026-12-12', '09:05') })).status, 200);
  assert.equal((await evaluation.call('confirm', { confirm_token: prepared.confirm_token })).data.error_code, 'E_TOKEN_EXPIRED');
  assert.equal(fake.writes().length, 0);
  assert.ok(calendarRequests().length);
  assert.ok(calendarRequests().every(({ path }) => path.includes(encodeURIComponent(testCalendar))));
});
console.info('Eval Workerd: E3 holidays and travel fixtures, forced calendar isolation, auth and expiry OK');
