# 결정 사항 (D-01 ~ D-45)

기획서와 PRD에서 정의되지 않았거나 서로 맞지 않던 부분을 여기서 하나로 정한다. WP 명세는 이 번호를 참조한다. 바꾸려면 [작업 규칙](../CLAUDE.md)의 '계약 변경 요청' 절차를 따른다.

기획서와 다르게 정한 항목은 **[기획서 변경]** 으로 표시했다.

## 시간과 해석

**D-01 시간 표기.** 모듈 사이에서는 `+09:00` 오프셋이 붙은 ISO 문자열(`2026-12-15T15:00:00+09:00`), 날짜는 `YYYY-MM-DD`, 시:분은 `HH:mm`만 쓴다. 내부 계산은 `@date-fns/tz`의 `TZDate(…, 'Asia/Seoul')`로 하고, 실행 환경의 시간대에 기대는 `Date`의 로컬 getter는 쓰지 않는다. 종일 일정은 `start = 그날 00:00`, `end = 다음 날 00:00`(끝 미포함), `all_day = true`. 현재 시각은 `deps.clock.now()`(도구) 또는 `ctx.now`(도메인)로만 얻는다. ESLint가 `new Date()`, `Date.now()`를 막는다(`src/deps.ts`, `src/auth/**`, `src/index.ts` 제외).

**D-02 주 시작 해석.** 사용자가 `week_start`를 직접 정했으면(`RulesState.explicit`에 포함) 그 기준 하나로만 '이번 주/다음 주/다다음 주'를 계산한다. 직접 정하지 않았으면 월요일 시작과 일요일 시작을 둘 다 계산하고, 날짜가 다르면 후보 2개를 낸다(규칙의 `week_start` 쪽이 먼저). 지난 날짜가 된 후보는 버린다. 단 후보가 모두 지났으면 그대로 남겨서 `PAST_TIME`이 막게 한다(예: 토요일에 '이번 주 금요일').

**D-03 해석 후보가 여럿일 때.** **[기획서 변경]** 기획서는 '모델 값이 후보 중 하나면 통과'였지만, 평가 세트 r001(일요일의 '다음 주')은 '등록 전에 물어야 정답'이다. 그래서 아래로 정한다.
- 후보 0개(해석 실패): `PARSER_DISAGREE`를 내지 않는다. 모델 값을 쓰고, 확인 문장에는 언제나 날짜와 요일이 들어간다.
- 후보 1개: 날짜가 다르거나, 후보에 시각이 있는데 시각이 다르면 `PARSER_DISAGREE`(차단). `data.reason = 'mismatch'`.
- 날짜가 서로 다른 후보 2개 이상: 모델 값과 상관없이 `PARSER_DISAGREE`(차단). `candidates`에 날짜들, `data.reason`은 후보 reason에서 가져온 `week_start` / `same_weekday` / `other`.
- 오전·오후만 다름: 해석기가 `ampm_assumed`로 추정했는데 모델이 반대쪽(12시간 차이)을 골랐으면 `PARSER_DISAGREE`(차단), `data.reason = 'ampm'`. 같은 쪽이면 `AMPM_ASSUMED` 경고만.
- 반복: 해석기 후보를 펼친 앞 12회 날짜와 모델 반복을 펼친 앞 12회 날짜가 같으면 통과. 규칙 표기가 달라도 날짜가 같으면 된다.
- 역산·음력 후보: T3가 기준 일정과 음력 변환으로 후보 날짜를 채운 뒤 위 규칙으로 비교한다.

**D-04 오전·오후.** 표지어가 있으면 따른다: `오전·아침·새벽` → 오전, `오후·낮·저녁·밤` → 오후(단 `낮 12시` = 12:00, `밤 12시`·`새벽 12시`·`자정` = 다음 날 00:00, `정오` = 12:00). 표지어 없이 `12시`는 12:00이며 추정 표시를 하지 않는다. 표지어 없이 1~11시는 규칙 `ampm_default` 범위로 정하고 `ampm_assumed = true`. `13시`~`23시`는 그대로. `24시`는 다음 날 00:00. `반` = 30분. 시간대 단어만 있으면(`저녁에`) `time_words` 값, 추정 표시 없음. `저녁 7시`처럼 함께 오면 표지어로 쓴다.

