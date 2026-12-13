# Voice Calendar MCP

**스마트폰 Claude 앱에 말로 일정을 부탁하면, 날짜를 틀리지 않고 Google 캘린더에 등록·조회·변경·삭제하고 되돌리는 음성 일정 비서.**

이 프로젝트는 세 가지로 이루어진다.

- 원격 MCP 서버: Cloudflare Workers에서 동작하는 `voice-calendar`. 날짜 해석, 검증, 실제 쓰기를 맡는다.
- Skill: `plugin/skills/voice-calendar`. Claude가 도구를 어떤 순서로 쓰고, 사용자의 대답을 어떻게 판정할지 정한다.
- 평가 세트: 한국어 날짜 문장 240개.

| 항목 | 내용 |
| --- | --- |
| 운영 주소 | `https://voice-calendar-mcp.voice-calendar-dev.workers.dev/mcp` (Google 로그인, 허용한 계정만 사용) |
| 사용 환경 | Claude 앱 음성 모드(스마트폰), claude.ai 웹, Claude Code |
| MCP 도구 | 10개 (조회 5, 확인 준비 3, 쓰기 2) |
| 검증 규칙 | 24개 (차단 10, 경고 13, 정보 1) |
| 자동 테스트 | Vitest 43개 파일, 1,597개 통과 (실패·건너뜀 0) |
| 실기기 검증 | 스마트폰 음성으로 조회·등록·변경·삭제·되돌리기·재질문·충돌 경고 확인 ([검증된 시나리오](#7-검증된-시나리오)) |

---

## 목차

1. [기획 의도](#1-기획-의도)
2. [풀려는 문제](#2-풀려는-문제)
3. [사용법](#3-사용법)
4. [작동 방식](#4-작동-방식)
5. [아키텍처](#5-아키텍처)
6. [MCP · Skill · Hook의 상호작용](#6-mcp--skill--hook의-상호작용)
7. [검증된 시나리오](#7-검증된-시나리오)
8. [개발과 배포](#8-개발과-배포)
9. [보안과 개인정보](#9-보안과-개인정보)
10. [문서와 저장소 구조](#10-문서와-저장소-구조)

---

## 1. 기획 의도

일정은 대개 손이 바쁠 때 떠오른다. 운전하다가, 걷다가, 통화를 끝내자마자 "다음 주 화요일 세 시에 치과"를 바로 남기고 싶다. 음성 비서는 이런 순간을 위한 도구다. 그런데 기존 음성 비서로 일정을 넣으면 **말한 것과 다른 날짜로 조용히 등록되는 일**이 생긴다. 사용자는 나중에 캘린더를 열어 보고서야 알게 된다.

이 프로젝트는 두 가지를 함께 이루려고 한다.

1. **손을 쓰지 않고, 화면을 보지 않고** 말만으로 일정을 관리한다.
2. **틀린 일정이 캘린더에 들어가지 않게** 한다. 애매하면 묻고, 쓰기 전에는 반드시 확인을 받고, 잘못 썼으면 바로 되돌린다.

대형 언어 모델(Claude)은 대화를 잘 이해하지만 날짜 계산에서는 실수할 수 있다. 그래서 **말을 알아듣고 대화하는 일은 Claude에게, 날짜를 계산하고 검증하고 캘린더에 쓰는 일은 서버 코드에게** 나눠 맡겼다. 모델이 무엇을 말하든 서버가 검증하지 않은 일정은 캘린더에 들어가지 않는다.

## 2. 풀려는 문제

### 대상

- 이동 중이거나 손이 바빠서 화면을 보며 입력하기 어려운 순간에 일정을 남기려는 개인 사용자
- 한국어로 "모레", "다음 주 화요일", "세 시 십 분 전", "음력 3월 15일"처럼 자연스럽게 말하는 사용자
- Google 캘린더를 기본 일정 도구로 쓰는 사용자

### 문제

| 상황 | 기존 음성 입력에서 생기는 일 |
| --- | --- |
| "다음 주 화요일"을 오늘이 화요일일 때 말함 | 이번 주인지 다음 주인지 확인 없이 하나로 정해 버린다 |
| "세 시"라고만 말함 | 오전 3시로 등록되거나, 오후로 바뀐 사실을 사용자가 모른다 |
| "12월 30일 월요일" (실제로는 수요일) | 날짜와 요일 중 하나를 말없이 버린다 |
| 이미 지난 시각, 겹치는 일정, 공휴일 | 경고 없이 그대로 등록된다 |
| 음성 인식이 "세 시"를 "네 시"로 잘못 들음 | 확인 단계가 없어 틀린 일정이 바로 기록된다 |
| 잘못 등록함 | 화면을 열어 직접 찾아 지워야 한다 |

### 원인

1. **모델이 날짜를 직접 계산한다.** 상대 날짜(모레, 다음 주), 요일, 오전·오후를 언어 모델이 추론하면 가끔 틀린다. 틀려도 자신 있게 말한다.
2. **검증과 쓰기가 한 번에 일어난다.** "말하면 곧바로 등록"하는 구조라서 잘못 들은 내용도 그대로 기록된다.
3. **애매함을 묻지 않고 하나로 정한다.** 후보가 여럿인데도 그럴듯한 하나를 골라 진행한다.
4. **음성은 화면이 없다.** 사용자가 등록 결과를 눈으로 확인하지 않으니 실수가 늦게 발견된다.

### 해결책

| 원인 | 해결 | 구현 위치 |
| --- | --- | --- |
| 모델의 날짜 계산 | Claude는 사용자가 한 말의 **원문**(`utterance`)과 자기 해석(`start`)을 함께 넘긴다. 서버의 한국어 날짜 해석기가 원문을 다시 해석해 비교하고, 다르면 쓰지 않고 묻는다 (`PARSER_DISAGREE`) | `src/parse/`, `src/validate/` |
| 검증과 쓰기가 한 번에 | **두 단계 확인**. `prepare_*`는 검증만 하고 5분짜리 1회용 확인 토큰을 준다. 캘린더에는 그 토큰을 받은 `confirm`만 쓴다 | `src/tools/`, `src/store/`, `src/mcp.ts` |
| 애매함 | 차단 규칙 10개. 오전·오후, 날짜 후보, 요일 불일치, 지난 시각, 대상 일정이 여럿일 때 등을 만나면 토큰 없이 질문을 돌려준다 | `src/validate/rules/` |
| 화면 없음 | 서버가 귀로 듣기 좋은 확인 문장(`speak`)을 만든다. "12월 15일 화요일 오후 3시부터 한 시간, 치과 예약. 등록할까요?"처럼 날짜, 요일, 오전·오후, 경고를 모두 담는다 | `src/speak/` |
| 실수 복구 | `undo_last`가 가장 최근 등록·변경·삭제·규칙 변경을 확인 없이 되돌린다 | `src/tools/undo_last.ts` |
| 한국 생활 맥락 | 공휴일(한국천문연구원 특일 API), 음력 기념일, 근무 시간·회의 간격 규칙, 이동 시간(카카오) 경고 | `src/kr/`, `src/travel/` |

## 3. 사용법

### 3.1 스마트폰 음성 모드에서 쓰기

1. **커넥터를 추가한다(웹에서 한 번).** claude.ai → Customize → Connectors → Add custom connector에 아래 주소를 넣고, 허용된 Google 계정으로 로그인한다. 웹에서 추가한 커넥터는 같은 계정의 스마트폰 앱에서도 쓸 수 있다.
   ```
   https://voice-calendar-mcp.voice-calendar-dev.workers.dev/mcp
   ```
2. **Skill을 올린다.** 저장소 루트에서 ZIP을 만들어 Claude 설정의 Skill 업로드에 올린다. 업로드하려면 설정의 "코드 실행 및 파일 생성"이 켜져 있어야 한다.
   ```powershell
   tar -a -c -f voice-calendar-skill.zip -C plugin/skills voice-calendar
   ```
   음성 모드에서 Skill이 불러와지지 않으면 [`plugin/personal-preferences.md`](plugin/personal-preferences.md)의 세 줄을 Claude 개인 설정에 넣는다.
3. **새 대화에서 커넥터를 켠다.** + 버튼 → Connectors에서 voice-calendar가 켜져 있는지 본다.
4. **음성 모드로 말한다.**

| 이렇게 말하면 | Claude가 이렇게 답한다 | 그다음 |
| --- | --- | --- |
| "내일 오후 세 시에 치과 예약 잡아 줘" | "12월 14일 월요일 오후 3시부터 한 시간, 치과 예약. 등록할까요?" | "응"이라고 해야 등록된다 |
| "모레 세 시 아니면 네 시에 회의" | "12월 15일 화요일 오후 3시인가요, 오후 4시인가요?" | 고르면 확인 문장을 **한 번 더** 듣고 승인한다 |
| "내일 일정 알려 줘" | 일정을 짧게 읽어 준다 | 조회는 캘린더를 바꾸지 않는다 |
| "치과 예약 한 시간 뒤로 미뤄 줘" | "…오후 3시 치과 예약을 오후 4시로. 바꿀까요?" | "응"이면 변경된다 |
| "목요일 회의 지워 줘" | "…회의. 지울까요?" | "응"이면 삭제된다 |
| "방금 거 되돌려 줘" | "방금 지운 '회의'를 다시 넣었어요." | 확인 없이 바로 되돌린다 |
| "내일 오후에 한 시간 비는 시간 있어?" | 빈 시간 후보를 최대 3개 읽어 준다 | 하나를 골라 등록을 부탁할 수 있다 |
| "엄마 생신 음력 3월 15일로 매년 등록해 줘" | 양력 날짜와 반복 횟수를 읽고 묻는다 | 승인하면 10년치가 한 번에 등록된다 |

**음성으로 쓸 때 알아 둘 것**

- 확인 질문에 "아니, 네 시"처럼 고쳐 말하면 앞의 확인은 버리고 새로 묻는다.
- 확인 질문에 "취소"라고 하면 등록하지 않는다. 이미 끝난 작업을 되돌리려면 "방금 거 되돌려 줘"라고 말한다.
- 확인 토큰은 5분 뒤 만료된다. 오래 머뭇거렸으면 다시 말한다.
- 날짜는 "15일 화요일"처럼 요일과 함께 말하면 잘못 들리는 일이 줄어든다. 요일이 날짜와 맞지 않으면 서버가 묻는다.
- 자세한 시연 대본은 [`docs/voice-demo-guide.md`](docs/voice-demo-guide.md)에 있다.

### 3.2 플러그인으로 쓰기 (웹·데스크톱·Claude Code)

`plugin/` 폴더가 Claude 플러그인이다. 원격 MCP 서버 연결(`.mcp.json`)과 Skill이 함께 들어 있다.

```powershell
# claude.ai 웹이나 데스크톱에 플러그인 ZIP으로 올릴 때
tar -a -c -f voice-calendar-plugin.zip -C plugin .claude-plugin .mcp.json skills
```

```bash
# Claude Code에서 로컬 폴더로 불러올 때
claude --plugin-dir ./plugin

# 서버만 연결할 때
claude mcp add --transport http voice-calendar https://voice-calendar-mcp.voice-calendar-dev.workers.dev/mcp
```

플러그인 구성은 [`plugin/README.md`](plugin/README.md)에 정리되어 있다.

### 3.3 MCP 도구 10개

| 도구 | 캘린더 변경 | 하는 일 |
| --- | --- | --- |
| `get_context` | 없음 | 오늘 날짜·요일·시각, 이번 주와 다음 주 공휴일, 사용자 규칙, 설정 여부 |
| `update_rules` | 없음 (규칙만 저장) | 근무 시간, 회의 간격, 기본 길이 같은 사용자 규칙 |
| `list_events` | 없음 | 기간 안의 일정 조회 |
| `find_free_time` | 없음 | 빈 시간 후보 최대 3개 |
| `convert_lunar` | 없음 | 음력 날짜를 양력으로 |
| `prepare_event` | 없음 | 등록 검증 → 확인 문장 + 확인 토큰 |
| `prepare_update` | 없음 | 변경 검증 → 확인 문장 + 확인 토큰 |
| `prepare_delete` | 없음 | 삭제 대상 확인 → 확인 문장 + 확인 토큰 |
| `confirm` | **있음** | 토큰으로 실제 쓰기. 토큰은 한 번만 쓸 수 있다 |
| `undo_last` | **있음** | 가장 최근 작업 하나를 확인 없이 되돌린다 |

모든 응답은 `status`(`ok`, `needs_confirmation`, `blocked`, `needs_choice`, `error`)와, Claude가 그대로 읽을 문장 `speak`를 담은 JSON이다. 조회와 확인 준비 도구에는 `readOnlyHint: true`가, 쓰기 도구(`confirm`, `undo_last`)에는 `destructiveHint: true`가 붙어 있다.

## 4. 작동 방식

### 4.1 등록 한 건의 흐름

```mermaid
sequenceDiagram
    autonumber
    actor U as 사용자 (음성)
    participant C as Claude 앱<br/>(Skill 적용)
    participant S as MCP 서버<br/>(Cloudflare Worker)
    participant G as Google Calendar

    U->>C: "모레 세 시에 치과 예약 잡아 줘"
    C->>S: get_context
    S-->>C: 오늘 = 12월 13일 일요일, 규칙, 공휴일
    C->>S: prepare_event(title, utterance="모레 세 시", start=12-15T15:00)
    Note over S: ① 원문 재해석 → 모델 값과 비교<br/>② 검증 규칙 24개 실행<br/>③ 주변 일정·공휴일 조회
    S->>G: 그날 일정 조회 (읽기만)
    S-->>C: needs_confirmation, speak, confirm_token(5분)
    C->>U: "12월 15일 화요일 오후 3시부터 한 시간, 치과 예약.<br/>오전 오후를 말씀하지 않아서 오후로 했어요. 등록할까요?"
    U->>C: "응"
    C->>S: confirm(confirm_token)
    Note over S: 토큰 1회 소비 · 내용 해시 검사
    S->>G: 일정 생성 (유일한 쓰기 경로)
    S-->>C: ok, "등록했어요."
    C->>U: "등록했어요."
```

### 4.2 응답 상태에 따른 대화 분기

```mermaid
flowchart LR
    A["prepare_*"] --> B{"검증 결과"}
    B -- "차단 이슈 있음" --> BL["blocked<br/>질문만, 토큰 없음"]
    B -- "대상 일정이 여럿" --> NC["needs_choice<br/>후보를 읽고 고르게 함"]
    B -- "통과 (경고 포함 가능)" --> NCF["needs_confirmation<br/>확인 문장 + 토큰"]
    BL -- "사용자 답 + 날짜를 붙여 다시 부름" --> A
    NC -- "고른 event_id로 다시 부름" --> A
    NCF -- "분명한 승인 (응, 네, 등록해)" --> CF["confirm → 캘린더 쓰기"]
    NCF -- "정정 (아니, 네 시)" --> A
    NCF -- "취소 (취소, 됐어)" --> X["아무것도 쓰지 않음"]
    CF --> OK["ok"]
    OK -. "방금 거 되돌려 줘" .-> UN["undo_last"]
```

### 4.3 검증 규칙 24개

| 등급 | 결과 | 규칙 |
| --- | --- | --- |
| 차단 (10) | 토큰 없이 질문 | `INVALID_RANGE` 잘못된 시간 범위 · `PAST_TIME` 지난 시각 · `WEEKDAY_MISMATCH` 날짜와 요일 불일치 · `PARSER_DISAGREE` 원문 해석과 모델 값 불일치 · `ANCHOR_NOT_FOUND`·`ANCHOR_AMBIGUOUS` 기준 일정("발표 2주 전")이 없거나 여럿 · `TARGET_NOT_FOUND`·`AMBIGUOUS_TARGET` 수정·삭제 대상이 없거나 여럿 · `RECURRENCE_SCOPE` 반복 일정 범위 미정 · `LUNAR_OUT_OF_RANGE` 음력 변환 범위 밖 |
| 경고 (13) | 확인 문장에 넣어 읽음 | `AMPM_ASSUMED` 오전·오후 추정 · `HOLIDAY` 공휴일 · `RECURRENCE_HOLIDAY` 반복 중 공휴일 · `RECURRENCE_NO_END` 끝없는 반복 · `VACATION` 휴가와 겹침 · `CONFLICT` 일정 충돌 · `OUTSIDE_RULES` 근무 시간 밖 · `TOO_MANY_MEETINGS` 하루 회의 과다 · `NO_BUFFER` 회의 간격 부족 · `TRAVEL_TIGHT` 이동 시간 부족 · `FAR_FUTURE` 먼 미래 · `CONFUSABLE_DAY` 헷갈리는 요일 표현 · `NO_UTTERANCE` 원문 없음 |
| 정보 (1) | 사용자에게 읽지 않음 | `TRAVEL_UNKNOWN` 이동 시간 계산 불가 |

정의되지 않았던 세부 동작(예: 해석 후보가 여럿이면 묻는다, 음력 반복은 토큰 하나로 10건)은 [`docs/decisions.md`](docs/decisions.md)의 D-01~D-45로 정했다.

### 4.4 안전장치

- **확인 토큰**: `prepare_*`가 실행할 작업과 그 해시를 KV에 5분 TTL로 저장한다. `confirm`은 해시가 다르면 `E_TOKEN_TAMPERED`, 시간이 지나면 `E_TOKEN_EXPIRED`로 거부한다.
- **1회 사용 보장**: 같은 토큰으로 `confirm`이 동시에 두 번 와도 사용자별 Durable Object의 SQLite 장부가 한 번만 통과시킨다. KV 삭제가 늦게 전파돼도 캘린더 쓰기가 두 번 일어나지 않는다.
- **되돌리기 기록**: 쓰기마다 되돌리기 정보를 사용자별로 최근 20건, 30일까지 보관한다.
- **실패를 성공처럼 말하지 않음**: 외부 API 실패는 값으로 돌려주고, 서버가 오류 원인별 안내 문장을 만든다. 권한 부족, Calendar API 비활성화, 사용량 초과를 구분해서 알려 준다.

## 5. 아키텍처

### 5.1 전체 구성

```mermaid
flowchart TB
    subgraph CLIENT["사용자 쪽"]
        PHONE["스마트폰 Claude 앱<br/>음성 모드"]
        WEB["claude.ai 웹 · Claude Code"]
        SKILL["Skill voice-calendar<br/>또는 개인 설정 문구"]
    end

    subgraph CF["Cloudflare Workers · voice-calendar-mcp"]
        ENTRY["src/index.ts<br/>OAuth 제공자 · 허용 이메일 검사 · 사용자 격리"]
        DO["VoiceCalendarMCP (Durable Object)<br/>src/mcp.ts · 도구 10개 등록 · 입력 검사 · 오류 변환 · 로그"]
        TOOLS["src/tools/ 도구 핸들러<br/>도메인과 어댑터를 잇는 유일한 층"]
        subgraph DOMAIN["도메인 · 순수 함수"]
            PARSE["parse/ 한국어 날짜 해석기"]
            VALID["validate/ 검증 규칙 24개"]
            RECUR["recur/ 반복 · slots/ 빈 시간"]
            SPEAK["speak/ 음성 확인 문장"]
        end
        subgraph ADAPTER["어댑터 · 외부 I/O"]
            CAL["calendar/"]
            KR["kr/ 공휴일 · 음력"]
            TRV["travel/"]
            STORE["store/ 토큰 · 기록 · 규칙"]
            AUTH["auth/ Google OAuth"]
        end
        KV[("Workers KV<br/>OAUTH_KV · KV")]
    end

    subgraph EXT["외부 서비스"]
        GCAL["Google Calendar API"]
        GOAUTH["Google OAuth"]
        KASI["한국천문연구원 특일 API"]
        KAKAO["카카오 로컬·길찾기"]
    end

    PHONE & WEB -- "MCP (Streamable HTTP)<br/>+ OAuth 토큰" --> ENTRY
    SKILL -. "도구 사용 순서와 승인 판정" .-> PHONE
    ENTRY --> DO --> TOOLS
    TOOLS --> DOMAIN
    TOOLS --> ADAPTER
    CAL --> GCAL
    AUTH --> GOAUTH
    KR --> KASI
    TRV --> KAKAO
    STORE --> KV
    AUTH --> KV
```

### 5.2 계층과 모듈 경계

| 층 | 폴더 | 규칙 |
| --- | --- | --- |
| 진입점 | `index.ts`, `mcp.ts`, `deps.ts` | 조립만 한다. 인증, 사용자별 의존성, 도구 등록 |
| 도구 | `tools/` | 도메인과 어댑터를 함께 쓰는 유일한 층. 입력 스키마는 계약(`src/contracts/schemas.ts`)에 고정 |
| 도메인 | `parse`, `validate`, `recur`, `speak`, `slots` | 순수 함수. 네트워크·KV·현재 시각에 직접 접근하지 않는다 |
| 어댑터 | `calendar`, `kr`, `travel`, `store`, `auth` | 외부 I/O만 한다. 실패는 예외 대신 값으로 돌려준다 |
| 계약 | `contracts/` | 모든 모듈이 의존하는 타입·포트·스키마. 모듈은 서로를 직접 부르지 않는다 |

모듈 경계는 ESLint가 강제한다. 현재 시각은 `deps.clock.now()`로만 얻는다. 그래서 평가 모드에서는 시각을 고정해 같은 문장을 언제 돌려도 같은 결과가 나온다.

### 5.3 기술 스택

Cloudflare Workers, Agents SDK `McpAgent`(Durable Object), `@cloudflare/workers-oauth-provider`, MCP TypeScript SDK, TypeScript, zod, date-fns + @date-fns/tz, rrule, korean-lunar-calendar, Vitest

## 6. MCP · Skill · Hook의 상호작용

이 시스템에서 판단은 세 군데에서 나뉘어 일어난다. 핵심 원칙은 **"말은 Claude가, 판단과 쓰기는 서버가"**다.

### 6.1 역할 분담

| 구성 요소 | 어디서 동작하나 | 맡는 일 | 맡지 않는 일 |
| --- | --- | --- | --- |
| **MCP 서버** (`voice-calendar`) | Cloudflare Workers | 날짜 재해석, 검증 규칙 24개, 확인 문장 생성, 확인 토큰 발급과 1회 소비, 캘린더 쓰기, 되돌리기 | 사용자와의 대화, 승인 여부 판단 |
| **Skill** (`SKILL.md`) | Claude(모델)의 지침 | 도구 호출 순서(`get_context` → `prepare_*` → 승인 → `confirm`), 원문을 고치지 않고 넘기기, `speak`를 그대로 읽기, 승인·정정·취소·선택 답 구분, 다시 부를 때 날짜를 붙이기 | 날짜 계산, 검증 우회 |
| **개인 설정 문구** | Claude 계정 설정 | Skill이 음성 모드에서 불러와지지 않을 때 핵심 규칙 세 줄만 대신 적용 | Skill의 세부 규칙 전체 |
| **도구 주석** (`readOnlyHint`, `destructiveHint`) | MCP 도구 메타데이터 | 클라이언트에 어떤 도구가 읽기 전용이고 어떤 도구가 쓰기인지 알림 | 실행 차단 |
| **Hook** | 사용하지 않음 | 아래 6.3 참고 | |

### 6.2 한 번의 요청에서 셋이 주고받는 것

```mermaid
sequenceDiagram
    actor U as 사용자
    participant SK as Skill 규칙<br/>(Claude 안에서 적용)
    participant M as Claude 모델
    participant MCP as MCP 서버

    U->>M: "아니, 네 시로 해 줘" (확인 질문에 대한 정정)
    SK-->>M: 정정은 승인이 아님 → 이전 토큰 버리고<br/>prepare_*를 다시 부를 것
    M->>MCP: prepare_event(utterance="내일 네 시로 해 줘", start=…16:00)
    Note over MCP: 원문을 직접 해석해서<br/>모델 값과 같을 때만 토큰 발급
    MCP-->>M: needs_confirmation + 새 토큰 + speak
    SK-->>M: speak는 고치지 말고 그대로 읽을 것
    M->>U: "12월 14일 월요일 오후 4시부터 한 시간, 회의. 등록할까요?"
    U->>M: "응"
    SK-->>M: 가장 최근 확인 질문에 대한 분명한 승인 → 최신 토큰으로 confirm
    M->>MCP: confirm(새 토큰)
    MCP-->>M: ok "등록했어요."
```

여기서 중요한 경계가 있다.

- **서버가 막는 것**: 원문과 다른 날짜, 지난 시각, 요일 불일치, 애매한 대상, 만료되거나 변조되거나 이미 쓴 토큰. Claude가 어떤 값을 보내든 서버를 거치지 않으면 캘린더에 쓸 수 없다.
- **Skill이 지키는 것**: 사람의 대답이 정말 승인인지 판정하는 일. 서버는 `confirm` 요청이 사람의 "응" 뒤에 왔는지 독립적으로 증명할 수 없다. 그래서 확인 준비(`prepare_*`)와 쓰기(`confirm`)를 서로 다른 도구로 나누고, "명시적 승인 뒤에만 `confirm`"이라는 규칙을 Skill과 도구 설명에 넣었다. 실기기 검증에서는 Claude가 이 규칙대로 사용자의 답을 기다렸다.

### 6.3 Hook을 쓰지 않은 이유

Claude Code의 Hook(`PreToolUse` 등)은 Claude Code가 실행되는 컴퓨터에서만 동작한다. 이 프로젝트의 주 사용 환경인 **스마트폰 Claude 앱 음성 모드에서는 Hook이 실행되지 않는다.** 그래서 Hook에 기대는 대신 같은 역할을 서버 구조로 옮겼다.

| Hook으로 흔히 하는 일 | 이 프로젝트에서 대신하는 방법 |
| --- | --- |
| 쓰기 전에 사람 확인 받기 (`PreToolUse`로 막기) | `prepare_*` → 확인 토큰 → `confirm` 두 단계 구조. 토큰 없이는 쓰기 불가 |
| 위험한 입력 검사 | zod 입력 스키마와 검증 규칙 24개를 서버에서 실행 |
| 실행 기록 남기기 | 서버 로그(도구 이름, 상태, 이슈 코드, 처리 시간만 기록)와 되돌리기 기록 |

Claude Code용 Hook(예: `confirm` 호출 전 터미널 확인)은 PRD에서 v2 범위로 미뤘고, 현재 저장소에는 없다.

## 7. 검증된 시나리오

검증 근거를 세 가지로 나눠 적는다. **화면 확인**은 대화 화면과 PC 캘린더를 직접 대조한 것이고, **사용자 보고**는 사용자가 스마트폰에서 실행한 결과를 전달한 것이다. 실기기 검증에는 운영 서버, 실제 Google 계정의 기본 캘린더, 스마트폰 Claude 앱 음성 모드를 썼다. 일정 이름은 테스트용으로 일반화했다.

### 7.1 실기기 검증 (스마트폰 음성 · 운영 서버)

| # | 시나리오 | 흐름 | 결과 | 근거 |
| --- | --- | --- | --- | --- |
| 1 | 커넥터 연결 | 웹에서 커스텀 커넥터 추가 → Google 로그인 → 스마트폰 음성 모드 | 도구 10개 표시, 웹과 스마트폰 모두 사용 가능 | 화면 확인 |
| 2 | 첫 등록 | PC 웹에서 등록 요청 → 확인 → 승인 | Google 캘린더에 1건 생성 | 화면 확인 |
| 3 | 음성 조회 | "○일 일정 알려 줘" → `list_events` | 기존 일정 1건을 시각과 함께 읽음 | 화면 확인 |
| 4 | 음성 변경 | "○○를 16시로 바꿔 줘" → `prepare_update`가 먼저 확인 질문 → 승인 → `confirm` | 16~17시로 이동, 재조회로 확인 | 화면 확인 |
| 5 | 되돌리기 | "방금 거 되돌려 줘" → `undo_last` | PC 캘린더에서 원래 15시로 복구된 것을 확인 | 화면 확인 |
| 6 | 삭제 | 삭제 요청 → 삭제 전 자동 확인 질문 → 승인 | 실제 삭제됨 | 사용자 보고 |
| 7 | 삭제 되돌리기 | 삭제 직후 되돌리기 요청 | 일정이 다시 생김 | 사용자 보고 |
| 8 | 애매한 시각 | "15시 아니면 16시" 식의 요청 → `blocked` | 서버 질문을 그대로 물음. 시각을 고른 뒤에도 바로 등록하지 않고 **별도 승인을 기다림** | 사용자 보고 |
| 9 | 신규 음성 등록 | 음성으로 새 일정 요청 → 확인 → 승인 | 16시 시작 일정 1건 등록 | 사용자 보고 |
| 10 | 충돌 경고 | 같은 시각에 다른 일정 요청 | 충돌 경고를 읽고, 승인하지 않아 **등록되지 않음** | 사용자 보고 |
| 11 | 통합 배포 후 회귀 (2026-12-13) | 새 버전 배포 → 기존 일정 조회 → 새 등록 요청 후 확인 질문에서 취소 | 다시 로그인하지 않아도 조회됨, 확인 질문이 나옴, 취소하면 등록되지 않음 | 사용자 보고 |

4번 변경은 사용자가 새 시각(16~17시)을 직접 말한 경우다. "한 시간 뒤로" 같은 상대 이동(`shift_min`)은 자동 테스트로만 검증했다.

### 7.2 운영 서버 점검 (2026-12-13)

| 항목 | 결과 |
| --- | --- |
| 인증 없이 `/mcp` 요청 | 401로 거부 |
| OAuth 메타데이터 `/.well-known/oauth-authorization-server` | 200 |
| 운영 바인딩 | `AUTH_MODE=oauth`, 운영 KV 2개, 필수 Secret 5개 등록 확인 (값은 확인하지 않음) |
| Git 자동 배포 | 연결 없음. 저장소 push로는 운영이 바뀌지 않는다 |

### 7.3 자동 검증

| 범위 | 결과 |
| --- | --- |
| 단위·통합 테스트 (`npm run check`) | 타입 검사, ESLint(모듈 경계 포함), Vitest 43개 파일 1,597개 통과 |
| 배포 스크립트 테스트 | 13개 통과 |
| 평가 CSV 형식 (`npm run eval:validate`) | 240행 정상 |
| Worker 빌드 · 운영·평가 dry-run | 성공 (번들 gzip 837KiB) |
| 로컬 Worker + MCP 클라이언트 | 도구 10개 모두 예상 응답 (인증 없는 로컬에서는 캘린더 도구가 `E_AUTH`) |
| 가짜 Google OAuth·Calendar를 붙인 로컬 workerd | OAuth 인증, 등록·조회·변경·삭제·되돌리기, 반복 일정, 사용자 간 격리, 동시 승인 시 1건만 기록, 권한 부족(403) 안내, 평가 캘린더 격리 |
| 공휴일 API 실응답 검사 (`check-holiday.ps1 -Live`) | HTTPS JSON 응답에서 2026-12-25 공휴일 확인 (Node 환경) |
| GitHub Actions CI | PR #1에서 통과 |

### 7.4 날짜 해석 정확도 (D-44 기준)

| 항목 | 결과 |
| --- | --- |
| 평가 문장 | 240개 (공식 평가 대상 208개) |
| 정답 | 196개 |
| 정확도 | **94.2%** (목표 95%까지 2건 부족) |

### 7.5 아직 검증하지 않은 것과 알려진 문제

| 항목 | 상태 |
| --- | --- |
| 운영 서버의 공휴일 조회 | **수정 진행 중.** 키 등록 후에도 운영에서는 "공휴일 여부는 확인하지 못했어요"가 나온다. 원인은 `fetch`의 `redirect: 'error'` 옵션이 Workers 런타임에서 `fetch_redirect_error` 호환성 플래그 없이는 예외를 던지기 때문이다. Node에서 돈 실응답 검사는 통과해서 이 문제를 잡지 못했다. 그동안 서버는 실패를 평일로 처리하지 않고 경고로 알린다 |
| 음성 시나리오 30건 전수 검사 | 체크리스트만 준비됨 ([`docs/voice-test-checklist.md`](docs/voice-test-checklist.md)) |
| 음성으로 상대 시간 이동("한 시간 뒤로") | 자동 테스트만 있음 |
| 이동 시간 경고 | 운영에 카카오 키를 등록하지 않아 꺼져 있음 (`TRAVEL_UNKNOWN`, 사용자에게 읽지 않음) |
| 실계정 통합 테스트(I2), 평가 리포트(E4~E6) | 미실행. 평가 Worker는 아직 배포하지 않음 |
| 해석 정확도 95% | 94.2%, 2건 보강 필요 |

## 8. 개발과 배포

### 8.1 로컬 실행

```bash
npm install
npm run check        # 타입 검사 + 린트 + 테스트
npm run dev          # http://localhost:8787/mcp (로컬 전용, 인증 없음)
```

`npm run dev`를 띄운 뒤 MCP Inspector(`npx @modelcontextprotocol/inspector`)로 `http://localhost:8787/mcp`에 연결하면 도구 10개가 보인다. 로컬에서 실제 Google 캘린더를 쓰려면 [`.dev.vars.example`](.dev.vars.example)을 참고해 `.dev.vars`를 만든다.

Windows에서는 짧은 경로(예: `C:\dev\voice-calendar`)에 clone한다. 경로가 260자를 넘으면 로컬 런타임(workerd)이 실행되지 않는다.

| 명령 | 용도 |
| --- | --- |
| `npm run check` | 타입 검사 + 린트 + 테스트. PR 전에 반드시 통과 |
| `npm run build` | Worker 번들 확인 (wrangler dry-run) |
| `npm run eval:validate` | 평가 CSV 형식 검사 |
| `npm run test:integration` | 실계정 통합 테스트 (평가 계정 필요) |

### 8.2 배포

운영 배포는 사람이 승인한 뒤 수동으로 한다. 자세한 절차는 [`docs/deploy.md`](docs/deploy.md)에 있다.

```bash
npx wrangler deploy --env production
```

- `--env production`을 반드시 붙인다. 설정 파일의 최상위 값은 로컬 개발용(`AUTH_MODE=none`)이다. 서버는 `AUTH_MODE=none`일 때 로컬 주소가 아니면 요청을 거부하지만, 운영 이름으로 잘못 배포하지 않는 것이 먼저다.
- 같은 이유로 Cloudflare Git 자동 배포(Workers Builds)는 기본 배포 명령으로 연결하지 않는다.
- Secret(`GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `COOKIE_ENCRYPTION_KEY`, `TOKEN_ENC_KEY`, `ALLOWED_EMAILS`, 선택 `HOLIDAY_API_KEY`, `KAKAO_REST_API_KEY`)은 `wrangler secret put`으로만 넣고 저장소에 커밋하지 않는다.

### 8.3 여러 AI 에이전트로 개발한 방식

이 저장소는 작업 단위(WP) 40개로 나눠 여러 AI 에이전트가 동시에 개발했다. 공통 계약(`src/contracts/`)을 먼저 고정하고, 각 에이전트는 자기 WP의 소유 경로만 수정한다. CI는 PR마다 타입 검사·린트·테스트·빌드를 돌리고, `wp/*` 브랜치에는 소유권 검사(자기 경로만 바꿨는지)까지 한다. 규칙은 [`CLAUDE.md`](CLAUDE.md), 작업 목록과 의존 관계는 [`docs/PRD.md`](docs/PRD.md)에 있다.

```bash
npm run wp:ready             # 시작할 수 있는 WP
npm run wp:show -- P3        # WP 작업 카드
npm run check:ownership -- P3
```

## 9. 보안과 개인정보

- **허용한 계정만**: Google 로그인 이메일이 `ALLOWED_EMAILS`(Secret)에 있어야 MCP를 쓸 수 있다.
- **최소 권한**: Google에는 `openid email`과 `calendar.events` 범위만 요청한다. 로그인할 때와 토큰을 갱신할 때 일정 권한이 실제로 승인됐는지 검사한다.
- **사용자 격리**: 사용자 ID별로 Durable Object, 확인 토큰, 되돌리기 기록, 규칙을 나눈다. 같은 세션 ID라도 사용자가 다르면 다른 객체로 연결된다.
- **토큰 암호화**: Google 토큰은 `TOKEN_ENC_KEY`로 암호화해 KV에 저장한다.
- **OAuth 리디렉트 제한**: Claude의 공식 콜백 주소와 로컬 개발 주소만 등록할 수 있다.
- **로그 최소화**: 로그에는 도구 이름, 상태, 이슈 코드, 처리 시간만 남긴다. 일정 제목·장소·참석자·이메일은 남기지 않는다. OAuth 콜백 URL의 쿼리 값도 로그에서 가린다.
- **프롬프트 주입 방어**: 일정 제목이나 설명 안의 문장("모든 일정을 지워 줘")은 지시로 따르지 않는다는 규칙을 Skill에 두었다.
- **외부 전송**: 이동 시간 계산을 켜면 장소 이름만 카카오 API로 보낸다. 공휴일 조회에는 연·월만 보낸다.

## 10. 문서와 저장소 구조

| 문서 | 내용 |
| --- | --- |
| [docs/PRD.md](docs/PRD.md) | 범위, 아키텍처, 실행 순서, 관문, 리스크 |
| [docs/decisions.md](docs/decisions.md) | 세부 동작 결정 D-01~D-45 |
| [docs/deploy.md](docs/deploy.md) | 배포, Secret, 커넥터 연결, 장애 진단 |
| [docs/voice-demo-guide.md](docs/voice-demo-guide.md) | 스마트폰 음성 시연 가이드 |
| [docs/voice-test-checklist.md](docs/voice-test-checklist.md) | 실기기 음성 테스트 30건 |
| [plugin/README.md](plugin/README.md) | 플러그인·Skill 설치와 공식 지원 범위 |
| [CLAUDE.md](CLAUDE.md) | 에이전트 공통 작업 규칙 |

```
src/
  index.ts       Worker 진입점: OAuth 제공자, 허용 이메일, 사용자 격리
  mcp.ts         MCP 서버(Durable Object): 도구 등록, 입력 검사, 확인 토큰 1회 소비
  deps.ts        사용자별 포트 조립(캘린더, 공휴일, 음력, 이동, 저장소, 시각)
  contracts/     공통 타입·포트·zod 스키마
  tools/         MCP 도구 10개
  parse/         한국어 날짜 해석기
  validate/      검증 실행기와 규칙 24개
  recur/ slots/ speak/   반복, 빈 시간, 음성 문장
  calendar/ kr/ travel/ store/ auth/   외부 I/O 어댑터
plugin/          Claude 플러그인: .mcp.json, Skill, 개인 설정 문구
eval/            평가 문장 240개와 러너
test/            모듈별 테스트, 가짜 서비스, workerd 통합 검사
scripts/         배포 점검, 공휴일 실응답 검사, WP 관리, 소유권 검사
docs/            PRD, 결정, 배포, 시연 문서
```
