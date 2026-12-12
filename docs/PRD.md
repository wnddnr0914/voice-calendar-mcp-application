# 음성 일정 비서 PRD: 병렬 작업 분해

「음성 일정 비서 기획서」를 작업 단위(WP) 40개로 나눴다. 이 중 38개는 AI가, 2개는 사람이 맡는다. 공통 계약(C0)은 이 저장소의 첫 커밋으로 이미 끝났으므로, 지금 바로 웨이브 1의 25개 WP를 서로 다른 AI 에이전트가 동시에 시작할 수 있다.

- 정의되지 않았던 부분은 [결정 사항](decisions.md)(D-01~D-45)에서 하나로 정했다.
- WP별 상세 명세는 [docs/wp/](wp/README.md)에 있다. 에이전트는 자기 WP 명세, [CLAUDE.md](../CLAUDE.md), 결정 사항만 읽으면 작업할 수 있다.
- 계약의 원본은 문서가 아니라 코드다: [`src/contracts/`](../src/contracts).

## 개요

| 항목 | 내용 |
| --- | --- |
| 제품 | Claude 앱 음성 모드로 말하면 Google 캘린더에 일정을 등록·조회·변경·취소하고 되돌리는 개인용 비서 |
| 결과물 | 원격 MCP 서버 `voice-calendar`(Cloudflare Workers), Skill `voice-calendar`, 평가 리포트 |
| 핵심 원칙 | 검증은 서버 코드가 한다. `prepare_*`가 검증하고 확인 토큰을 발급하며, 캘린더에는 `confirm`과 `undo_last`만 쓴다 |
| 기술 스택 | Cloudflare Workers + Agents SDK `McpAgent`, TypeScript, zod, date-fns + @date-fns/tz, rrule, korean-lunar-calendar, vitest |

성공 지표(기획서와 같음, 판정 방법은 D-44)

| 지표 | 목표 |
| --- | --- |
| 잘못된 기록률 | 2% 이하 |
| 해석기 단독 정확도(240문장) | 95% 이상 |
| 한 번에 확인 완료율 | 80% 이상 |
| 과잉 확인률 | 10% 이하 |
| `prepare_*` p95 처리 시간 | 1.5초 이하 |
| 되돌리기 성공률 | 100% |

## 범위

| 구분 | 내용 |
| --- | --- |
| 포함 | MCP 도구 10개: get_context, update_rules, list_events, find_free_time, convert_lunar, prepare_event, prepare_update, prepare_delete, confirm, undo_last |
| 포함 | 검증 규칙 24개(기획서 23개 + TARGET_NOT_FOUND), 한국어 날짜 해석기, 반복·역산·음력·공휴일·이동 시간 |
| 포함 | Google OAuth(허용 이메일만), Skill과 플러그인, 평가 세트 240개와 조건 A·B·C 비교 리포트 |
| 제외(v2) | 초대·메일 발송, 다른 캘린더, 여러 사용자, 커넥터 디렉터리 등록, elicitation 확인 UI, Claude Code용 Hook |
| 사람만 가능 | 키·계정 발급, 0주차 음성 확인, 커넥터 연결, 실제 음성 30개 확인 |

0주차 확인에서 음성 모드가 커스텀 도구를 부르지 못하면 텍스트 채팅 중심으로 바꾼다. 이때도 WP 구성은 그대로 둔다.

## 아키텍처와 모듈 경계

모듈은 서로를 직접 부르지 않고 `src/contracts/`의 타입과 포트에만 의존한다. 도구 층만 도메인과 어댑터를 함께 import한다. 이 경계는 ESLint가 강제한다.

```mermaid
flowchart TB
  APP["Claude 앱 음성 모드 · Skill voice-calendar (K1)"]
  ENTRY["src/index.ts OAuth 제공자 (A6) · src/mcp.ts 도구 등록 (I1)"]
  TOOLS["src/tools/ 도구 핸들러 T1~T6 — 도메인과 어댑터를 잇는 유일한 층"]
  subgraph DOMAIN["도메인 · 순수 함수, I/O 없음"]
    PARSE["parse/ P1~P7 한국어 날짜 해석기"]
    VALIDATE["validate/ V1~V3 검증 규칙 24개"]
    RECUR["recur/ R1 · slots/ S2"]
    SPEAK["speak/ S1 음성 확인 문장"]
  end
  subgraph ADAPTERS["어댑터 · 외부 I/O, 판단 없음"]
    CAL["calendar/ A1 Google Calendar API"]
    KR["kr/ A2·A3 특일 API, 음력"]
    TRAVEL["travel/ A4 카카오 로컬·길찾기"]
    STORE["store/ A5 Workers KV"]
  end
  CONTRACTS["src/contracts/ (C0) 타입과 포트"]
  APP --> ENTRY --> TOOLS
  TOOLS --> DOMAIN
  TOOLS --> ADAPTERS
  DOMAIN -.-> CONTRACTS
  ADAPTERS -.-> CONTRACTS
```