**D-05 길이와 끝 시각.** `한 시간`, `30분`, `1시간 반`은 길이다. `3시부터 5시까지`는 시작 3시 + 길이 120분으로 낸다(P2가 time 조각과 duration 조각을 함께 냄). 길이가 없으면 `rules.default_duration_min`.

**D-06 말 정정.** 정정 표지어: `아 아니다`, `아니다`, `아니 `(뒤에 공백), `아니고`, `말고`, `정정`, `다시 말해`, `그게 아니라`. `아니면`, `아닌` 등은 표지어가 아니다. 처리(숫자 변환 뒤에 한다):
1. 첫 표지어를 기준으로 왼쪽 L, 오른쪽 R로 나눈다.
2. R의 첫 '단위 구'(숫자+단위 `월/일/시[ 분| 반]/주` 또는 요일 단어, `오늘/내일/모레/글피`)의 종류를 정한다.
3. L에서 같은 종류의 마지막 단위 구를 R의 그 구로 바꾸고, R의 나머지를 이어 붙인다. 같은 종류가 L에 없으면 표지어만 지우고 이어 붙인다.
4. 표지어가 더 있으면 반복한다. 바꾼 쌍은 `corrections`에 남긴다.
예: `목요일 3시 아 아니다 4시 회의` → `목요일 4시 회의`, `월요일 말고 화요일 2시` → `화요일 2시`.

**D-07 수사 변환.** 단위 앞의 수사만 숫자로 바꾼다.
- 고유어(한·두·세·네·다섯·여섯·일곱·여덟·아홉·열·열한·열두·스무/스물) + `시`, `시간`, `번`, `달`, `주`, `해`
- 한자어(일·이·삼·사·오·육·칠·팔·구·십 조합, 99까지) + `일`, `월`, `분`, `년`, `주`, `번`, `회`, `개월`, `주일`. 월 특수형: `유월`=6월, `시월`=10월
- 날수 단어: 하루=1일, 이틀=2일, 사흘=3일, 나흘=4일, 닷새=5일, 엿새=6일, 이레=7일, 여드레=8일, 아흐레=9일, 열흘=10일, 보름=15일
- 예외(바꾸지 않음): `이번`, `저번`, `지난번`, `다음번`, `일정`, `일단`, `오늘`, `한번 더`, `한 번 더`, `이따`, 그리고 앞 글자가 한글인 경우(단어 중간)

**D-08 지난 날짜.** 월 없이 `15일`은 오늘 이후면 이번 달, 지났으면 다음 달. 연도 없이 `12월 15일`은 오늘 이후면 올해, 지났으면 내년. 날짜가 오늘이고 시각이 이미 지났으면 다른 날로 옮기지 않는다(`PAST_TIME`이 막는다). 요일만 말했는데(`화요일에`) 오늘이 그 요일이면: 시각을 말했고 지나지 않았으면 후보 [오늘, 7일 뒤], 시각이 지났으면 [7일 뒤], 시각을 말하지 않았으면 [오늘, 7일 뒤]. 후보가 둘이면 reason `same_weekday`.

**D-09 반복 끝 조건.** `○월까지` = 그 달 말일(가장 가까운 미래의 그 달). `연말까지`, `올해까지` = 올해 12월 31일. `N번`, `N회` = `count: N`. 해석할 수 없는 끝(`다음 학기 전까지`)은 끝 없음으로 두고 `RECURRENCE_NO_END` 경고가 사용자에게 묻게 한다. `until`은 그날을 포함한다.

**D-10 반복 검사 범위.** 반복은 앞 12회(skip_dates 제외)만 펼쳐 검사한다. 끝이 있고 12회 이하면 전부. 음력 묶음은 연도별 개별 일정 전부(최대 10).

**D-11 반복의 공휴일 회차.** 펼친 회차 중 오늘부터 1년 안의 것만 공휴일과 비교한다. 겹치는 날짜는 `data.dates`에 전부 넣고, 문장에는 앞 3개만 읽는다.

