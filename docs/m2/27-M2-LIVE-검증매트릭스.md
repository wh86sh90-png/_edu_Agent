# M2 LIVE 검증 매트릭스

- 작성: 2026-12-31 (KST)
- 갱신: 2027-01-01 (KST) — MacBook LIVE L1 1차 FAIL·2차 PASS 기록 및 LIVE L2 준비
- 환경: Linux Cloud VM과 사용자 MacBook. 결과는 환경별로 구분한다.
- 결과 표기: PASS, FAIL, BLOCKED, NOT TESTED
- MacBook MOCK 검증 기준 커밋: `fa6840221c3ab70b8dc294ce04982da300a15a92`
- MacBook MOCK·LIVE 결과는 사용자가 보고한 사실이다. 에이전트가 MacBook에서 다시 실행한 결과가 아니다.
- 이 문서와 이후 보완 커밋은 그 결과를 기록한다. 문서 커밋 자체를 MacBook 재실측으로 쓰지 않는다.
- 실제 기관 접속, 실제 로그인, 실제 수강 신청: BLOCKED
- LIVE L2 실측: 코드 게이트는 열었으나 별도 승인 전이며 실행하지 않았다.
- LIVE L3~L16: 코드가 거부한다.

## Linux Cloud VM

닫힌 게이트 MOCK과 로컬 모의 응답만 확인한다. 실제 OpenAI 호출은 0회다.

| ID | 시험 | 결과 | 근거 |
| --- | --- | --- | --- |
| M2-LIVE-LNX-MOCK-L1 | 닫힌 게이트 MOCK L1 | PASS | 사용자 스크립트 MOCK L1. 유료 요청 0, 비용 0 |
| M2-LIVE-LNX-MOCK-L2 | 닫힌 게이트 MOCK L2 | PASS | 사용자 스크립트 MOCK L2. 유료 요청 0, 비용 0 |
| M2-LIVE-LNX-MOCK-L3 | 닫힌 게이트 MOCK L3 | PASS | 사용자 스크립트 MOCK L3. 유료 요청 0, 비용 0 |
| M2-LIVE-LNX-MOCK-L4 | 닫힌 게이트 MOCK L4 | PASS | 사용자 스크립트 MOCK L4. 유료 요청 0, 비용 0 |
| M2-LIVE-LNX-SETTLE | 로컬 모의 응답 정산 L1 | PASS | `scripts/m2-live-script-check.mjs`. `127.0.0.1` 모의 서버만 사용. 실제 OpenAI 호출 0 |
| M2-LIVE-LNX-SETTLE-L2 | 로컬 모의 응답 정산 L2 | PASS | 같은 스크립트. L1 PASS 기록 후 모의 응답 L2. 실제 OpenAI 호출 0. MacBook LIVE L2 실측이 아님 |
| M2-LIVE-LNX-LIVE-REFUSE | 리눅스 LIVE 거부 | PASS | `--live` 는 MacBook 제한으로 호출 전에 거부. L2 LIVE도 리눅스에서 거부 |
| M2-LIVE-L1 | LIVE L1 | NOT TESTED | Linux에서는 LIVE를 실행하지 않음. MacBook 사용자 보고와 구분 |
| M2-LIVE-L2 | LIVE L2 | NOT TESTED | Linux에서는 LIVE를 실행하지 않음. 코드는 MacBook·승인 후에만 연다 |
| M2-LIVE-L3 | LIVE L3 | NOT TESTED | 코드가 L3 LIVE를 거부 |
| M2-LIVE-L4 | LIVE L4 | NOT TESTED | 코드가 L4 LIVE를 거부 |
| M2-LIVE-INST | 실제 기관 접속 | BLOCKED | `edu.cbe.go.kr`, `learning.neti.go.kr` 를 열지 않음 |
| M2-LIVE-ENROLL | 실제 수강 신청 | BLOCKED | 신청 기능은 닫혀 있음 |

## 사용자 MacBook