| 층 | 폴더 | 규칙 |
| --- | --- | --- |
| 도메인 | `parse`, `validate`, `recur`, `speak`, `slots` | 순수 함수. 네트워크·KV·현재 시각에 직접 접근하지 않고, 다른 도메인·어댑터·도구를 import하지 않는다 |
| 어댑터 | `calendar`, `kr`, `travel`, `store`, `auth` | 외부 I/O만 한다. 실패는 값으로 돌려주고, 도메인·도구를 import하지 않는다 |
| 도구 | `tools` | 도메인과 어댑터를 함께 쓰는 유일한 층. 입력 스키마는 계약에 고정되어 있다 |
| 진입점 | `index.ts`, `mcp.ts`, `deps.ts` | 조립만 한다 |

## 공통 계약

| 파일 | 내용 |
| --- | --- |
| [`types.ts`](../src/contracts/types.ts) | 시간 표기, 규칙(`Rules`, `DEFAULT_RULES`), 반복, 역산, 음력, 일정, 공휴일, 이동 결과 |
| [`parse.ts`](../src/contracts/parse.ts) | 정규화 결과, 추출기 조각(`Part`), 해석 후보(`Candidate`) |
| [`validate.ts`](../src/contracts/validate.ts) | 이슈 코드 24개와 등급·담당, `ValidationContext`, `Rule` |
| [`ports.ts`](../src/contracts/ports.ts) | `CalendarPort`, `HolidayPort`, `LunarPort`, `TravelPort`, `TokenStore`, `HistoryStore`, `RulesStore`, `KvStore`, `Clock` |
| [`domain.ts`](../src/contracts/domain.ts) | `RecurApi`, `Speak`, `FreeSlots` |
| [`tools.ts`](../src/contracts/tools.ts) | 도구 이름, `ToolResult`, `Deps`, `ToolDef`, 오류 코드 |
| [`schemas.ts`](../src/contracts/schemas.ts) | 도구 입력 10개와 규칙의 zod 스키마 |
| [`errors.ts`](../src/contracts/errors.ts) | `NotImplementedError`, `ToolFailure` |

모든 모듈에는 계약을 만족하는 스텁이 이미 있어서, 아무 WP도 끝나지 않은 지금도 `npm run check`, `npm run build`, `npm run dev`가 동작한다. 스텁 도구는 `E_NOT_IMPLEMENTED`를 돌려준다.

## 작업 단위와 실행 순서

목록과 의존 그래프는 [docs/wp/README.md](wp/README.md)에 있다.

| 웨이브 | WP | 시작 조건 |
| --- | --- | --- |
| 0 기반 | C0(완료), X0, H0(사람) | 없음 |
| 1 독립 모듈 | P1~P6, R1, S1, S2, V1~V3, A1~A6, F1, K1, E1~E5 (25개) | C0 병합(완료) |
| 2 조립 | P7, T1~T6 | 각 WP의 선행이 병합되는 대로 |
| 3 통합 | I1, I2, I3 | T1~T6, A6, K1, H0 |
| 4 평가 | E6, H1(사람) | I2, I3, E1~E5 |

'음성 첫 등록' 관문은 I3에서 열린다. I1은 T1~T6·A6·K1을 기다리고, 그중 T4의 선행이 가장 많다(T3, V1~V3, A5, S1, S2, R1, F1). 에이전트가 25개보다 적으면 웨이브 1에서는 A1, A2, A4, A5, A6, R1, S1, S2, V1~V3, F1을 먼저 맡기고, 해석기(P1~P6)와 평가 데이터(E1~E5)를 그다음에 맡긴다. 해석기가 없어도 첫 등록은 된다(해석 실패 시 모델 값을 쓰고 확인 문장에 날짜와 요일을 넣음, D-03).

## 작업 방식

[CLAUDE.md](../CLAUDE.md)에 있다. 요약하면: 한 에이전트는 한 WP만, 소유 경로만 수정, 계약은 고치지 않고 변경 요청, 브랜치 `wp/<ID>-<이름>`, PR 하나, CI가 소유권까지 검사한다.

## 통합과 검증