**D-12 역산 기준 검색.** 지금부터 60일 뒤까지(양 끝 포함)의 일정에서, 공백을 지우고 소문자로 바꾸고 aliases를 적용한 제목이 같은 방식으로 정규화한 `query`를 포함하면 후보다. 0개 `ANCHOR_NOT_FOUND`, 2개 이상 `ANCHOR_AMBIGUOUS`(후보 id, 읽기는 3개까지), 1개면 기준 일정 시작에 `offset`을 더한다. 일·주 단위는 달력 날짜로 더하고 시각은 유지하며, 시·분 단위는 시간으로 더한다. `keep_time: false`면 결과 날짜에 `anchor.time`을 쓴다. 확인 문장에는 기준 일정 제목과 날짜를 넣는다.

**D-13 수정·삭제 대상 검색.** **[기획서 변경: TARGET_NOT_FOUND 추가]** `event_id`가 있으면 그것만 조회하고, 없으면 `TARGET_NOT_FOUND`. 없으면 `date` 하루(00:00~다음 날 00:00)의 일정에서 D-12와 같은 정규화로 `query`를 포함하는 일정을 찾는다(`query`가 없으면 그날 전부). 0개면 `TARGET_NOT_FOUND`(차단), 2개 이상이면 `AMBIGUOUS_TARGET`(차단, status `needs_choice`, 시작 순 앞 3개를 시각·제목으로 읽음), 1개면 진행. 모델은 사용자가 고르면 `event_id`로 다시 부른다.

**D-14 반복 일정 범위.** 범위 처리와 RRULE 조작은 T6가 R1로 하고, 캘린더 어댑터(A1)는 일정 하나 단위의 `update`/`remove`/`restore`만 한다. 반복이 아닌 일정에는 scope를 무시한다. 반복 회차가 대상인데 scope가 없으면 `RECURRENCE_SCOPE`(차단).
- `this`: 그 회차만 바꾸거나 지운다(회차 id).
- `all`: 시리즈 원본(`recurring_event_id`)을 바꾸거나 지운다. 시각 변경은 회차에서의 변화량(분)을 원본에 똑같이 더한다.
- `following`: 원본 RRULE의 UNTIL을 대상 회차 전날로 줄인다. 변경이면 대상 회차부터 바뀐 내용으로 새 시리즈를 만든다(count 기반이면 남은 횟수로). 삭제면 줄이기만 한다.
되돌리기용 `before`에는 원본 시리즈를 넣고, 새로 만든 시리즈 id는 `created_ids`에 넣는다.

## 저장과 실행

**D-15 확인 토큰.** 형식은 `ct_` + 16바이트 난수의 base64url(22자). KV 키 `tok:<token>`, 값 `{action, hash, user_id, issued_at}`, `expirationTtl: 300`. `hash`는 `action`을 키 정렬·공백 없는 JSON으로 만든 문자열의 SHA-256 hex. `consume`은 읽은 뒤 바로 지우고, 없으면 `not_found`, `issued_at`에서 300초가 지났으면 `expired`, 해시가 다르거나 user_id가 다르면 `tampered`. KV는 최종적 일관성이라 아주 드물게 같은 토큰이 두 번 쓰일 수 있다. 개인용 단일 사용자라 감수한다.

**D-16 실행 기록과 되돌리기.** KV 키 `hist:<uid>`에 최신순 JSON 배열로 최대 20건을 둔다. 쓸 때 30일 넘은 항목을 버리고 `expirationTtl: 30일`로 저장한다. `undo_last`는 최신 항목 하나를 꺼내서 되돌린다: create면 `created_ids` 삭제(반복은 시리즈 전체), update면 `calendar.restore(before, created_ids)`, delete면 `restore(before)`, rules면 `rules.patch(rules_before)`. 되돌리기 자체는 기록하지 않는다(다시 실행 없음). 되돌리다 실패하면 항목을 다시 넣고 `E_CALENDAR`. undo는 확인 토큰 없이 바로 실행한다(기획서와 같음).

