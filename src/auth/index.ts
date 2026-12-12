import type { OAuthHelpers } from '@cloudflare/workers-oauth-provider';
import { issueState, userIdFromEmail, verifyState } from './crypto';
import { exchange, saveTokens } from './google';

export { userIdFromEmail };
export { getGoogleAccessToken } from './google';

export interface AuthProps extends Record<string, unknown> {
  email: string;
  user_id: string;
}

const callbacks = new Set([
  'https://claude.ai/api/mcp/auth_callback',
  'https://claude.com/api/mcp/auth_callback',
]);

function allowed(uri: string, url: URL) {
  if (callbacks.has(uri)) return true;
  if (!['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)) return false;
  try {
    const target = new URL(uri);
    return /^http:\/\/localhost:\d+(?:[/?]|$)/.test(uri) && target.hostname === 'localhost' && !target.hash;
  } catch {
    return false;
  }
}

function failure(status: number) {
  const message = status === 403 ? '사용이 허용된 Google 계정인지 확인해 주세요.' : '인증을 다시 시작해 주세요.';
  return new Response('<!doctype html><html lang="ko"><meta charset="utf-8"><p>' + message + '</p></html>', {
    status, headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' },
  });
}

function redirect(location: string, cookie: string) {
  return new Response(null, { status: 302, headers: {
    Location: location, 'Set-Cookie': cookie, 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer',
  } });
}

async function handle(request: Request, env: Env) {
  const url = new URL(request.url);
  if (request.method !== 'GET' || !['/authorize', '/callback'].includes(url.pathname)) {
    return new Response('Not found', { status: 404 });
  }
  const provider = (env as Env & { OAUTH_PROVIDER: OAuthHelpers }).OAUTH_PROVIDER;
  const secret = env.COOKIE_ENCRYPTION_KEY;
  if (!provider || !secret || !env.GOOGLE_CLIENT_ID) return failure(500);
  const callback = url.origin + '/callback';
  const secure = url.protocol === 'https:';
  const cookieName = secure ? '__Host-vc_login' : 'vc_login';
  const attrs = '; Path=/; HttpOnly; SameSite=Lax' + (secure ? '; Secure' : '');

  if (url.pathname === '/authorize') {
    const auth = await provider.parseAuthRequest(request).catch(() => null);
    if (!auth?.clientId || !allowed(auth.redirectUri, url) || !await provider.lookupClient(auth.clientId)) {
      return failure(400);
    }
    const { state, nonce } = await issueState(auth, url.origin, secret);
    const google = new URL('https://accounts.google.com/o/oauth2/v2/auth');
    google.search = new URLSearchParams({
      client_id: env.GOOGLE_CLIENT_ID, redirect_uri: callback, response_type: 'code',
      scope: 'openid email https://www.googleapis.com/auth/calendar.events',
      access_type: 'offline', prompt: 'consent', state,
    }).toString();
    return redirect(google.href, cookieName + '=' + nonce + '; Max-Age=600' + attrs);
  }

  const nonce = request.headers.get('Cookie')?.split(';').map(c => c.trim())
    .find(c => c.startsWith(cookieName + '='))?.slice(cookieName.length + 1);
  const code = url.searchParams.get('code');
  const auth = await verifyState(url.searchParams.get('state') ?? '', nonce ?? '', url.origin, secret);
  if (!code || !auth || !allowed(auth.redirectUri, url)) return failure(400);

  const tokens = await exchange(env, { code, redirect_uri: callback, grant_type: 'authorization_code' });
  const info = await fetch('https://openidconnect.googleapis.com/v1/userinfo', {
    headers: { Authorization: 'Bearer ' + tokens.access_token },
  });
  if (!info.ok) return failure(502);
  const profile = await info.json<{ email?: string; email_verified?: boolean }>();
  const email = profile.email?.trim().toLowerCase();
  const emails = env.ALLOWED_EMAILS?.split(',').map(s => s.trim().toLowerCase());
  if (!email || profile.email_verified !== true || !emails?.includes(email)) return failure(403);

  const uid = await userIdFromEmail(email);
  await saveTokens(env, uid, tokens);
  const props: AuthProps = { email, user_id: uid };
  const { redirectTo } = await provider.completeAuthorization({
    request: auth, userId: uid, metadata: { label: 'voice-calendar' }, scope: auth.scope, props,
  });
  return redirect(redirectTo, cookieName + '=; Max-Age=0' + attrs);
}

/** OAuthProvider의 기본 핸들러로 Google 로그인과 콜백을 처리한다. */
export function createAuthHandler(): ExportedHandler<Env> {
  return {
    async fetch(request, env) {
      try {
        return await handle(request, env);
      } catch {
        // 외부 응답이나 예외에 포함된 인증 정보를 전달하지 않는다.
        return failure(502);
      }
    },
  };
}
