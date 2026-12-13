/** Worker 진입점 (소유: I1). 명세: docs/wp/I1.md */
import './env';
import { OAuthProvider } from '@cloudflare/workers-oauth-provider';
import { createHash, timingSafeEqual } from 'node:crypto';
import { createAuthHandler, userIdFromEmail, type AuthProps } from './auth';
import { evalStateSchema } from './deps';
import { VoiceCalendarMCP } from './mcp';

export { VoiceCalendarMCP };

const mcp = VoiceCalendarMCP.serve('/mcp');
const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);
const CLAUDE_CALLBACKS = new Set([
  'https://claude.ai/api/mcp/auth_callback',
  'https://claude.com/api/mcp/auth_callback',
]);

function allowedRedirect(uri: unknown, url: URL): boolean {
  if (typeof uri !== 'string') return false;
  if (CLAUDE_CALLBACKS.has(uri)) return true;
  if (!LOCAL_HOSTS.has(url.hostname) || !/^http:\/\/localhost:\d+(?:[/?]|$)/.test(uri)) return false;
  try {
    const target = new URL(uri);
    return target.hostname === 'localhost' && !target.hash;
  } catch {
    return false;
  }
}

function allowedEmails(env: Env): string[] {
  return (env.ALLOWED_EMAILS ?? '').split(',').map((email) => email.trim().toLowerCase()).filter(Boolean);
}

function sameSecret(expected?: string, supplied?: string | null): boolean {
  if (!expected || !supplied) return false;
  const hash = (value: string) => createHash('sha256').update(value, 'utf8').digest();
  return timingSafeEqual(hash(expected), hash(supplied));
}

function notFound(): Response {
  return new Response('Not found', { status: 404 });
}

function serveMcp(request: Request, env: Env, ctx: ExecutionContext, userId: string): Promise<Response> {
  const headers = new Headers(request.headers);
  headers.delete('Authorization');
  // 같은 세션 ID라도 사용자가 다르면 다른 Durable Object로 연결한다.
  const namespace = new Proxy(env.MCP_OBJECT, {
    get(target, key) {
      if (key === 'idFromName') return (name: string) => target.idFromName(`${name}:${userId}`);
      const value = Reflect.get(target, key, target);
      return typeof value === 'function' ? value.bind(target) : value;
    },
  });
  const sessionContext = Object.create(ctx, {
    props: { value: { user_id: userId } },
    waitUntil: { value: ctx.waitUntil.bind(ctx) },
    passThroughOnException: { value: ctx.passThroughOnException.bind(ctx) },
  }) as ExecutionContext;
  return mcp.fetch(new Request(request, { headers }), { ...env, MCP_OBJECT: namespace }, sessionContext);
}

function oauthFor(origin: string): OAuthProvider<Env> {
  return new OAuthProvider<Env>({
    resourceMetadata: { resource: origin + '/mcp', resource_name: 'voice-calendar' },
    apiRoute: '/mcp',
    apiHandler: {
      fetch(request, env, ctx) {
        const { email, user_id: uid } = (ctx.props ?? {}) as Partial<AuthProps>;
        if (!email || !uid || !/^u_[0-9a-f]{16}$/.test(uid) || !allowedEmails(env).includes(email)) {
          return new Response('Forbidden', { status: 403 });
        }
        return serveMcp(request, env, ctx, uid);
      },
    },
    defaultHandler: createAuthHandler(),
    authorizeEndpoint: '/authorize',
    tokenEndpoint: '/token',
    clientRegistrationEndpoint: '/register',
    clientIdMetadataDocumentEnabled: false,
    onError() { /* 공급자의 오류 설명은 로그에 남기지 않는다. */ },
    clientRegistrationCallback({ request, clientMetadata }) {
      const uris = clientMetadata.redirect_uris;
      const url = new URL(request.url);
      if (!Array.isArray(uris) || !uris.length || !uris.every((uri) => allowedRedirect(uri, url))) {
        return { code: 'invalid_redirect_uri', description: 'This redirect URI is not allowed.' };
      }
    },
  });
}

async function setEvalState(request: Request, env: Env): Promise<Response> {
  if (!sameSecret(env.EVAL_SECRET, request.headers.get('x-eval-secret'))) {
    return new Response('Unauthorized', { status: 401 });
  }
  const parsed = evalStateSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return new Response('Invalid evaluation state', { status: 400 });
  try {
    await env.KV.put('eval:state', JSON.stringify(parsed.data));
    return Response.json({ ok: true });
  } catch {
    return new Response('Evaluation state unavailable', { status: 500 });
  }
}

export default {
  async fetch(request, env, ctx): Promise<Response> {
    const url = new URL(request.url);
    const { pathname } = url;
    if (pathname === '/health') {
      return Response.json({ ok: true, name: 'voice-calendar-mcp', auth_mode: env.AUTH_MODE, eval_mode: env.EVAL_MODE });
    }
    const isMcp = pathname === '/mcp' || pathname.startsWith('/mcp/');
    const evalMode = env.AUTH_MODE === 'oauth' && env.EVAL_MODE === '1';
    if (pathname === '/__eval' || pathname.startsWith('/__eval/')) {
      if (!evalMode || pathname !== '/__eval/state') return notFound();
      if (request.method !== 'POST') return new Response(null, { status: 405, headers: { Allow: 'POST' } });
      return setEvalState(request, env);
    }
    if (env.AUTH_MODE === 'none') {
      if (!LOCAL_HOSTS.has(url.hostname)) {
        return new Response('AUTH_MODE=none은 로컬 개발에서만 허용됩니다.', { status: 403 });
      }
      return isMcp ? serveMcp(request, env, ctx, 'u_dev') : notFound();
    }
    if (env.AUTH_MODE !== 'oauth') return notFound();

    if (evalMode && isMcp) {
      const bearer = /^Bearer ([^\s]+)$/i.exec(request.headers.get('Authorization') ?? '')?.[1];
      if (sameSecret(env.EVAL_SECRET, bearer)) {
        const [email] = allowedEmails(env);
        if (!email) return new Response('Evaluation account unavailable', { status: 503 });
        return serveMcp(request, env, ctx, await userIdFromEmail(email));
      }
    }
    if (url.protocol !== 'https:' && !LOCAL_HOSTS.has(url.hostname)) return notFound();
    return oauthFor(url.origin).fetch(request, { ...env }, ctx);
  },
} satisfies ExportedHandler<Env>;