| ID | 시험 | 결과 | 근거 |
| --- | --- | --- | --- |
| M2-LIVE-MAC-MOCK-L1 | MOCK L1 | PASS | 사용자 보고. 기준 커밋 `fa6840221c3ab70b8dc294ce04982da300a15a92`. 실제 API 호출 0, 비용 0 |
| M2-LIVE-MAC-MOCK-L2 | MOCK L2 | PASS | 사용자 보고. 같은 기준 커밋. 실제 API 호출 0, 비용 0 |
| M2-LIVE-MAC-MOCK-L3 | MOCK L3 | PASS | 사용자 보고. 같은 기준 커밋. 실제 API 호출 0, 비용 0 |
| M2-LIVE-MAC-MOCK-L4 | MOCK L4 | PASS | 사용자 보고. 같은 기준 커밋. 실제 API 호출 0, 비용 0 |
| M2-LIVE-MAC-L1-1 | LIVE L1 1차 | FAIL | 사용자 MacBook 1차 실측(커밋 `32a84b63fa9f7366e15c513c1ddc5fe075770882`). API 호출 2회·`read_own_status` 1회, 입력 421·출력 16. 정산 $0.000675, 미정산 예약 $0.000624. 2차 모델 호출에서 `providerState`/`call_id` 누락으로 분류되지 않은 오류. PASS 아님 |
| M2-LIVE-MAC-L1 | LIVE L1 2차 | PASS | 사용자 MacBook 2차 실측(측정 커밋 `0bed938adc170ee73862193069967cb6155a2e3a`). 실제 API 호출 2, 모델 호출 2, 도구 호출 1, `read_own_status` 실행. 입력 944·출력 106. 이번 실행 비용 $0.000149. API 오류 없음. Electron 종료, 게이트 잠금, M1 예산 불변, M2 예산 누적, 보고서 일치 확인. M2 누적 4회, 예산 반영액 $0.000824. 정산 비용 $0.000200, 기존 미정산 예약 1건 $0.000624 유지. 신규 미정산 예약 0 |
| M2-LIVE-MAC-L2 | LIVE L2 | NOT TESTED | L1 LIVE PASS 이후 준비만 함. 별도 승인 전이며 실행하지 않음. PASS로 기록하지 않음 |
| M2-LIVE-MAC-L3 | LIVE L3 | NOT TESTED | 코드가 L3 LIVE를 거부 |
| M2-LIVE-MAC-L4 | LIVE L4 | NOT TESTED | 코드가 L4 LIVE를 거부 |
| M2-LIVE-MAC-INST | 실제 기관 접속 | BLOCKED | 실제 연수기관을 열지 않음 |
| M2-LIVE-MAC-ENROLL | 실제 수강 신청 | BLOCKED | 실제 수강 신청을 하지 않음 |

MacBook MOCK L1~L4 PASS는 기준 커밋 `fa684022` 의 결과다. 이후 병합 전 보완 커밋은 그 MacBook MOCK을 다시 실행한 결과가 아니다. 이미 통과한 MacBook MOCK L1~L4는 재실행하지 않는다.

LIVE L1 1차 FAIL은 이력으로 남긴다. 2차 PASS가 1차 FAIL을 지우지 않는다.

## 실행 기록

- MacBook MOCK L1~L4: 사용자 보고 PASS. 기준 커밋 `fa6840221c3ab70b8dc294ce04982da300a15a92`. 실제 API 호출 0. 비용 0.
- MacBook LIVE L1 1차: 사용자 보고 FAIL(커밋 `32a84b63`). API 호출 2회, `read_own_status` 1회, 입력 421, 출력 16. 정산 $0.000675, 미정산 예약 $0.000624.
- MacBook LIVE L1 2차: 사용자 보고 PASS(커밋 `0bed938`). 실제 API 호출 2, 모델 호출 2, 도구 호출 1. 입력 944, 출력 106. 이번 실행 비용 $0.000149. M2 누적 4회, 예산 반영액 $0.000824. 정산 $0.000200, 기존 미정산 예약 1건 $0.000624 유지, 신규 미정산 0.
- M1 예산: 116회 / $0.013514 유지. 이 준비에서 초기화하지 않음.
- LIVE L2: NOT TESTED. 이번 준비에서 MacBook LIVE L2를 실행하지 않음.
- LIVE L3~L16: NOT TESTED. 코드가 거부.
- 실제 기관 접속: BLOCKED
- 실제 수강 신청: BLOCKED
- 이번 준비의 유료 OpenAI 호출: 0회
