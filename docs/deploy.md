# 배포와 스마트폰 연결

운영은 `voice-calendar-mcp.voice-calendar-dev.workers.dev`, 평가는 `voice-calendar-mcp-eval.voice-calendar-dev.workers.dev`를 쓴다. 운영은 허용된 Google 계정의 기본 캘린더를 사용하고 평가 엔드포인트를 404로 응답한다. 평가는 아래 순서에서 별도의 테스트 캘린더를 지정한다.

**운영 시연만 할 때**는 production의 KV 두 개와 필수 Secret 다섯 개, Google 웹 클라이언트의 운영 콜백만 준비한다. 아래 eval 명령과 6절은 생략한다. 평가 전용 캘린더와 EVAL_SECRET은 필요 없다. 로컬 release-workerd 검사는 두 환경의 dry-run 번들을 모두 사용하며 실제 평가 계정 없이 실행된다. workers.dev 하위 도메인이 다르면 콜백, 검사 주소와 커넥터 주소를 함께 바꾼다.

## Windows 최초 운영 배포

최초 배포는 한 사람만 실행한다. 이 스크립트는 기존 Worker를 업데이트하지 않는다. Node.js 22.12 이상과 저장소 의존성이 설치되고, 운영 KV 두 개를 만든 계정에 Wrangler가 로그인되어 있어야 한다. Google Calendar API를 켜고 OAuth 테스트 사용자에 로그인할 이메일을 등록한다. 웹 클라이언트에 `https://voice-calendar-mcp.voice-calendar-dev.workers.dev/callback`을 등록한 뒤 JSON을 다운로드한다. 다른 workers.dev 하위 도메인을 쓰는 경우 스크립트의 운영 주소와 Google 설정을 먼저 맞춘다.

저장소 루트에서 Windows PowerShell로 실행한다.

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\scripts\deploy\first-production.ps1
```

1. 창에서 Google OAuth **웹 애플리케이션** JSON을 고른다. 창을 닫으면 경로를 직접 입력할 수 있다. 경로 입력도 비워 두면 취소된다. 파일 내용은 붙여넣지 않는다.
2. 실제 Google 로그인에 사용할 이메일 한 개를 입력한다. 대상 계정의 KV 이름과 ID, Worker 존재 여부와 Secret 목록을 조회한다. 조회 실패나 기존 Worker가 확인되면 중단한다.
3. 표시된 운영 주소가 맞을 때만 대문자 `DEPLOY`를 입력한다. 다른 답은 취소다. 승인 후 계정 상태를 다시 확인하고 서로 독립적인 32바이트 키 두 개를 만든다. 이때 다른 컴퓨터에서 동시에 배포하지 않는다. 원격 조회와 배포는 별도 요청이다.
4. Windows 사용자 전용 폴더에 임시 JSON을 만들어 Wrangler에 파일 경로만 전달한다. 성공·실패 시 삭제하며 원본 OAuth 파일은 그대로 둔다. 강제 종료나 정전으로 남은 경우 해당 실행의 `%LOCALAPPDATA%\vc-first-…\secrets.json`을 직접 정리한다.
5. 필수 Secret 이름 5개, 운영 health, 무인증 MCP 401, 평가 경로 404를 확인한 뒤 성공 메시지가 나오면 5절로 이동한다. 검증 실패나 통신 중단 시 Cloudflare에서 활성 버전을 먼저 확인하고 4절의 점검과 복구 절차를 따른다. 기존 Worker에 최초 배포를 재시도하거나 암호화 키를 다시 생성하지 않는다.

가짜 입력으로 빌드만 확인하려면 같은 명령 끝에 `-DryRun`을 붙인다. 이 모드는 실제 OAuth 파일 선택과 계정 조회를 건너뛴다. 개발용 회귀 검사는 `node --test scripts/deploy/check.test.mjs scripts/deploy/first-production.test.mjs`로 실행한다.

## 시작 전 확인 (PowerShell 7)

릴리스 worktree에서 아래 명령을 실행한다. 로컬 검사에서 선택한 환경의 KV ID 두 개, 환경 간 KV 재사용 여부, 인증 모드, 로그 쿼리 보호 설정과 설치된 Wrangler의 지원 여부를 점검한다.

```powershell
node scripts/deploy/check.mjs production --offline
node scripts/deploy/check.mjs eval --offline
node --test scripts/deploy/check.test.mjs
npm run check
npm run eval:validate
npx wrangler deploy --dry-run --env production --outdir dist/production
npx wrangler deploy --dry-run --env eval --outdir dist/eval
node test/server/release-workerd.mjs
```

`--offline`은 계정 연결 없이 선택한 환경의 로컬 설정을 검사한다. 해당 환경에 자리표시자 KV ID가 남아 있으면 종료 코드 1을 반환한다. 마지막 명령은 직전에 생성한 Worker 번들을 Miniflare에서 실행한다. OAuth와 캘린더 요청은 로컬 가짜 응답으로 처리한다.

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

이 릴리스를 배포할 담당자가 `wrangler.jsonc`의 `env.production.kv_namespaces`와 `env.eval.kv_namespaces`에서 각 바인딩의 `id`를 바꾼다. 운영 ID 두 개는 설정되어 있다. 평가 ID는 끝자리가 3·4인 자리표시자다. 최상위 개발 블록은 로컬 전용 값으로 둔다. `OAUTH_KV`는 MCP 등록·grant용이고 `KV`는 규칙·토큰·암호화한 Google 토큰·평가 상태 저장용이다. [Cloudflare KV 문서](https://developers.cloudflare.com/kv/get-started/)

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

릴리스는 Cloudflare의 `observability.redact_query_string: true`를 두 환경에 상속한다. 이 설정은 OAuth 콜백 URL의 쿼리 값이 로그·트레이스에 남는 것을 막는다. 앱 도구 로그에는 도구 이름, 상태, 이슈·오류 코드, 처리 시간만 남긴다. [Cloudflare Worker 관측 설정](https://developers.cloudflare.com/api/workers/methods/create/)

### 기존 운영 Worker의 공휴일 조회 활성화

[한국천문연구원 특일 정보](https://www.data.go.kr/data/15012690/openapi.do)의 공식 서비스 주소는 HTTPS이며 제공 형식은 XML로 표기된다. 이 구현은 공휴일 조회에 `_type=json`을 요청한다. XML이나 오류 응답은 공휴일 0건으로 처리하지 않는다. 키를 등록하기 전에 실제 JSON 호환성을 확인한다.

저장소 루트에서 Windows PowerShell과 Node.js 22.12 이상을 사용한다. 첫 명령은 모의 입력으로만 동작한다. 두 번째 명령은 실행자가 일반 인증키(Decoding)를 숨김 입력하면 2026년 12월 한 달만 HTTPS로 한 번 조회한다.

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\scripts\deploy\check-holiday.ps1
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\scripts\deploy\check-holiday.ps1 -Live
```

