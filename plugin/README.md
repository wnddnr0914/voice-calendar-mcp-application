# voice-calendar 플러그인

Claude에게 한국어로 말하면 Google 캘린더에 일정을 등록·조회·변경·취소하는 원격 MCP 서버(`voice-calendar`)와, 도구를 올바른 순서로 쓰게 하는 Skill이다. 날짜 해석과 검증은 서버가 하고, 캘린더에는 사용자가 승인한 `confirm`만 쓴다.

## 구성

| 파일 | 내용 |
| --- | --- |
| `.claude-plugin/plugin.json` | 플러그인 매니페스트 |
| `.mcp.json` | 원격 MCP 서버 주소(배포 후 I3가 실제 URL로 바꾼다) |
| `skills/voice-calendar/SKILL.md` | 도구 사용 순서, 음성 응답 방식, 승인 규칙 |
| `personal-preferences.md` | Skill이 안 불러와질 때 개인 설정에 넣는 세 줄 |

## 스마트폰 음성 모드에서 쓰기 (Claude 앱)

1. **커넥터 추가**: claude.ai 웹의 설정 → 커넥터 → 사용자 지정 커넥터 추가에 서버 주소(`https://<배포 주소>/mcp`)를 넣는다. Google 로그인(허용된 계정만)을 마치면 같은 계정의 스마트폰 앱에서도 쓸 수 있다.
2. **Skill 추가**: `skills/voice-calendar` 폴더를 zip으로 묶어 설정 → 기능(Capabilities) → Skills에서 올린다.
3. **확인**: 앱에서 음성 모드를 켜고 "내일 오후 세 시에 치과 예약 잡아 줘"라고 말한다. Claude가 "12월 13일 일요일 오후 3시에 '치과 예약'을 등록할까요?"처럼 묻고, "응"이라고 하면 등록된다.
4. Skill 규칙이 음성에서 지켜지지 않으면(확인 없이 등록하거나 목록을 읽어 주는 등) `personal-preferences.md`의 세 줄을 개인 설정에 넣는다.

음성으로 쓸 때 알아 둘 것

- 등록·변경·삭제는 항상 한 번 되묻는다. "응", "네", "등록해"처럼 분명히 답해야 확정된다. "아니, 네 시"처럼 고쳐 말하면 다시 확인한다.
- 잘못 등록했으면 바로 "방금 거 취소"라고 말하면 되돌린다.
- 시끄러운 곳에서는 날짜를 "십오 일"보다 "15일 화요일"처럼 요일과 함께 말하면 잘못 듣는 일이 줄어든다.

## Claude Code에서 쓰기

```
/plugin marketplace add <이 저장소 경로 또는 Git URL>
/plugin install voice-calendar
```

플러그인을 설치하면 `.mcp.json`의 서버와 Skill이 함께 등록된다. 처음 도구를 쓸 때 브라우저에서 Google 로그인을 한다.

## 개인정보

서버는 일정 제목·장소를 로그에 남기지 않는다. 이동 시간 계산에는 장소 이름만 카카오 API로 보낸다.
