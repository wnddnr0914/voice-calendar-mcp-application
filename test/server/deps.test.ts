import { afterEach, expect, it, vi } from 'vitest';
import { saveTokens } from '../../src/auth/google';
import { createDeps } from '../../src/deps';
import { MemoryKv } from '../fakes';

const now = '2026-12-13T15:00:00+09:00';
const uid = 'u_ae92ce625590b105';

function makeEnv(evalMode: Env['EVAL_MODE'] = '0') {
  const kv = new MemoryKv();
  const env = { KV: kv, AUTH_MODE: 'oauth', EVAL_MODE: evalMode } as unknown as Env;
  return { env, kv };
}

afterEach(() => vi.unstubAllGlobals());

it('uses a fixed clock and fixtures in evaluation, guards the calendar until it is used', async () => {
  const { env, kv } = makeEnv('1');
  await kv.put('eval:state', JSON.stringify({ now, calendar_id: 'voice-test@group.calendar.google.com' }));
  const fetch = vi.fn();
  vi.stubGlobal('fetch', fetch);
  const deps = await createDeps(env, { user_id: uid });
  expect(deps.eval_mode).toBe(true);
  expect(deps.clock.now()).toBe(now);
  expect(await deps.holidays.between('2049-01-01', '2049-01-02')).toEqual({ holidays: [], failed: false });
  expect(await deps.travel.estimate('미등록 출발지', '미등록 목적지', 'car')).toEqual({ ok: false, reason: 'no_place' });
  expect(deps.lunar.toSolar(2026, 1, 1, false)).toBe('2026-02-17');
  await expect(deps.calendar.get('missing')).rejects.toMatchObject({ code: 'E_AUTH' });
  expect(fetch).not.toHaveBeenCalled();
});

it('isolates KV state per user and degrades without holiday and Kakao keys', async () => {
  const { env, kv } = makeEnv();
  await kv.put('eval:state', JSON.stringify({ now: '2026-01-01T00:00:00+09:00', calendar_id: 'ignored' }));
  const fetch = vi.fn();
  vi.stubGlobal('fetch', fetch);
  const local = await createDeps(env);
  const user = await createDeps(env, { user_id: uid });
  await user.rules.patch({ buffer_min: 30, travel: { check: true, mode: 'car' } });
  const configured = await createDeps(env, { user_id: uid });
  expect(user.eval_mode).toBe(false);
  expect(user.clock.now()).toMatch(/\+09:00$/);
  expect(user.clock.now()).not.toMatch(/^2026-01-01/);
  expect((await configured.rules.get()).rules.buffer_min).toBe(30);
  expect((await local.rules.get()).configured).toBe(false);
  expect(await configured.holidays.between('2026-12-25', '2026-12-25')).toEqual({ holidays: [], failed: true });
  expect(await configured.travel.estimate('서울', '성남', 'car')).toEqual({ ok: false, reason: 'api_error' });
  const action = { kind: 'delete', scope: 'this', target_id: 'fixture' } as const;
  const { token } = await user.tokens.issue(action);

  expect(await configured.tokens.consume(token)).toEqual({ ok: true, action });
  expect(fetch).not.toHaveBeenCalled();
});

it.each(['0', '1'] as const)('calls the selected Calendar API as the authenticated user (EVAL_MODE=%s)', async (mode) => {
  const { env, kv } = makeEnv(mode);
  await kv.put('eval:state', JSON.stringify({ now, calendar_id: 'voice-test@group.calendar.google.com' }));
  env.GOOGLE_CLIENT_ID = 'fake-id';
  env.GOOGLE_CLIENT_SECRET = 'fake-secret';
  env.TOKEN_ENC_KEY = btoa('x'.repeat(32));
  await saveTokens(env, uid, { access_token: 'fake-google-token', expires_in: 3600 });
  const start = '2026-12-14T15:00:00+09:00';
  const end = '2026-12-14T16:00:00+09:00';
  const fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValueOnce(Response.json({
    id: 'test-event-id', summary: '치과', start: { dateTime: start }, end: { dateTime: end },
  }));
  vi.stubGlobal('fetch', fetch);

  const deps = await createDeps(env, { user_id: uid });
  await expect(deps.calendar.insert({ title: '치과', start, end })).resolves.toMatchObject({ start, end });
  const [url, init] = fetch.mock.calls[0]!;
  const selected = mode === '1' ? 'voice-test%40group.calendar.google.com' : 'primary';
  expect(new URL(String(url)).pathname).toBe('/calendar/v3/calendars/' + selected + '/events');
  expect(new Headers(init?.headers).get('Authorization')).toBe('Bearer fake-google-token');
  const payload = JSON.parse(String(init?.body));
  expect(payload.extendedProperties?.private?.vc_eval).toBe(mode === '1' ? '1' : undefined);
});

it('does not use Google when evaluation state has no calendar or contains a primary calendar', async () => {
  const { env, kv } = makeEnv('1');
  const fetch = vi.fn();
  vi.stubGlobal('fetch', fetch);
  const deps = await createDeps(env, { user_id: uid });
  await expect(deps.calendar.list({ from: now, to: '2026-12-14T15:00:00+09:00' }))
    .rejects.toMatchObject({ code: 'E_CALENDAR' });
  await expect(deps.calendar.insert({ title: 'test', start: now, end: '2026-12-13T16:00:00+09:00' }))
    .rejects.toMatchObject({ code: 'E_CALENDAR' });
  await kv.put('eval:state', JSON.stringify({ now, calendar_id: 'primary' }));
  await expect(createDeps(env, { user_id: uid })).rejects.toThrow();
  expect(fetch).not.toHaveBeenCalled();
});

it('scopes evaluation tokens and undo history to the chosen calendar', async () => {
  const { env, kv } = makeEnv('1');
  await kv.put('eval:state', JSON.stringify({ now, calendar_id: 'one@group.calendar.google.com' }));
  const one = await createDeps(env, { user_id: uid });
  const action = { kind: 'delete', scope: 'this', target_id: 'fixture' } as const;
  const { token } = await one.tokens.issue(action);
  const entry = { id: 'test', at: now, kind: 'delete', summary: 'fixture' } as const;
  await one.history.push(entry);

  await kv.put('eval:state', JSON.stringify({ now, calendar_id: 'two@group.calendar.google.com' }));
  const two = await createDeps(env, { user_id: uid });
  expect(await two.history.peekLast()).toBeNull();
  expect(await two.tokens.consume(token)).toEqual({ ok: false, reason: 'tampered' });
  expect(await one.tokens.consume(token)).toEqual({ ok: true, action });
  expect(await one.history.peekLast()).toEqual(entry);
});
