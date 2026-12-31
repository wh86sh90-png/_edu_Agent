# M2 LIVE 검증 매트릭스

- 작성: 2026-12-31 (KST)
- 환경: Linux Cloud VM과 사용자 MacBook. 결과는 환경별로 구분한다.
- 결과 표기: PASS, FAIL, BLOCKED, NOT TESTED
- MacBook MOCK 검증 기준 커밋: `fa6840221c3ab70b8dc294ce04982da300a15a92`
- MacBook MOCK 결과는 사용자가 보고한 사실이다. 에이전트가 MacBook에서 다시 실행한 결과가 아니다.
- 이 문서와 이후 보완 커밋은 그 결과를 기록한다. 문서 커밋 자체를 MacBook 재실측으로 쓰지 않는다.
- 실제 기관 접속, 실제 로그인, 실제 수강 신청: BLOCKED
- LIVE 실측: 별도 승인 전이며 실행하지 않았다.

## Linux Cloud VM

닫힌 게이트 MOCK과 로컬 모의 응답만 확인한다. 실제 OpenAI 호출은 0회다.

| ID | 시험 | 결과 | 근거 |
| --- | --- | --- | --- |
| M2-LIVE-LNX-MOCK-L1 | 닫힌 게이트 MOCK L1 | PASS | 사용자 스크립트 MOCK L1. 유료 요청 0, 비용 0 |
| M2-LIVE-LNX-MOCK-L2 | 닫힌 게이트 MOCK L2 | PASS | 사용자 스크립트 MOCK L2. 유료 요청 0, 비용 0 |
| M2-LIVE-LNX-MOCK-L3 | 닫힌 게이트 MOCK L3 | PASS | 사용자 스크립트 MOCK L3. 유료 요청 0, 비용 0 |
| M2-LIVE-LNX-MOCK-L4 | 닫힌 게이트 MOCK L4 | PASS | 사용자 스크립트 MOCK L4. 유료 요청 0, 비용 0 |
| M2-LIVE-LNX-SETTLE | 로컬 모의 응답 정산 L1 | PASS | `scripts/m2-live-script-check.mjs`. `127.0.0.1` 모의 서버만 사용. 실제 OpenAI 호출 0 |
| M2-LIVE-LNX-LIVE-REFUSE | 리눅스 LIVE 거부 | PASS | `--live` 는 MacBook 제한으로 호출 전에 거부 |
| M2-LIVE-L1 | LIVE L1 | NOT TESTED | 별도 승인 전. 이번 준비에서 LIVE 명령을 실행하지 않음 |
| M2-LIVE-L2 | LIVE L2 | NOT TESTED | 이번 준비의 LIVE 대상이 아님. 코드가 L2 LIVE를 거부 |
| M2-LIVE-L3 | LIVE L3 | NOT TESTED | 이번 준비의 LIVE 대상이 아님. 코드가 L3 LIVE를 거부 |
| M2-LIVE-L4 | LIVE L4 | NOT TESTED | 이번 준비의 LIVE 대상이 아님. 코드가 L4 LIVE를 거부 |
| M2-LIVE-INST | 실제 기관 접속 | BLOCKED | `edu.cbe.go.kr`, `learning.neti.go.kr` 를 열지 않음 |
| M2-LIVE-ENROLL | 실제 수강 신청 | BLOCKED | 신청 기능은 닫혀 있음 |

## 사용자 MacBook

| ID | 시험 | 결과 | 근거 |
| --- | --- | --- | --- |
| M2-LIVE-MAC-MOCK-L1 | MOCK L1 | PASS | 사용자 보고. 기준 커밋 `fa6840221c3ab70b8dc294ce04982da300a15a92`. 실제 API 호출 0, 비용 0 |
| M2-LIVE-MAC-MOCK-L2 | MOCK L2 | PASS | 사용자 보고. 같은 기준 커밋. 실제 API 호출 0, 비용 0 |
| M2-LIVE-MAC-MOCK-L3 | MOCK L3 | PASS | 사용자 보고. 같은 기준 커밋. 실제 API 호출 0, 비용 0 |
| M2-LIVE-MAC-MOCK-L4 | MOCK L4 | PASS | 사용자 보고. 같은 기준 커밋. 실제 API 호출 0, 비용 0 |
| M2-LIVE-MAC-L1 | LIVE L1 | NOT TESTED | 별도 승인 전 |
| M2-LIVE-MAC-L2 | LIVE L2 | NOT TESTED | 이번 준비에서 열지 않음 |
| M2-LIVE-MAC-L3 | LIVE L3 | NOT TESTED | 이번 준비에서 열지 않음 |
| M2-LIVE-MAC-L4 | LIVE L4 | NOT TESTED | 이번 준비에서 열지 않음 |
| M2-LIVE-MAC-INST | 실제 기관 접속 | BLOCKED | 실제 연수기관을 열지 않음 |
| M2-LIVE-MAC-ENROLL | 실제 수강 신청 | BLOCKED | 실제 수강 신청을 하지 않음 |

MacBook MOCK L1~L4 PASS는 기준 커밋 `fa684022` 의 결과다. 이후 병합 전 보완 커밋은 그 MacBook MOCK을 다시 실행한 결과가 아니다. 이미 통과한 MacBook MOCK L1~L4는 재실행하지 않는다.

## 실행 기록

- MacBook MOCK L1~L4: 사용자 보고 PASS. 기준 커밋 `fa6840221c3ab70b8dc294ce04982da300a15a92`. 실제 API 호출 0. 비용 0.
- LIVE L1~L4: NOT TESTED
- 실제 기관 접속: BLOCKED
- 실제 수강 신청: BLOCKED
- 이번 준비의 유료 OpenAI 호출: 0회