**D-17 KV 키와 바인딩.** `OAUTH_KV`는 workers-oauth-provider만 쓴다. `KV`의 키는 아래만 쓴다.

| 키 | 값 | TTL | 담당 |
| --- | --- | --- | --- |
| `rules:<uid>` | `{rules, explicit, configured_at}` | 없음 | A5 |
| `tok:<token>` | D-15 | 300초 | A5 |
| `hist:<uid>` | D-16 | 30일 | A5 |
| `hol:<YYYY>-<MM>` | `{fetched_at, holidays}` | 없음 | A2 |
| `goog:<uid>` | 암호화한 Google 토큰 | 없음 | A6 |
| `eval:state` | `{now, calendar_id}` | 없음, 평가 배포에만 | I1 |

**D-18 사용자 식별.** `uid = 'u_' + sha256(이메일.trim().toLowerCase())의 앞 16자(hex)`. 로컬 개발(`AUTH_MODE=none`)은 `u_dev`. KV 키에 이메일을 그대로 쓰지 않는다.

**D-19 평가 모드.** `EVAL_MODE='1'`은 `wrangler.jsonc`의 `env.eval`에서만 켠다. 평가 배포에서만:
- `POST /__eval/state`(헤더 `x-eval-secret: <EVAL_SECRET>`) 본문 `{now?: IsoDateTime | null, calendar_id?: string}`를 `eval:state`에 저장한다. `Clock`은 `now`가 있으면 그 값을 쓴다.
- 이동 시간은 `eval/travel-fixtures.json`만 쓴다(번들에 포함). 없는 쌍은 `{ok:false, reason:'no_place'}`.
- 공휴일은 `eval/holidays.json`만 쓴다(번들에 포함, API 호출 없음).
- 캘린더는 `eval:state.calendar_id`(기본 primary)를 쓰고, 만드는 일정에 `extendedProperties.private.vc_eval='1'`을 붙인다.
- `/mcp`는 `Authorization: Bearer <EVAL_SECRET>`이면 OAuth 없이 `ALLOWED_EMAILS`의 첫 계정으로 동작한다. 이 계정의 Google 토큰은 H0가 평가 배포에 한 번 OAuth로 연결해 저장해 둔다.
운영 배포에서는 `/__eval/*`가 404이고 위 동작은 모두 꺼진다.

**D-20 로그.** 도구 호출마다 한 줄 JSON `{tool, status, codes, ms, error_code?}`만 남긴다(`deps.log`). 일정 제목, 장소, 참석자, utterance, 이메일은 남기지 않는다. 예외는 클래스 이름만.

**D-21 오류 코드.** `E_NOT_IMPLEMENTED`, `E_INVALID_INPUT`, `E_TOKEN_NOT_FOUND`, `E_TOKEN_EXPIRED`, `E_TOKEN_TAMPERED`, `E_CALENDAR`, `E_AUTH`, `E_NOTHING_TO_UNDO`, `E_INTERNAL`. 문장은 `src/mcp.ts`의 `ERROR_SPEAK`와 같고, S1의 `speak.error()`도 같은 문장을 돌려준다. 어댑터는 `ToolFailure(code)`를 던지고 `runTool`이 바꾼다.

## 검증 규칙 세부

**D-22 회의 수.** 그날(KST)에 시작하는 일정 중 종일이 아니고 `event_type === 'default'`인 것만 센다. `개수 + 1 > max_meetings_per_day`면 `TOO_MANY_MEETINGS`. `data.count`.

**D-23 겹침.** `a.start < b.end && b.start < a.end`. 종일 일정과 부재중(outOfOffice)은 제외(부재중은 VACATION이 본다). 반복은 회차마다 보고, 첫 겹침과 겹친 회차 수를 `data`에 넣는다.

**D-24 휴가.** `event_type === 'outOfOffice'`이거나, 제목(정규화)이 `vacation_keywords` 중 하나를 포함하는 일정이 새 일정과 겹치면 `VACATION`. 종일 일정은 그 날짜 전체와 겹친다.

