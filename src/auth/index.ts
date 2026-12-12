/** A6 인증(OAuth 제공자 + Google OAuth) — 스텁. 명세: docs/wp/A6.md */
import { NotImplementedError } from '../contracts';

/** OAuth 완료 뒤 MCP 세션(this.props)에 들어가는 값 */
export interface AuthProps extends Record<string, unknown> {
  /** 소문자 이메일 */
  email: string;
  /** 'u_' + sha256(email) 앞 16자 (D-18) */
  user_id: string;
}

/** OAuthProvider의 defaultHandler: /authorize, /callback 처리 */
export function createAuthHandler(): ExportedHandler<Env> {
  throw new NotImplementedError('A6', 'handler');
}

/** KV에 암호화 저장된 Google 토큰을 꺼내고, 만료 60초 전이면 갱신해서 돌려준다 */
export async function getGoogleAccessToken(_env: Env, _userId: string): Promise<string> {
  throw new NotImplementedError('A6', 'getGoogleAccessToken');
}

export async function userIdFromEmail(_email: string): Promise<string> {
  throw new NotImplementedError('A6', 'userIdFromEmail');
}
