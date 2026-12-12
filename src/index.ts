/**
 * Worker 진입점 (소유: I1). 명세: docs/wp/I1.md
 * 지금은 C0의 개발용 버전이다: AUTH_MODE=none이면 로컬(localhost)에서만 /mcp를 인증 없이 연다.
 * OAuth(A6) 연결과 평가 모드 엔드포인트는 I1이 붙인다.
 */
import './env';
import { VoiceCalendarMCP } from './mcp';

export { VoiceCalendarMCP };

const mcp = VoiceCalendarMCP.serve('/mcp');
const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);

export default {
  async fetch(request, env, ctx): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname === '/health') {
      return Response.json({ ok: true, name: 'voice-calendar-mcp', auth_mode: env.AUTH_MODE, eval_mode: env.EVAL_MODE });
    }
    if (env.AUTH_MODE !== 'none') {
      return new Response('OAuth 모드는 A6·I1 구현 후 사용할 수 있습니다.', { status: 501 });
    }
    if (!LOCAL_HOSTS.has(url.hostname)) {
      return new Response('AUTH_MODE=none은 로컬 개발에서만 허용됩니다.', { status: 403 });
    }
    if (url.pathname === '/mcp' || url.pathname.startsWith('/mcp/')) {
      return mcp.fetch(request, env, ctx);
    }
    return new Response('Not found', { status: 404 });
  },
} satisfies ExportedHandler<Env>;