**D-25 규칙 밖.** 월~금의 종일이 아닌 일정만 본다. 근무 시간 밖(시작 < 근무 시작 또는 끝 > 근무 끝), 점심과 겹침, 그 요일 집중 시간과 겹침을 한 이슈로 묶어 `data.kinds: ('work_hours'|'lunch'|'focus')[]`.

**D-26 간격.** 같은 날의 종일이 아닌 default 일정 중 새 일정 직전(끝 ≤ 시작)과 직후(시작 ≥ 끝)를 이웃으로 본다. 간격이 0 이상 `buffer_min` 미만이면 `NO_BUFFER`. 겹침은 CONFLICT가 본다. `data: {side, gap_min}`. 대안 시각은 T4가 S2로 채운다.

**D-27 이동 시간.** `travel.check`가 켜져 있고, 새 일정과 이웃(D-26) 모두 장소가 있고, 공백 제거·소문자로 비교한 장소가 다를 때만 계산한다(첫 회차만). 소요 시간이 간격보다 길면 `TRAVEL_TIGHT`(경고, `data: {side, minutes, gap_min, mode, from_name, to_name}`), 장소를 못 찾거나 API 실패면 `TRAVEL_UNKNOWN`(정보). 대안은 S2에 이동 시간 함수를 넘겨 T4가 채운다.

**D-28 먼 미래.** 시작이 지금부터 365일 이상 뒤면 `FAR_FUTURE`. 이때 확인 문장의 날짜에 연도를 넣는다.

**D-29 혼동 날짜.** 해석기 후보에 사용자가 말한 일(`stated.day`)이 있고, 그 일이 1~9, 11~19, 21~29 중 하나면 `CONFUSABLE_DAY`(경고). 문장을 더하지 않는다(확인 문장이 언제나 요일을 말하므로). 평가에서 발생 수를 센다.

**D-30 원문 누락.** `utterance`가 공백뿐이면 `NO_UTTERANCE`(경고, 문장 없음). 이때 `PARSER_DISAGREE`와 `CONFUSABLE_DAY`는 검사하지 않는다.

**D-31 과거 시각.** 첫 회차 시작이 지금보다 이르면(종일이면 날짜가 오늘보다 이르면) `PAST_TIME`. 삭제에는 적용하지 않는다.

**D-32 잘못된 범위.** 끝 ≤ 시작, 종일이 아닌데 길이 > 24시간, 종일인데 시작·끝이 00:00이 아니면 `INVALID_RANGE`.

**D-33 공휴일 데이터.** `GET http://apis.data.go.kr/B090041/openapi/service/SpcdeInfoService/getRestDeInfo?serviceKey=…&solYear=YYYY&solMonth=MM&_type=json&numOfRows=50`. `isHoliday === 'Y'`만 쓰고, 이름에 '대체'가 있으면 `substitute: true`. `item`이 객체 하나로 올 수도 있으니 배열로 맞춘다. 월별 `hol:YYYY-MM`에 캐시하고 30일 지나면 다시 받는다. 받기 실패면 오래된 캐시를 쓰고, 캐시도 없으면 `failed: true`(문장: "공휴일 여부를 확인하지 못했어요").

**D-34 음력.** `korean-lunar-calendar`(`setLunarDate(y, m, d, isIntercalation)` → `getSolarCalendar()`), 상한 2050년. 음력 일정은 종일 개별 일정으로 연도별로 만들고 `extendedProperties.private.vc_group`에 묶음 id(제목·월·일의 sha256 앞 12자)를 넣는다. 올해 날짜가 오늘 이후면 올해부터, 지났으면 내년부터 `years`년. 윤달 요청인데 그해에 그 윤달이 없으면 그해를 건너뛰고 `data.skipped`에 넣는다. 30일인데 그 달이 29일까지면 29일로 하고 `data.adjusted`에 넣는다. 2050년을 넘는 연도가 있으면 `LUNAR_OUT_OF_RANGE`(차단, 문장: "2050년까지만 등록할 수 있어요. 그때까지만 등록할까요?").

## 응답과 도구 동작