키를 명령줄에 쓰지 않는다. 키는 자식 프로세스의 표준 입력으로 전달하고 URL과 응답 원문은 출력하지 않는다. 이 검사는 로컬에서 실제 공휴일 모듈을 사용하며 Cloudflare KV와 Google Calendar에 접근하지 않는다. 12월 25일을 실제 공휴일로 확인해야 성공한다. XML 오류나 키 승인 지연 등으로 실패하면 배포를 보류한다.

운영 반영은 별도 승인 후에만 진행한다. 현재 활성 버전과 이전 정상 버전 ID를 기록하고, 운영 기준과 비교하여 공휴일 변경만 있는지 확인한다. **기존 HTTP 버전에 키를 먼저 등록하지 않는다.** 기존 운영 Secret을 유지한 채 HTTPS 수정본을 먼저 배포하고 4절의 운영 검사를 통과한 뒤, 운영 Worker의 Secret에 `HOLIDAY_API_KEY` 하나만 추가한다. 최초 배포 스크립트는 사용하지 않는다. Secret 변경도 새 배포이므로 이전 HTTP 버전이 트래픽을 받지 않는지 확인한다.

반영 후 공휴일과 평일을 각각 등록 준비까지만 진행하고 승인하지 않는다. 공휴일 이름과 실패 경고를 구분해 확인한다. 장애가 발생하면 키 등록 직전의 HTTPS 버전으로 복구하고 설정을 확인한다. 30일 월별 캐시와 API 장애 시 기존 캐시 우선 정책은 유지된다. 해당 월 캐시가 없고 API가 실패하면 기존 실패 안내가 나와야 한다.

## 4. 운영 배포 후 평가 배포

