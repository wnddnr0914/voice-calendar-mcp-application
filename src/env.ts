/**
 * Worker 환경 (소유: C0). 바인딩·vars 타입은 `npm run types`가 만든 worker-configuration.d.ts에 있고,
 * 여기서는 vars에 두지 않는 비밀 값을 더한다 (값 얻는 법: docs/setup.md).
 */
export {};

declare global {
  interface Env {
    GOOGLE_CLIENT_ID?: string;
    GOOGLE_CLIENT_SECRET?: string;
    COOKIE_ENCRYPTION_KEY?: string;
    TOKEN_ENC_KEY?: string;
    ALLOWED_EMAILS?: string;
    KAKAO_REST_API_KEY?: string;
    HOLIDAY_API_KEY?: string;
    EVAL_SECRET?: string;
  }
}