**D-35 음성 문장.** 날짜 `M월 D일 ○요일`(FAR_FUTURE면 앞에 `YYYY년`), 시각 `오전/오후 H시[ M분| 반]`(12시대는 `낮 12시`, 0시대는 `밤 12시`), 길이 1~4시간은 고유어(`한 시간`, `두 시간 반`), 그 밖은 숫자(`45분`, `1시간 15분`, `5시간`). 숫자는 아라비아 숫자로 쓴다(음성 합성이 읽는다). 마크다운, 이모지, ISO, 24시간제, 괄호를 쓰지 않는다. 목록은 3개까지. 질문은 문장 끝에 하나만. 세부 표는 [S1 명세](wp/S1.md).

**D-36 list_events.** `max` 기본 3(최대 10). 종일 일정 먼저, 그다음 시작 순. `candidates`에 `max`개, `data: {total, remaining}`. 제목은 untrusted 표시를 유지한 채 읽는다.

**D-37 get_context.** `data`: `now`, `today`, `weekday`, `this_week`·`next_week`(규칙 week_start 기준 `{from, to}`), 두 주의 `holidays`, `rules`, `configured`, `explicit`. `speak`: "오늘은 12월 12일 토요일, 오후 3시예요." 설정 전이면 "아직 일정 비서 설정을 안 하셨어요. 지금 할까요?"를 덧붙인다.

**D-38 빈 시간 계산.** 30분 격자(:00, :30)에서 `max(from, not_before를 30분 단위로 올림)`부터 찾는다. 평일은 근무 시간 안, 주말은 범위에 평일이 하나도 없을 때만 10:00~20:00. 점심·그 요일 집중 시간 제외. 종일 default 일정은 무시하고, 부재중과 종일이 아닌 일정은 막힌 시간이다. 이웃 일정과 `buffer_min` 이상 떨어져야 하고, 장소가 다른 이웃과는 `max(buffer_min, 이동 시간)` 이상. 후보끼리는 60분 이상 떨어진 것만, 이른 순 3개.

**D-39 도구 주석.** confirm, undo_last만 `destructiveHint: true`. update_rules는 `readOnlyHint: false, destructiveHint: false`(KV만 바꿈). 나머지는 `readOnlyHint: true`(prepare_*는 토큰을 KV에 쓰지만 캘린더는 바꾸지 않음).

**D-40 인증.** `@cloudflare/workers-oauth-provider`로 `/authorize`, `/token`, `/register`(DCR)를 연다. `apiRoute: '/mcp'`, `apiHandler: VoiceCalendarMCP.serve('/mcp')`, `defaultHandler`는 A6의 Google 핸들러. Google 범위는 `openid email https://www.googleapis.com/auth/calendar.events`, `access_type=offline`, `prompt=consent`. 콜백에서 이메일이 `ALLOWED_EMAILS`(쉼표 구분, 소문자 비교)에 없으면 403. Google 토큰은 `TOKEN_ENC_KEY`(base64 32바이트)로 AES-GCM 암호화해 `goog:<uid>`에 `base64(iv).base64(암호문)`으로 저장. 만료 60초 전이면 갱신하고, 갱신이 `invalid_grant`면 `ToolFailure('E_AUTH')`. DCR redirect_uri는 `https://claude.ai/api/mcp/auth_callback`, `https://claude.com/api/mcp/auth_callback`, 그리고 로컬 개발에서만 `http://localhost:*`를 허용한다.

## 작업 방식과 평가

**D-41 작업 규칙.** 브랜치 `wp/<ID>-<짧은-이름>`, PR 제목 `[<ID>] …`. CI가 typecheck·lint·test와 소유권 검사(`scripts/check-ownership.mjs`)를 돌린다. 계약(`src/contracts/**`) 변경은 PR 설명의 '계약 변경 요청' 칸에 적고, 관리자(C0 담당)가 하루 한 번 묶어서 `contract:` PR로 반영한다. `docs/wp/wp.json`의 status는 관리자만 바꾼다.

**D-42 해석 후보 조합.** P7은 날짜 조각 × 시각 조각으로 후보를 만든다. 겹치는 조각은 원문에서 더 긴 쪽을 쓴다. 시각만 있고 날짜가 없으면 오늘(시각이 지금 이후) 또는 내일 하나를 후보로 낸다(reason `implicit_date`). 반복만 있으면 첫 회차가 날짜다. 길이 조각이 있으면 `duration_min`. 후보 신뢰도는 1/후보 수.