위 최초 운영 배포 도구를 쓰지 않고 수동으로 처음 배포할 때는 저장소 외부에 환경별 JSON secret 파일을 만들고, 위 표의 변수 이름을 키로 넣는다. 배포 시점에 `--secrets-file`로 전달하면 소스와 secret을 한 버전으로 올릴 수 있다. 이미 필수 secret이 등록된 환경은 파일 옵션을 생략하고 배포한다.

```powershell
# KV와 로컬 보안 설정이 확인된 뒤 실제 배포한다.
node scripts/deploy/check.mjs production --offline
if ($LASTEXITCODE -ne 0) { throw '로컬 배포 점검에서 차단 항목을 발견했습니다.' }
npm.cmd run deploy -- --secrets-file $productionSecretFile
if ($LASTEXITCODE -ne 0) { throw '운영 배포 실패' }
node scripts/deploy/check.mjs production
if ($LASTEXITCODE -ne 0) { throw '운영 설정 검사 실패' }
$base = 'https://voice-calendar-mcp.voice-calendar-dev.workers.dev'
$health = Invoke-RestMethod "$base/health"
if ($health.ok -ne $true -or $health.auth_mode -ne 'oauth' -or $health.eval_mode -ne '0') { throw '운영 모드 오류' }
if ((Invoke-WebRequest "$base/mcp" -SkipHttpErrorCheck).StatusCode -ne 401) { throw '인증 차단 오류' }
if ((Invoke-WebRequest "$base/__eval/state" -Method Post -Body '{}' -ContentType 'application/json' -SkipHttpErrorCheck).StatusCode -ne 404) { throw '평가 경로 노출' }

# 운영 시연은 여기서 5절로 이동한다. 아래는 별도 평가 배포용이다.

node scripts/deploy/check.mjs eval --offline
if ($LASTEXITCODE -ne 0) { throw '평가 환경 배포 점검에서 차단 항목을 발견했습니다.' }
npm run deploy:eval -- --secrets-file $evalSecretFile
node scripts/deploy/check.mjs eval
Invoke-RestMethod https://voice-calendar-mcp-eval.voice-calendar-dev.workers.dev/health
```

`$productionSecretFile`과 `$evalSecretFile`에는 로컬 JSON 파일의 경로를 지정한다. `/health`는 두 환경 모두 `ok: true`, `auth_mode: oauth`여야 한다. `eval_mode`는 운영 `0`, 평가 `1`이다. 운영에서 인증 없이 `/mcp`를 요청하면 401, `/__eval/state`는 404여야 한다.

