# voice-calendar-mcp

Claude 앱 음성 모드로 말하면 날짜를 틀리지 않고 Google 캘린더에 일정을 등록·조회·변경·취소하는 개인용 음성 일정 비서. 원격 MCP 서버(Cloudflare Workers) 하나, Skill 하나, 평가 리포트로 이루어진다.

이 저장소는 **여러 AI 에이전트가 동시에 개발**하도록 작업 단위(WP) 40개로 나뉘어 있다. 공통 계약과 실행되는 골격(WP C0)은 이미 들어 있어서, 지금 바로 웨이브 1의 WP 25개를 동시에 시작할 수 있다.

## 빠른 시작

```bash
npm install
npm run check     # 타입 검사 + 린트 + 테스트
npm run dev       # http://localhost:8787/mcp (로컬 전용, 인증 없음)
```

`npm run dev`를 띄운 뒤 MCP Inspector(`npx @modelcontextprotocol/inspector`)로 `http://localhost:8787/mcp`에 붙으면 도구 10개가 보인다. 아직 구현 전인 도구는 `E_NOT_IMPLEMENTED`를 돌려준다.

Windows에서는 짧은 경로(예 `C:\dev\voice-calendar`)에 clone한다. 경로가 260자를 넘으면 로컬 런타임이 실행되지 않는다.

## 여러 AI로 병렬 개발하기

1. 시작할 수 있는 WP를 본다.
   ```bash
   npm run wp:ready
   ```
2. WP마다 작업 카드를 출력해 에이전트 세션 하나에 하나씩 준다.
   ```bash
   npm run wp:show -- P3
   ```
   에이전트는 [CLAUDE.md](CLAUDE.md)(공통 규칙)와 `docs/wp/<ID>.md`(명세)를 읽고 `wp/<ID>-…` 브랜치에서 작업해 PR 하나를 낸다. 같은 컴퓨터에서 여러 에이전트를 돌리면 각자 `git worktree`를 쓴다.
3. CI가 PR마다 타입 검사·린트·테스트·빌드와 **소유권 검사**(자기 WP 경로만 바꿨는지)를 돌린다.
4. 병합 담당이 PR을 병합하고 `docs/wp/wp.json`의 status를 `done`으로 바꾸면, 다음 웨이브 WP가 `wp:ready`에 나타난다.

GitHub 이슈로 관리하고 싶으면 WP마다 이슈를 만들 수 있다(기본은 미리보기, `--apply`로 생성).

```bash
GITHUB_TOKEN=<repo 권한 토큰> npm run issues:create -- <owner/repo> --apply
```

## 문서

| 문서 | 내용 |
| --- | --- |
| [docs/PRD.md](docs/PRD.md) | 범위, 아키텍처, 실행 순서, 관문, 리스크, 기획서와 달라진 점 |
| [docs/decisions.md](docs/decisions.md) | 정의되지 않았던 부분의 결정 D-01~D-45 |
| [docs/wp/README.md](docs/wp/README.md) | WP 40개 목록과 의존 그래프 |
| `docs/wp/<ID>.md` | WP별 상세 명세(목표, 소유 경로, 명세, 테스트, 완료 기준) |
| [CLAUDE.md](CLAUDE.md) | 에이전트 공통 작업 규칙 |
| [docs/setup.md](docs/setup.md) | 사람이 할 일: 계정·키 발급과 0주차 확인 |

## 구조

```
src/
  contracts/   공통 계약(타입, 포트, 스키마) — C0
  parse/       한국어 날짜 해석기 — P1~P7
  validate/    검증 실행기(C0)와 규칙 24개 — V1~V3
  recur/ speak/ slots/   반복 변환 R1, 음성 문장 S1, 빈 시간 S2
  calendar/ kr/ travel/ store/ auth/   어댑터 A1~A6
  tools/       MCP 도구 10개 — T1~T6
  index.ts mcp.ts deps.ts   진입점 — I1
test/          모듈별 테스트, test/fakes(F1), test/integration(I2)
plugin/        Skill·플러그인 — K1, I3
eval/          평가 데이터·러너·기준선 서버 — E1~E6
spike/ping/    0주차 확인용 서버 — X0
scripts/       WP 관리, 소유권 검사, 평가 CSV 검사
```