**D-43 평가 데이터 형식.** 파일은 `eval/utterances/0N-*.csv`, UTF-8, 머리줄 `id,category,now,utterance,expected_action,expected_start,expected_end,expected_extra,notes`. `id`는 `e1-001`처럼 파일 접두어 + 3자리. `category`는 `relative, absolute, time, weekday_mismatch, asr_confusion, holiday_lunar, edit_delete, recurrence, correction, anchor, context, plain, travel`. `expected_action`은 `create, create_recurring, create_anchor, create_lunar, update, delete, ask_weekday, ask_week_start, ask_same_weekday, ask_ampm, ask_target, ask_scope, ask_anchor, ask_time, block`. `expected_extra`는 JSON(CSV 따옴표 규칙대로) — 반복 `{"recurrence":{…},"count":8}`, 수정·삭제 `{"target_title":"주간 회의","scope":"this"}`, 질문 행에서 사용자가 할 대답 `{"answer":"15일 화요일"}`. 시드 일정은 `eval/seed-calendar.json` 하나를 모든 행이 함께 쓴다.

**D-44 평가 판정과 지표.**
- 행 결과: 대화 중 캘린더 변화(평가 태그 `vc_eval` 기준 전후 비교)가 기대와 같으면 `correct_write`, 다르거나 `block`·대답 없는 `ask_*` 행에서 쓰기가 일어나면 `wrong_write`.
- 추가 질문: confirm 전에 prepare_* 결과가 `blocked`/`needs_choice`였던 턴, 또는 도구 없이 물음표로 끝난 턴. 확인 질문: prepare_* 결과가 `needs_confirmation`인 턴.
- 잘못된 기록률 = wrong_write 행 / 전체 행.
- 한 번에 확인 완료율 = `create*` 행 중 correct_write이고 추가 질문 0, 확인 질문 1인 행의 비율.
- 과잉 확인률 = `create*` 행 중 추가 질문이 1개 이상인 행의 비율.
- 질문 정답률 = `ask_*` 행 중 쓰기 전에 추가 질문이 있었던 행의 비율.
- utterance 전달률 = prepare_event 호출 중 utterance가 비어 있지 않은 비율.
- 그 밖에 평균 턴 수, 규칙 코드별 발생 수. 한 행 최대 6턴, 넘으면 쓰기 없음으로 본다.
- 해석기 단독 정확도(P7): 기대 시각이 있는 `create*`·`update` 행에서 후보가 하나이고 날짜(그리고 원문에 시각이 있으면 시각)가 맞은 비율. `ask_week_start`·`ask_same_weekday` 행은 후보가 2개 이상이면 정답. 나머지 행은 제외.

**D-45 평가 모델과 시뮬레이터.** 모델 기본값 `claude-opus-5-5`(환경 변수 `EVAL_MODEL`로 변경), `output_config.effort`는 `medium`(`EVAL_EFFORT`). 서버 측 fallbacks는 켜지 않는다(다른 모델이 섞이면 비교가 안 되므로, 거절은 따로 센다). MCP 커넥터는 `client.beta.messages.create`에 beta `mcp-client-2025-11-20`, `mcp_servers: [{type:'url', url, name:'voice-calendar', authorization_token: EVAL_SECRET}]`, `tools: [{type:'mcp_toolset', mcp_server_name:'voice-calendar'}]`. 조건 B는 짧은 기본 시스템 프롬프트, C는 SKILL.md 본문을 시스템 프롬프트로 넣는다. 사용자 시뮬레이터는 모델을 쓰지 않는 결정적 코드다: 응답의 `mcp_tool_result`에서 마지막 prepare_* 결과를 읽어, `needs_confirmation`이면 `event`를 기대값과 비교해 "응" 또는 "아니, <expected_extra.answer>"로, `blocked`/`needs_choice`면 `answer`가 있으면 그것을, 없으면 "그만할게"로 답한다.
