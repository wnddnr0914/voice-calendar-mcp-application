# 배포와 스마트폰 연결

운영은 `voice-calendar-mcp.voice-calendar-dev.workers.dev`, 평가는 `voice-calendar-mcp-eval.voice-calendar-dev.workers.dev`를 쓴다. 운영은 허용된 Google 계정의 기본 캘린더를 사용하고 평가 엔드포인트를 404로 응답한다. 평가는 아래 순서에서 별도의 테스트 캘린더를 지정한다.

## 1. Google Cloud

1. Google Calendar API를 사용 설정한다. OAuth 동의 화면의 테스트 사용자에 연결할 Google 계정을 등록한다. 앱 요청 범위는 `openid`, `email`, `https://www.googleapis.com/auth/calendar.events`이다.
2. 기존 OAuth 웹 클라이언트의 **승인된 리디렉션 URI**에 아래 주소를 필요한 환경별로 등록한다.
   - `https://voice-calendar-mcp.voice-calendar-dev.workers.dev/callback`
   - `https://voice-calendar-mcp-eval.voice-calendar-dev.workers.dev/callback`
   - 로컬 OAuth 개발용 `http://localhost:8787/callback`
3. I2와 평가용으로 비어 있는 별도 Google 캘린더를 만든다. 캘린더 설정의 **캘린더 통합**에서 ID를 확인하고 평가 OAuth 계정에 해당 캘린더 쓰기 권한을 준다. I2는 `@group.calendar.google.com`으로 끝나는 보조 캘린더 ID를 받는다.
4. 외부 앱의 게시 상태가 **테스트**이면 Calendar 권한을 받은 Google refresh token이 7일 뒤 만료된다. 시연에서 만료된 경우 커넥터에서 다시 Google 로그인한다. [Google OAuth 문서](https://developers.google.com/identity/protocols/oauth2#expiration)

## 2. Cloudflare KV

이미 만든 네임스페이스가 있으면 그 ID를 확인한다. 필요한 네임스페이스만 만든다.

```powershell
npx wrangler kv namespace create OAUTH_KV --env production
npx wrangler kv namespace create KV --env production
npx wrangler kv namespace create OAUTH_KV --env eval
npx wrangler kv namespace create KV --env eval
```

C0 담당이 `wrangler.jsonc`의 `env.production.kv_namespaces`와 `env.eval.kv_namespaces`에서 각 바인딩의 `id`를 바꾼다. 운영은 끝자리가 1·2인 자리표시자, 평가는 3·4인 자리표시자다. 최상위 개발 블록은 로컬 전용 값으로 둔다. `OAUTH_KV`는 MCP 등록·grant용이고 `KV`는 규칙·토큰·암호화한 Google 토큰·평가 상태 저장용이다. [Cloudflare KV 문서](https://developers.cloudflare.com/kv/get-started/)

```powershell
node scripts/deploy/check.mjs production --kv-only
node scripts/deploy/check.mjs eval --kv-only
```

## 3. Secret

| 이름 | 등록 환경 | 값 |
| --- | --- | --- |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | 운영, 평가 | Google OAuth 웹 클라이언트 자격 증명 |
| `COOKIE_ENCRYPTION_KEY` | 운영, 평가 | OAuth 로그인 상태 서명용 난수. `openssl rand -hex 32` |
| `TOKEN_ENC_KEY` | 운영, 평가 | Google 토큰 암호화용 난수. `openssl rand -base64 32` |
| `ALLOWED_EMAILS` | 운영, 평가 | Google 로그인 허용 이메일을 쉼표로 구분. 평가 자동 실행은 첫 계정을 사용 |
| `KAKAO_REST_API_KEY` | 운영 선택 | 장소 검색·자동차 길찾기용 카카오 REST API 키 |
| `HOLIDAY_API_KEY` | 운영 선택 | 공공데이터포털 특일 정보 API의 일반 인증키(디코딩) |
| `EVAL_SECRET` | 평가만 | 평가 상태·MCP 접근용 난수. `openssl rand -hex 32` |

환경별로 별도의 난수를 만들고 비밀 값은 개인 비밀 저장소에 둔다. 배포한 Worker의 개별 값을 등록하거나 바꾸려면 해당 환경에 `npx wrangler secret put <이름> --env production` 또는 `--env eval`을 실행하고 프롬프트에 값을 입력한다. 이 명령은 새 Worker 버전을 즉시 활성화한다. 키를 명령줄 인수로 넘기거나, 문서·채팅·로그·Git에 복사하지 않는다. 암호화 키를 바꾸면 사용자에게 Google 재연결이 필요하다. [Wrangler Secret 문서](https://developers.cloudflare.com/workers/wrangler/commands/workers/#secret)

Cloudflare가 OAuth 콜백 URL의 일회용 코드와 상태 값을 로그·트레이스에 기록하지 않도록 C0 설정에서 `observability.redact_query_string: true`를 지정한다. 도구 로그의 상태와 처리 시간은 계속 확인할 수 있다. [Cloudflare Worker 관측 설정](https://developers.cloudflare.com/api/workers/methods/create/)

## 4. 운영 배포 후 평가 배포

처음 배포할 때는 저장소 외부에 환경별 JSON secret 파일을 만들고, 위 표의 변수 이름을 키로 넣는다. 배포 시점에 `--secrets-file`로 전달하면 소스와 secret을 한 버전으로 올릴 수 있다. 이미 필수 secret이 등록된 환경은 파일 옵션을 생략하고 배포한다.

```powershell
npm run check
npm run build
npx wrangler deploy --dry-run --env production --outdir dist/production
npx wrangler deploy --dry-run --env eval --outdir dist/eval

# KV 검사와 계정 설정을 확인한 후 실제 배포한다.
npm run deploy -- --secrets-file $productionSecretFile
node scripts/deploy/check.mjs production
Invoke-RestMethod https://voice-calendar-mcp.voice-calendar-dev.workers.dev/health

npm run deploy:eval -- --secrets-file $evalSecretFile
node scripts/deploy/check.mjs eval
Invoke-RestMethod https://voice-calendar-mcp-eval.voice-calendar-dev.workers.dev/health
```

`$productionSecretFile`과 `$evalSecretFile`에는 로컬 JSON 파일의 경로를 지정한다. `/health`는 두 환경 모두 `ok: true`, `auth_mode: oauth`여야 한다. `eval_mode`는 운영 `0`, 평가 `1`이다. 운영에서 인증 없이 `/mcp`를 요청하면 401, `/__eval/state`는 404여야 한다.

기존 Worker로 돌아가야 할 경우 `npx wrangler deployments list --env production`에서 이전 버전 ID를 확인하고 `npx wrangler rollback <VERSION_ID> --env production`을 실행한다. 평가 롤백은 `--env eval`을 사용한다. 캘린더와 KV 데이터 변경은 별도로 처리한다. [Cloudflare 롤백 문서](https://developers.cloudflare.com/workers/wrangler/commands/workers/#rollback)

## 5. Claude 웹에서 연결하고 스마트폰에서 확인

1. Claude 웹에서 **Customize → Connectors → Add → Custom → Web**을 연다. 운영 주소 `https://voice-calendar-mcp.voice-calendar-dev.workers.dev/mcp`를 넣는다. 이전 UI에서는 **설정 → 커넥터 → 사용자 지정 커넥터 추가**에 있다. [Claude 커스텀 커넥터 안내](https://support.claude.com/en/articles/11175166-get-started-with-custom-connectors-using-remote-mcp)
2. OAuth가 감지되면 인증은 **Sign in now**, OAuth client는 **Register automatically**를 고른다. 서버는 동적 클라이언트 등록을 지원한다. Google 창에서 `ALLOWED_EMAILS`에 등록한 계정으로 로그인하고 캘린더 접근에 동의한다. 도구별 권한 선택이 보이면 확인 도구를 허용한다.
3. 플러그인으로 묶으려면 저장소 루트에서 `tar -a -c -f voice-calendar-plugin.zip -C plugin .`을 실행한다. Claude의 **Plugins → Add → Upload plugin**에 올린다. Skill만 설치할 경우 `tar -a -c -f voice-calendar-skill.zip -C plugin/skills voice-calendar`로 묶어 업로드한다. 음성에서 Skill이 적용되지 않으면 [개인 설정 문구](../plugin/personal-preferences.md)를 넣는다. [Claude Skill 설치 안내](https://support.claude.com/en/articles/12512180-use-skills-in-claude)
4. 같은 Claude 계정의 스마트폰 앱에서 새 대화를 열고 이 커넥터를 활성화한 다음 음성 모드를 시작한다.

## 6. 평가 계정 연결과 I2 테스트

평가 배포에서는 먼저 테스트 캘린더를 지정하고 나서 커넥터를 호출한다. 서버의 미지정 기본값은 `primary`다. 다음 PowerShell 예시는 현재 프로세스에 안전하게 주입한 `EVAL_SECRET`과 `EVAL_CALENDAR_ID`를 사용한다.

```powershell
$evalBody = @{ calendar_id = $env:EVAL_CALENDAR_ID; now = '2026-12-13T09:00:00+09:00' } | ConvertTo-Json
Invoke-RestMethod -Method Post -Uri https://voice-calendar-mcp-eval.voice-calendar-dev.workers.dev/__eval/state `
  -Headers @{ 'x-eval-secret' = $env:EVAL_SECRET } -ContentType 'application/json' -Body $evalBody
```

평가 주소 `https://voice-calendar-mcp-eval.voice-calendar-dev.workers.dev/mcp`를 별도 커넥터로 추가한다. `ALLOWED_EMAILS`의 첫 Google 계정으로 한 번 OAuth를 완료하면 Google 토큰이 평가 `KV`에 암호화되어 저장된다. 이후 평가 러너는 `Authorization: Bearer <EVAL_SECRET>`으로 연결할 수 있다. 시각을 초기화할 때도 같은 테스트 캘린더 ID를 본문에 포함하고 `now`만 `null`로 바꾼다.

I2는 Worker와 독립적으로 실행한다. `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GOOGLE_EVAL_REFRESH_TOKEN`, `EVAL_CALENDAR_ID`를 로컬 프로세스에 넣고 `npm run test:integration`을 실행한다. refresh token은 해당 웹 클라이언트의 `calendar.events` 권한으로 별도 Google 테스트 계정에서 발급한다. `KAKAO_REST_API_KEY`가 있으면 성능 시나리오가 실제 카카오 API를 쓰며, 없으면 이동 고정값을 쓴다. I2는 전후로 전용 캘린더의 `vc_eval=1` 일정을 정리하므로 온라인 평가와 동시에 실행하지 않는다. 현재는 실계정 검증과 p95 측정이 남아 있다.

별도로 refresh token을 발급할 때 [Google OAuth Playground](https://developers.google.com/oauthplayground/)에서 자체 OAuth 웹 클라이언트를 선택하고, 해당 클라이언트의 승인된 리디렉션 URI에 `https://developers.google.com/oauthplayground`를 추가한다. 테스트 계정으로 `https://www.googleapis.com/auth/calendar.events`를 승인하고 승인 코드를 토큰으로 교환한다. 발급된 refresh token은 평가용 로컬 프로세스에만 주입한다. [Google 웹 서버 OAuth 문서](https://developers.google.com/identity/protocols/oauth2/web-server)

## 7. 스마트폰 시연 및 확인 기록

1. **등록 전** 테스트 Google 계정의 기본 캘린더에 시연 일정이 없는지 확인한다.
2. 스마트폰 Claude 음성 모드에서 “내일 오후 세 시에 치과 잡아 줘”라고 말한다. 2026년 12월 13일 시연이면 12월 14일 월요일 오후 3시가 확인 문장에 나와야 한다. 승인 전에 캘린더가 그대로인지 확인한다.
3. “응”이라고 말한 뒤 새 일정이 같은 날짜와 시간에 한 건만 생겼는지 확인한다. 캘린더 기본 시간대가 다르면 한국 시각으로 환산한다.
4. “내일 치과 일정 언제야?”라고 조회한다. 이어서 “방금 등록한 거 되돌려 줘”라고 말하고 시연 일정이 사라졌는지 확인한다.

| 관문 | 상태 | 기록할 내용 |
| --- | --- | --- |
| 운영 서버의 실제 Claude OAuth | 미검증 | 날짜, 커넥터 연결 여부 |
| 스마트폰 음성 첫 등록 | 미검증 | 기기·앱 버전, 확인 문장, 승인 전후 캘린더 상태 |
| 도구 호출 기록 | 미검증 | `prepare_event`, `confirm` 결과 상태만 기록 |