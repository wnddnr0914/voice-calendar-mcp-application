# voice-calendar 플러그인

Claude에게 한국어로 말하면 Google 캘린더에 일정을 등록·조회·변경·삭제하는 원격 MCP 서버(`voice-calendar`)와, 도구를 올바른 순서로 쓰게 하는 Skill이다. 날짜 해석과 검증은 서버가 하고, 캘린더에는 사용자가 승인한 `confirm`만 쓴다.

## 구성

| 파일 | 내용 |
| --- | --- |
| `.claude-plugin/plugin.json` | 플러그인 매니페스트(Claude Code 형식) |
| `.mcp.json` | 원격 MCP 서버 주소(운영 `https://voice-calendar-mcp.voice-calendar-dev.workers.dev/mcp`, I3 소유) |
| `skills/voice-calendar/SKILL.md` | 도구 사용 순서, 음성 응답 방식, 승인·정정·되돌리기 규칙 |
| `personal-preferences.md` | Skill이 음성에서 안 불러와질 때 개인 설정에 넣는 세 줄 |

## 서버 도구 10개

| 도구 | 캘린더 변경 | 용도 |
| --- | --- | --- |
| `get_context` | 없음 | 오늘 날짜·요일·시각, 공휴일, 규칙, 설정 여부 |
| `update_rules` | 없음(규칙만 저장) | 근무 시간, 회의 간격 같은 사용자 규칙 |
| `list_events` | 없음 | 기간 안의 일정 조회(기본 3개를 읽음) |
| `find_free_time` | 없음 | 빈 시간 후보 최대 3개 |
| `convert_lunar` | 없음 | 음력 날짜를 양력으로 |
| `prepare_event` | 없음 | 등록 검증, 확인 문장과 5분짜리 확인 토큰 |
| `prepare_update` | 없음 | 변경 검증, 확인 문장과 토큰 |
| `prepare_delete` | 없음 | 삭제 확인 문장과 토큰 |
| `confirm` | 있음 | 토큰으로 실제 쓰기(토큰 한 번만 사용) |
| `undo_last` | 있음 | 가장 최근 등록·변경·삭제·규칙 변경 하나를 확인 없이 되돌림 |

응답은 `status`(`ok`, `needs_confirmation`, `blocked`, `needs_choice`, `error`)와 그대로 읽을 `speak`를 담은 JSON 텍스트다.

## 스마트폰 음성 모드에서 쓰기 (Claude 앱)

1. **커넥터 추가(웹에서)**: claude.ai의 Customize → Connectors → + Add → Add custom connector(이전 화면은 설정 → 커넥터 → 사용자 지정 커넥터 추가)에 `https://voice-calendar-mcp.voice-calendar-dev.workers.dev/mcp`를 넣는다. Google 로그인은 `ALLOWED_EMAILS`에 등록한 계정으로만 된다. 웹에서 추가한 커넥터는 같은 계정의 모바일 앱에서도 쓸 수 있다고 공식 도움말에 나와 있다.
2. **대화별로 켜기**: 새 대화의 + 버튼 → Connectors에서 voice-calendar가 켜져 있는지 확인한다.
3. **Skill 추가**: 설정의 "코드 실행 및 파일 생성"(새 화면에서는 "Create and edit files")을 켠다. 저장소 루트에서 아래로 ZIP을 만들고 Plugins → Add → Upload plugin(이전 화면은 Customize → Skills → + → Upload a skill)에 올린다.
   ```powershell
   tar -a -c -f voice-calendar-skill.zip -C plugin/skills voice-calendar
   ```
   ZIP 안은 `voice-calendar/SKILL.md` 한 파일이어야 한다(폴더가 ZIP의 맨 위). 프런트매터의 `name`은 64자, `description`은 200자 이하다.
4. **확인**: 앱에서 음성 모드를 켜고 "내일 오후 세 시에 치과 예약 잡아 줘"라고 말한다. Claude가 "12월 14일 월요일 오후 3시부터 한 시간, 치과 예약. 등록할까요?"처럼 묻고, "응"이라고 해야 등록된다.
5. Skill 규칙이 음성에서 지켜지지 않으면(확인 없이 등록, 목록 낭독, 선택 답을 승인으로 처리 등) `personal-preferences.md`의 세 줄을 개인 설정에 넣는다.

