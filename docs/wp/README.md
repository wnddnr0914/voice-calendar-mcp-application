# 작업 단위(WP) 목록

작업 단위는 40개다(AI 38개, 사람 2개). 각 WP는 에이전트 하나가 PR 하나로 끝낼 수 있는 크기이고, 수정할 수 있는 경로가 다른 WP와 겹치지 않는다. 기계가 읽는 원본은 [wp.json](wp.json)이고, 이 표는 그것에서 만들었다.

- 지금 시작할 수 있는 WP: `npm run wp:ready`
- 에이전트에게 줄 작업 카드: `npm run wp:show -- <ID>`
- GitHub 이슈로 만들기: `GITHUB_TOKEN=… npm run issues:create -- <owner/repo> --apply`

## 의존 관계

웨이브 1의 모든 WP는 C0만 기다린다(그림에서는 생략). 화살표는 "선행 → 후행"이다.

```mermaid
flowchart LR
  subgraph W0["웨이브 0 · 기반"]
    C0["C0 저장소 골격과 공통 계약"]
    X0["X0 0주차 확인용 ping 서버"]
    H0["H0 사람 작업: 키 발급과 0주차 확인"]
  end
  subgraph W1["웨이브 1 · 독립 모듈"]
    P1["P1 해석기: 정규화기(수사 변환·정정)"]
    P2["P2 해석기: 시각 추출기"]
    P3["P3 해석기: 상대 날짜 추출기"]
    P4["P4 해석기: 절대 날짜·서수·기간 추출기"]
    P5["P5 해석기: 반복·끝 조건 추출기"]
    P6["P6 해석기: 역산·명절·음력 추출기"]
    R1["R1 반복 변환기"]
    S1["S1 음성 문장 생성기"]
    S2["S2 빈 시간 계산기"]
    V1["V1 검증 규칙: 날짜·해석 8개"]
    V2["V2 검증 규칙: 대상·반복·음력 8개"]
    V3["V3 검증 규칙: 일정 맥락·이동 8개"]
    A1["A1 Google Calendar 래퍼"]
    A2["A2 공휴일"]
    A3["A3 음력 변환"]
    A4["A4 이동 시간"]
    A5["A5 저장소: 확인 토큰·실행 기록·규칙"]
    A6["A6 인증: OAuth 제공자 + Google OAuth"]
    F1["F1 테스트 더블과 포트 계약 테스트"]
    K1["K1 Skill·플러그인·도구 설명"]
    E1["E1 평가 발화 95개: 상대·절대·시각"]
    E2["E2 평가 발화 75개: 불일치·혼동·명절·정정"]
    E3["E3 평가 발화 70개와 시드·고정값"]
    E4["E4 기준선 서버(조건 A)"]
    E5["E5 평가 러너·시뮬레이터·집계"]
  end
  subgraph W2["웨이브 2 · 조립"]
    P7["P7 해석기 조합과 240문장 표 테스트"]
    T1["T1 도구: get_context·update_rules·convert_lunar"]
    T2["T2 도구: list_events·find_free_time"]
    T3["T3 검증 컨텍스트 조립기"]
    T4["T4 도구: prepare_event"]
    T5["T5 도구: prepare_update·prepare_delete"]
    T6["T6 도구: confirm·undo_last"]
  end
  subgraph W3["웨이브 3 · 통합"]
    I1["I1 서버 조립"]
    I2["I2 통합 테스트"]
    I3["I3 배포와 커넥터 연결"]
  end
  subgraph W4["웨이브 4 · 평가"]
    E6["E6 평가 실행과 리포트"]
    H1["H1 사람 작업: 실제 음성 30개"]
  end
  X0 --> H0
  P1 --> P7
  P2 --> P7
  P3 --> P7
  P4 --> P7
  P5 --> P7
  P6 --> P7
  A2 --> T1
  A3 --> T1
  A5 --> T1
  S1 --> T1
  F1 --> T1
  A1 --> T2
  A4 --> T2
  S1 --> T2
  S2 --> T2
  F1 --> T2
  A1 --> T3
  A2 --> T3
  A4 --> T3
  R1 --> T3
  F1 --> T3
  T3 --> T4
  V1 --> T4
  V2 --> T4
  V3 --> T4
  A5 --> T4
  S1 --> T4
  S2 --> T4
  R1 --> T4
  F1 --> T4
  T3 --> T5
  V1 --> T5
  V2 --> T5
  V3 --> T5
  A5 --> T5
  S1 --> T5
  F1 --> T5
  A1 --> T6
  A5 --> T6
  S1 --> T6
  F1 --> T6
  R1 --> T6
  T1 --> I1
  T2 --> I1
  T3 --> I1
  T4 --> I1
  T5 --> I1
  T6 --> I1
  A6 --> I1
  K1 --> I1
  I1 --> I2
  H0 --> I2
  I1 --> I3
  H0 --> I3
  I2 --> E6
  I3 --> E6
  E1 --> E6
  E2 --> E6
  E3 --> E6
  E4 --> E6
  E5 --> E6
  I3 --> H1
```

## 웨이브 0 · 기반

| ID | 작업 | 담당 | 크기 | 선행 | 관문 | 상태 |
| --- | --- | --- | --- | --- | --- | --- |
| [C0](C0.md) | 저장소 골격과 공통 계약 | AI | M | 없음 |  | done |
| [X0](X0.md) | 0주차 확인용 ping 서버 | AI | S | 없음 |  | todo |
| [H0](H0.md) | 사람 작업: 키 발급과 0주차 확인 | 사람 | M | X0 | 음성 호출 확인 | todo |