배포나 검증이 실패하면 먼저 `/health`와 인증 없는 `/mcp`, `/__eval/state` 응답을 확인한다. 이전 정상 Worker가 있으면 `npx wrangler deployments list --env production`에서 정상 버전 ID를 골라 `npx wrangler rollback $previousVersionId --env production`을 실행한다. 평가 환경에서는 전용 캘린더 보호가 적용된 버전으로만 되돌린다. 랭글러 롤백은 코드 버전을 바꾸므로 캘린더와 KV 상태는 별도로 확인한다. [Cloudflare 롤백 문서](https://developers.cloudflare.com/workers/wrangler/commands/workers/#rollback)

## 5. Claude 웹에서 연결하고 스마트폰에서 확인

1. Claude 웹에서 **Customize → Connectors → Add → Custom → Web**을 연다. 운영 주소 `https://voice-calendar-mcp.voice-calendar-dev.workers.dev/mcp`를 넣는다. 이전 UI에서는 **설정 → 커넥터 → 사용자 지정 커넥터 추가**에 있다. [Claude 커스텀 커넥터 안내](https://support.claude.com/en/articles/11175166-get-started-with-custom-connectors-using-remote-mcp)
2. OAuth가 감지되면 인증은 **Sign in now**, OAuth client는 **Register automatically**를 고른다. 서버는 동적 클라이언트 등록을 지원한다. Google 창에서 `ALLOWED_EMAILS`에 등록한 계정으로 로그인하고 캘린더 접근에 동의한다. 도구별 권한 선택이 보이면 확인 도구를 허용한다.
3. 플러그인으로 묶으려면 저장소 루트에서 `tar -a -c -f voice-calendar-plugin.zip -C plugin .`을 실행한다. Claude의 **Plugins → Add → Upload plugin**에 올린다. Skill만 설치할 경우 `tar -a -c -f voice-calendar-skill.zip -C plugin/skills voice-calendar`로 묶어 업로드한다. 음성에서 Skill이 적용되지 않으면 [개인 설정 문구](../plugin/personal-preferences.md)를 넣는다. [Claude Skill 설치 안내](https://support.claude.com/en/articles/12512180-use-skills-in-claude)
4. 같은 Claude 계정의 스마트폰 앱에서 새 대화를 열고 이 커넥터를 활성화한 다음 음성 모드를 시작한다.

### 로그인 후 일정 조회가 실패할 때

Google의 연결 앱 목록만으로 권한을 판정할 수 없다. 로그인과 캘린더 동의는 별개다. Claude에서 이 커넥터를 다시 연결할 때 허용 계정을 선택하고 Google 동의 화면에서 캘린더 일정 조회와 수정을 허용한다. 등록 전에 이 커넥터의 `list_events`로 내일 일정을 조회한다. 빈 목록도 정상 응답이다. 읽기 성공만으로 쓰기 권한까지 확인되지는 않는다.

- 콜백에서 일정 권한을 확인할 수 없다고 나오면 Google 토큰 응답의 승인 범위가 없거나 부족하다. 기존 저장값은 유지되고 새 연결은 완료되지 않는다. 허용 계정 오류는 이메일 검증과 ALLOWED_EMAILS를 확인한다.
- `E_AUTH`는 저장된 인증 정보 누락, 갱신 실패 또는 Google 401 등에서 발생한다. 커넥터를 다시 연결한다.
- `E_CALENDAR`에 `data.reason`이 있으면 `calendar_scope`는 일정 권한을 확인하고 재연결, `api_disabled`는 같은 OAuth 프로젝트의 Google Calendar API 활성화 확인, `quota`는 한도 확인 후 대기한다.
- 분류되지 않은 오류는 권한 부족으로 단정하지 않는다. 특정 일정에서만 실패하면 캘린더 공유 권한과 주최자를 확인한다. 승인 후 오류는 중복 생성을 피하도록 다시 등록하기 전에 조회한다.

진단에는 도구명, 오류 코드와 위 분류만 사용한다. 콜백 URL 전체, Google 응답 원문, 토큰과 일정 내용은 공유하지 않는다. [Google 세분화된 권한 안내](https://developers.google.com/identity/protocols/oauth2/resources/granular-permissions) · [Calendar API 오류 안내](https://developers.google.com/workspace/calendar/api/guides/errors)

## 6. 평가 계정 연결과 I2 테스트

평가 배포에서는 먼저 전용 보조 캘린더를 지정하고 커넥터를 호출한다. `calendar_id`는 `@group.calendar.google.com`으로 끝나야 한다. 값이 없으면 캘린더 요청은 `E_CALENDAR`로 차단되고, `primary`나 개인 계정 이메일을 평가 상태에 보내면 400을 반환한다. 평가 상태의 캘린더를 바꾸면 기존 캘린더에서 받은 토큰과 되돌리기 이력은 새 캘린더에 적용되지 않는다. 다음 PowerShell 예시는 현재 프로세스에 주입한 `EVAL_SECRET`과 `EVAL_CALENDAR_ID`를 사용한다.

```powershell
$evalBody = @{ calendar_id = $env:EVAL_CALENDAR_ID; now = '2026-12-13T09:00:00+09:00' } | ConvertTo-Json
Invoke-RestMethod -Method Post -Uri https://voice-calendar-mcp-eval.voice-calendar-dev.workers.dev/__eval/state `
  -Headers @{ 'x-eval-secret' = $env:EVAL_SECRET } -ContentType 'application/json' -Body $evalBody
```

평가 주소 `https://voice-calendar-mcp-eval.voice-calendar-dev.workers.dev/mcp`를 별도 커넥터로 추가한다. `ALLOWED_EMAILS`의 첫 Google 계정으로 한 번 OAuth를 완료하면 Google 토큰이 평가 `KV`에 암호화되어 저장된다. 이후 평가 러너는 `Authorization: Bearer <EVAL_SECRET>`으로 연결할 수 있다. 시각을 초기화할 때도 같은 테스트 캘린더 ID를 본문에 포함하고 `now`만 `null`로 바꾼다. 상태 본문은 전체를 교체하므로 ID를 생략한 갱신은 캘린더 연결을 해제한다.

I2는 Worker와 독립적으로 실행한다. `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GOOGLE_EVAL_REFRESH_TOKEN`, `EVAL_CALENDAR_ID`를 로컬 프로세스에 넣고 `npm run test:integration`을 실행한다. refresh token은 해당 웹 클라이언트의 `calendar.events` 권한으로 별도 Google 테스트 계정에서 발급한다. `KAKAO_REST_API_KEY`가 있으면 성능 시나리오가 실제 카카오 API를 쓰며, 없으면 이동 고정값을 쓴다. I2는 전후로 전용 캘린더의 `vc_eval=1` 일정을 정리하므로 온라인 평가와 동시에 실행하지 않는다. 현재는 실계정 검증과 p95 측정이 남아 있다.

별도로 refresh token을 발급할 때 [Google OAuth Playground](https://developers.google.com/oauthplayground/)에서 자체 OAuth 웹 클라이언트를 선택하고, 해당 클라이언트의 승인된 리디렉션 URI에 `https://developers.google.com/oauthplayground`를 추가한다. 테스트 계정으로 `https://www.googleapis.com/auth/calendar.events`를 승인하고 승인 코드를 토큰으로 교환한다. 발급된 refresh token은 평가용 로컬 프로세스에만 주입한다. [Google 웹 서버 OAuth 문서](https://developers.google.com/identity/protocols/oauth2/web-server)

## 7. 스마트폰 음성 시연 3분

시작 전에 웹 OAuth를 완료하고 스마트폰 Claude 앱에서 운영 커넥터를 켠다. 별도 테스트 Google 계정의 기본 캘린더에서 시연 전 상태를 확인한다.

| 시간 | 발화와 확인 |
| --- | --- |
| 0:00–0:50 | “내일 오후 세 시에 치과 예약 잡아 줘.” 12월 13일 시연이면 Claude가 **12월 14일 월요일 오후 3시**로 읽어야 한다. 승인하기 전에 캘린더에 새 일정이 없는지 확인한다. |
| 0:50–1:40 | “응.” 등록 완료 뒤 같은 제목·시각의 일정이 **한 건**인지 확인한다. “내일 치과 일정 언제야?”라고 말해 조회한다. |
| 1:40–2:35 | “내일 치과 예약을 오후 네 시로 옮겨 줘.” 변경 시간을 읽어 주면 “응”이라고 답하고 캘린더의 시간을 확인한다. |
| 2:35–3:00 | “방금 변경 되돌려 줘.” 오후 3시로 돌아왔는지 확인한다. |

시각 선택을 시험하려면 “내일 세 시 아니면 네 시에 회의 잡아 줘”라고 말한다. 날짜는 한 번, 오후 3시와 4시는 각각 한 번 읽어야 한다. “내일 오후 네 시로 할게”처럼 날짜를 포함해 답한다. 서버는 독립 호출 사이에 선택 질문을 저장하지 않는다. 확인 문장의 날짜와 시각이 다르면 승인하지 않는다.

승인한 뒤 오류가 나면 다시 등록하기 전에 캘린더를 한 번 조회한다. Calendar가 생성 뒤 오류를 보내는 경우 이 릴리스는 같은 POST를 자동 재전송하지 않는다. 같은 승인 토큰은 세션을 바꿔도 한 번만 처리된다. 두 번의 별도 승인에는 각각 쓰기가 실행될 수 있다.

## 8. 검증 기록

| 수준 | 결과 |
| --- | --- |
| D-44 해석기 단독 | 원본 240행 재측정, 공식 채점 196/208 (94.2%). |
| 서비스 수준 | `npm test -- test/server/eval-service.test.ts`로 시드 역산 7건, 수정 3건, 이동 2건을 고정 입력으로 검증한다. |
| Workerd 및 MCP 전송 | `node test/server/release-workerd.mjs`로 OAuth·도구 10개·승인·격리·E3 번들 검사를 재현한다. |
| 실계정 Calendar 및 p95 | 인증과 실제 테스트 캘린더가 있어야 실행할 수 있다. |
| 운영 Claude OAuth 및 스마트폰 음성 | 배포 후 계정과 기기에서 확인한다. 앱 버전, 확인 문장, 승인 전후 상태와 도구 결과 상태만 기록한다. |

서비스 수준 테스트는 모델이 역산·수정 인수를 전달하는 지점부터 검증한다. 이동 2건은 원래 시각의 경고, 날짜를 생략한 단독 답변의 차단, 날짜와 새 시각을 다시 말했을 때의 검증 및 승인을 검사한다. 원래 맥락을 기억해 날짜를 다시 확인하는 대화와 스마트폰 음성 인식은 실제 Claude 검증에서 확인한다.
