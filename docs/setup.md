# 사람이 할 일: 계정·키 발급과 0주차 확인

WP [H0](wp/H0.md)의 화면별 순서다. 비밀 값은 저장소·이슈·PR에 쓰지 않는다. 에이전트에게는 secret **이름**만 알려 준다.

## 1. Cloudflare

1. `npx wrangler login`
2. KV 네임스페이스 4개 생성
   ```bash
   npx wrangler kv namespace create OAUTH_KV --env production
   npx wrangler kv namespace create KV --env production
   npx wrangler kv namespace create OAUTH_KV --env eval
   npx wrangler kv namespace create KV --env eval
   ```
3. 나온 id 4개를 `wrangler.jsonc`의 자리표시자(`0000…0001`~`0004`)와 바꾸는 PR을 관리자(C0)에게 요청한다. 맨 위(개발용) 블록은 바꾸지 않아도 된다.

## 2. Google Cloud

1. 새 프로젝트 → 'API 및 서비스' → Google Calendar API 사용 설정.
2. OAuth 동의 화면: 외부, 앱 이름, 테스트 사용자에 본인 계정. 범위 `openid`, `email`, `.../auth/calendar.events`.
3. 사용자 인증 정보 → OAuth 클라이언트 ID(웹 애플리케이션). 승인된 리디렉션 URI:
   - `http://localhost:8787/callback`
   - `https://voice-calendar-mcp.<계정 하위 도메인>.workers.dev/callback`
   - `https://voice-calendar-mcp-eval.<계정 하위 도메인>.workers.dev/callback`
4. 앱이 '테스트' 상태면 refresh token이 7일 뒤 만료된다. 실사용 전에 '프로덕션'으로 게시한다(개인용이라 미인증 경고 화면은 감수).
5. Google 캘린더에서 평가 전용 캘린더를 하나 만들고 '캘린더 통합'의 캘린더 ID를 적어 둔다.

## 3. 카카오디벨로퍼스

1. 이 프로젝트용 애플리케이션을 만든다. 무료 쿼터가 계정의 첫 카카오맵 앱에만 주어지므로, 가능하면 첫 앱으로 만든다.
2. 카카오맵 API 활성화, REST API 키 확인.
3. 카카오모빌리티 길찾기 API의 무료 쿼터를 확인한다.

## 4. 공공데이터포털

'한국천문연구원_특일 정보'에 활용 신청 → 일반 인증키(디코딩)를 받는다.

## 5. 비밀 값 등록

로컬: `.dev.vars.example`을 `.dev.vars`로 복사해 채운다.

배포(운영·평가 각각):

```bash
npx wrangler secret put GOOGLE_CLIENT_ID --env production
npx wrangler secret put GOOGLE_CLIENT_SECRET --env production
npx wrangler secret put COOKIE_ENCRYPTION_KEY --env production   # openssl rand -hex 32
npx wrangler secret put TOKEN_ENC_KEY --env production           # openssl rand -base64 32
npx wrangler secret put ALLOWED_EMAILS --env production          # 본인 Gmail
npx wrangler secret put KAKAO_REST_API_KEY --env production
npx wrangler secret put HOLIDAY_API_KEY --env production
# 평가 배포는 --env eval로 같은 것 + EVAL_SECRET
```

## 6. 0주차 확인

[X0](wp/X0.md)가 병합되면 `spike/ping/README.md`대로 ping 서버를 배포하고, 휴대폰 Claude 앱 음성 모드와 텍스트 채팅에서 확인한 결과를 `docs/week0-results.md`에 표로 적는다. 끝나면 ping 서버를 지운다.

## 문제 해결

- `npm run dev`가 `workerd.exe ENOENT`로 실패: 저장소 경로가 너무 길다. 짧은 경로로 옮긴다.
- `wrangler types`나 `wrangler deploy --dry-run`이 멈춤: `CI=true`를 붙여 실행한다.