## 웨이브 1 · 독립 모듈

| ID | 작업 | 담당 | 크기 | 선행 | 관문 | 상태 |
| --- | --- | --- | --- | --- | --- | --- |
| [P1](P1.md) | 해석기: 정규화기(수사 변환·정정) | AI | M | C0 |  | todo |
| [P2](P2.md) | 해석기: 시각 추출기 | AI | S | C0 |  | todo |
| [P3](P3.md) | 해석기: 상대 날짜 추출기 | AI | S | C0 |  | todo |
| [P4](P4.md) | 해석기: 절대 날짜·서수·기간 추출기 | AI | S | C0 |  | todo |
| [P5](P5.md) | 해석기: 반복·끝 조건 추출기 | AI | S | C0 |  | todo |
| [P6](P6.md) | 해석기: 역산·명절·음력 추출기 | AI | S | C0 |  | todo |
| [R1](R1.md) | 반복 변환기 | AI | M | C0 |  | todo |
| [S1](S1.md) | 음성 문장 생성기 | AI | M | C0 |  | todo |
| [S2](S2.md) | 빈 시간 계산기 | AI | S | C0 |  | todo |
| [V1](V1.md) | 검증 규칙: 날짜·해석 8개 | AI | M | C0 |  | todo |
| [V2](V2.md) | 검증 규칙: 대상·반복·음력 8개 | AI | S | C0 |  | todo |
| [V3](V3.md) | 검증 규칙: 일정 맥락·이동 8개 | AI | M | C0 |  | todo |
| [A1](A1.md) | Google Calendar 래퍼 | AI | L | C0 |  | todo |
| [A2](A2.md) | 공휴일 | AI | S | C0 |  | todo |
| [A3](A3.md) | 음력 변환 | AI | S | C0 |  | todo |
| [A4](A4.md) | 이동 시간 | AI | M | C0 |  | todo |
| [A5](A5.md) | 저장소: 확인 토큰·실행 기록·규칙 | AI | M | C0 |  | todo |
| [A6](A6.md) | 인증: OAuth 제공자 + Google OAuth | AI | L | C0 |  | todo |
| [F1](F1.md) | 테스트 더블과 포트 계약 테스트 | AI | M | C0 |  | todo |
| [K1](K1.md) | Skill·플러그인·도구 설명 | AI | S | C0 |  | todo |
| [E1](E1.md) | 평가 발화 95개: 상대·절대·시각 | AI | M | C0 |  | todo |
| [E2](E2.md) | 평가 발화 75개: 불일치·혼동·명절·정정 | AI | M | C0 |  | todo |
| [E3](E3.md) | 평가 발화 70개와 시드·고정값 | AI | M | C0 |  | todo |
| [E4](E4.md) | 기준선 서버(조건 A) | AI | S | C0 |  | todo |
| [E5](E5.md) | 평가 러너·시뮬레이터·집계 | AI | L | C0 |  | todo |

## 웨이브 2 · 조립

| ID | 작업 | 담당 | 크기 | 선행 | 관문 | 상태 |
| --- | --- | --- | --- | --- | --- | --- |
| [P7](P7.md) | 해석기 조합과 240문장 표 테스트 | AI | M | P1, P2, P3, P4, P5, P6 (측정·번들: E1, E2, E3) | 해석 정확도 95% | todo |
| [T1](T1.md) | 도구: get_context·update_rules·convert_lunar | AI | S | A2, A3, A5, S1, F1 |  | todo |
| [T2](T2.md) | 도구: list_events·find_free_time | AI | S | A1, A4, S1, S2, F1 |  | todo |
| [T3](T3.md) | 검증 컨텍스트 조립기 | AI | M | A1, A2, A4, R1, F1 |  | todo |
| [T4](T4.md) | 도구: prepare_event | AI | L | T3, V1, V2, V3, A5, S1, S2, R1, F1 |  | todo |
| [T5](T5.md) | 도구: prepare_update·prepare_delete | AI | M | T3, V1, V2, V3, A5, S1, F1 |  | todo |
| [T6](T6.md) | 도구: confirm·undo_last | AI | M | A1, A5, S1, F1, R1 |  | todo |

## 웨이브 3 · 통합

| ID | 작업 | 담당 | 크기 | 선행 | 관문 | 상태 |
| --- | --- | --- | --- | --- | --- | --- |
| [I1](I1.md) | 서버 조립 | AI | M | T1, T2, T3, T4, T5, T6, A6, K1 (측정·번들: E3) |  | todo |
| [I2](I2.md) | 통합 테스트 | AI | M | I1, H0 |  | todo |
| [I3](I3.md) | 배포와 커넥터 연결 | AI | S | I1, H0 | 음성 첫 등록 | todo |

## 웨이브 4 · 평가

| ID | 작업 | 담당 | 크기 | 선행 | 관문 | 상태 |
| --- | --- | --- | --- | --- | --- | --- |
| [E6](E6.md) | 평가 실행과 리포트 | AI | M | I2, I3, E1, E2, E3, E4, E5 | 평가 리포트 | todo |
| [H1](H1.md) | 사람 작업: 실제 음성 30개 | 사람 | S | I3 |  | todo |

크기: S는 반나절, M은 하루, L은 이틀 안팎의 에이전트 작업량을 뜻한다(대략).