| 관문 | 시점 | 통과 조건 | 실패하면 |
| --- | --- | --- | --- |
| 음성 호출 확인 | 웨이브 0 (H0) | X0의 ping이 음성 모드에서 호출됨 | 텍스트 채팅 중심으로 범위 조정. WP는 그대로 |
| 해석 정확도 | 웨이브 2 (P7) | 240문장 중 95% 이상 | 실패 행을 담당 추출기(P1~P6)에 다시 배정 |
| 음성 첫 등록 | 웨이브 3 (I3) | 음성으로 말하고 '응' 한 일정이 캘린더에 기록됨 | I2 로그로 원인 WP를 찾아 수정 |
| 평가 리포트 | 웨이브 4 (E6) | 잘못된 기록률 2% 이하 등 성공 지표 | 규칙별 발생 수로 보강할 WP를 골라 재배정 |

- F1의 포트 계약 테스트를 가짜와 진짜 구현이 모두 통과해야 한다(진짜 캘린더는 I2). 가짜로 만든 도구가 실제로도 동작한다는 근거다.
- 새 실패 사례는 `eval/utterances/`의 해당 CSV에 한 줄씩 추가한다. P7의 표 기반 테스트가 같은 파일을 읽는다.

## 리스크와 미결 사항

병렬 작업에서 생기는 위험은 계약 변경과 통합 지연이다. 제품 리스크(Skill 로딩, OAuth 테스트 상태 7일 만료, 카카오 정책 등)는 기획서의 리스크 표를 따른다.

| 리스크 | 대응 |
| --- | --- |
| 계약이 늦게 바뀌어 여러 WP를 다시 작업 | C0 담당 한 명이 계약을 관리하고, 변경은 하루 한 번 묶어 반영 |
| 가짜와 실제 어댑터의 동작 차이 | 포트 계약 테스트를 A1~A5에 강제, I2에서 실제 캘린더 확인 |
| 추출기끼리 같은 표현을 다르게 처리 | P7이 조합 우선순위를 정하고(겹치면 긴 쪽), 충돌 표현은 CSV에 행으로 추가 |
| 평가 데이터와 해석기가 같은 실수를 공유 | E1~E3은 P1~P6과 다른 에이전트(가능하면 다른 모델)가 맡고, 무작위 10행을 사람이나 다른 에이전트가 재계산 |
| 비밀 값 유출 | H0만 값을 다루고 에이전트에게는 secret 이름만. `ALLOWED_EMAILS`도 secret으로 둠 |
| 평가 비용 | E5는 실행 전 예상 비용을 출력하고 `--yes` 없이는 실행하지 않음 |

미결 사항

- [ ] 음성 모드에서 커스텀 커넥터 도구가 호출되는가 (H0)
- [ ] 음성 모드에서 Skill이 불러와지는가. 안 되면 K1의 개인 설정 문구를 쓴다 (H0)
- [ ] 도구 허락이 매번 나오는가, readOnlyHint가 허락 흐름에 영향을 주는가 (H0)
- [ ] 카카오 대중교통 경로 API의 정확한 엔드포인트 (A4가 확인)
- [ ] 2027년 설·추석 연휴와 대체공휴일 날짜 (E3가 공식 자료로 확인, H0가 API로 재확인)
- [ ] 동시에 돌릴 에이전트 수와 병합 담당(사람 또는 통합 전용 에이전트)

## 기획서와 달라진 점

| 항목 | 기획서 | 이 PRD | 근거 |
| --- | --- | --- | --- |
| 해석 후보가 여럿일 때 | 모델 값이 후보 중 하나면 통과 | 날짜가 다른 후보가 2개 이상이면 묻는다 | 기획서 평가 세트 r001이 '묻는 것이 정답' (D-03) |
| 수정·삭제 대상 없음 | 정의 없음 | `TARGET_NOT_FOUND` 차단 추가(규칙 24개) | D-13 |
| 음력 반복 등록 | convert_lunar 후 prepare_event 10번, confirm 10번 | `prepare_event`의 `lunar` 하나로 10건, 토큰 1개 | 음성으로 10번 확인은 비현실적 (D-34) |
| 반복 범위 처리 위치 | 정의 없음 | T6가 R1로 처리, 캘린더 어댑터는 일정 하나 단위 | 어댑터가 판단하지 않게 (D-14) |
| `ALLOWED_EMAILS` | 환경 변수 | secret | 이메일을 저장소에 커밋하지 않기 위해 |
| 일정 변경 입력 | changes | `shift_min` 추가('한 시간 뒤로') | 모델이 시각을 직접 계산하지 않게 |