웹이나 데스크톱에서 플러그인 전체를 올릴 때는 `./` 경로가 섞이지 않게 아래처럼 묶는다. ZIP 맨 위에 `.claude-plugin/plugin.json`, `.mcp.json`, `skills/voice-calendar/SKILL.md`가 온다. 스마트폰 시연에는 위의 Skill ZIP과 커넥터만 있으면 된다.

```powershell
tar -a -c -f voice-calendar-plugin.zip -C plugin .claude-plugin .mcp.json skills
```

### 공식 지원 여부 정리

| 항목 | 상태 |
| --- | --- |
| 음성 모드에서 연결한 도구 사용 | 공식 도움말에 "연결한 도구는 음성 모드에서도 텍스트 채팅과 같게 동작"한다고 나와 있다 |
| 웹에서 추가한 커스텀 커넥터를 모바일 앱에서 사용 | 공식 도움말에 모바일 앱을 포함한 모든 클라이언트라고 나와 있다. 모바일 앱에서 직접 추가하는 방법은 나와 있지 않다 |
| Skill 업로드 형식, 코드 실행 설정 필요 | 공식 도움말에 있다 |
| Skill이 모바일 앱 음성 모드에서 불러와지는지 | 공식 문서에 없다. 시연 전에 직접 확인해야 한다 |
| 플러그인 ZIP 업로드가 모바일 앱에 적용되는지 | 공식 문서는 웹, 데스크톱 Chat, Cowork만 적는다. 스마트폰 시연은 커넥터 + Skill ZIP으로 준비한다 |
| claude.ai 업로드 플러그인의 `.mcp.json` 원격 서버가 커넥터로 등록되는지 | 공식 문서에 없다. 커넥터는 1번처럼 따로 추가한다 |
| 개인 설정의 메뉴 위치와 음성 모드 반영 | 이번 확인 범위의 공식 문서에서 찾지 못했다. 화면에서 직접 확인한다 |

## 음성으로 쓸 때 알아 둘 것

- 등록·변경·삭제는 항상 한 번 되묻는다. "응", "네", "등록해"처럼 분명히 답해야 확정된다. "아니, 네 시"처럼 고쳐 말하면 새로 확인한다.
- 시각 후보를 고르는 질문("오후 3시인가요, 오후 4시인가요?")에 답하면 확인 문장을 한 번 더 듣고 승인한다. 서버는 앞 질문을 기억하지 않으므로 "내일 오후 네 시로 할게"처럼 날짜와 함께 답하면 가장 확실하다.
- 확인 질문에 "취소"라고 하면 등록하지 않는다. 이미 등록한 것을 되돌리려면 "방금 등록한 거 되돌려 줘"라고 말한다.
- 확인 토큰은 5분 뒤 만료된다. 오래 머뭇거렸으면 다시 말한다.
- 시끄러운 곳에서는 날짜를 "십오 일"보다 "15일 화요일"처럼 요일과 함께 말하면 잘못 듣는 일이 줄어든다. 요일이 날짜와 맞지 않으면 서버가 묻는다.
- Google 앱이 '테스트' 게시 상태면 7일마다 연결이 끊긴다. "캘린더 연결이 끊겼어요"가 나오면 웹의 커넥터에서 다시 로그인한다.

## Claude Code에서 쓰기

저장소에는 마켓플레이스 파일(`.claude-plugin/marketplace.json`)이 없어서 `/plugin marketplace add`로는 설치되지 않는다. 로컬 폴더로 불러온다.

```
claude --plugin-dir ./plugin
```

플러그인을 불러오면 `.mcp.json`의 서버와 Skill이 함께 등록된다. 처음 도구를 쓸 때 브라우저에서 Google 로그인을 한다. 서버만 쓰려면 `claude mcp add --transport http voice-calendar https://voice-calendar-mcp.voice-calendar-dev.workers.dev/mcp`로 추가한다.

## 개인정보

서버는 일정 제목·장소를 로그에 남기지 않는다. 이동 시간 계산에는 장소 이름만 카카오 API로 보낸다.
