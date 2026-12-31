# M2 LIVE 실측 준비

- 작성: 2026-12-31 (KST)
- 기준: main `28297adc4b5b9782839c3448e3a06b5a4cb30bbe`. 같은 커밋의 main CI [52877624882](https://github.com/wh86sh90-png/_edu_Agent/actions/runs/52877624882)는 2026-12-31 10:24 KST에 통과했다.
- 범위: 기존 OpenAI API Key로 실제 모델과 **모의 연수기관**을 연결할 준비를 한다. 이 문서 작성 중 유료 API 호출은 0회다. 실제 기관 접속, 실제 로그인, 수강 신청은 하지 않았다.
- 상태: 준비. LIVE 실측은 별도 승인 전이며 NOT TESTED다.
- 검증 계획: [25-M2-LIVE-검증계획.md](./25-M2-LIVE-검증계획.md)
- 승인 후 절차: [26-M2-LIVE-승인후-절차.md](./26-M2-LIVE-승인후-절차.md)

## 1. 현재 코드에서 확인한 것

기준 커밋 `28297adc`의 M2-4 자연어 조회는 모의 모델 `m2-education-mock`만 연결한다.

| 항목 | 기준 커밋 상태 |
| --- | --- |
| M2 교육 에이전트 | `src/main/m2/agent/runtime.ts`가 창마다 모의 모델만 만든다 |
| 도구 | `read_own_status`, `search_recognized_courses`, `lookup_my_progress` |
| 작업 상한 | 모델 12회, 도구 16회, 90초 |
| M1 OpenAI 클라이언트 | `OpenAiApiClient`, 모델 `gpt-6-luna`, Responses API, 자동 재시도 없음 |
| 가격표 | `src/main/api/pricing.ts`. 확인일 2026-12-31. `gpt-6-luna` 입력 $0.10/1M, 최악 입력 $0.125/1M, 출력 $0.50/1M |
| 요청 상한 | 입력 추정 8,000토큰, 앱 출력 최대 1,024토큰. M2 LIVE 출력은 400토큰 |
| M1 예산 | `api-budget.m1-openai.json`, 120회·$0.20. M1 게이트는 `AI_LAB_ALLOW_M1_LIVE` |
| M2 예산 | `api-budget.m2-openai.json`, 120회·$0.20. 카탈로그 조회 0회 |
| M2 게이트 | 기준 커밋의 `isM2LiveAllowed()`는 항상 false |
| 실제 기관 | `edu.cbe.go.kr`, `learning.neti.go.kr` 차단. 모의 기관은 `127.0.0.1`만 허용 |

2026-12-31 (KST)에 공식 가격 페이지 `https://platform.openai.com/docs/pricing` 을 조회했다. Standard short-context `gpt-6-luna`는 입력 $0.10/1M, 출력 $0.50/1M, 캐시 쓰기 $0.125/1M이다. 코드 `src/main/api/pricing.ts`와 같다. 확인일을 2026-12-31로 갱신했다. 이 조회는 유료 추론 호출이 아니다.

## 2. 실제 모델이 모의 기관 도구를 쓰려면 부족했던 것

기준 커밋만으로는 이후 승인된 실행이 기존 키로 M2 도구를 호출할 수 없다.

1. 런타임이 모의 모델만 만들고, 엔진이 모델 이름을 `m2-education-mock`으로 고정한다.
2. `gpt-6-luna`는 가격표에 있으나 M2 경로가 `OpenAiApiClient`를 만들지 않는다.
3. M2 예산 파일은 상한 표시에만 쓰이고, 추론 예약에 쓰이지 않는다.
4. `isM2LiveAllowed()`가 항상 false라서, 승인 표시를 두어도 열리지 않는다.
5. 게이트가 열리는 경우를 가정한 코드는 호출을 거부하기만 하고, 실제 모델 루프로 이어지지 않는다.

그래서 게이트를 기본 닫힘으로 둔 채, 이후 승인된 실행만 기존 키와 모의 기관 도구를 쓸 수 있게 준비 코드를 넣었다. 이번 준비 실행은 그 게이트를 열지 않는다.

## 3. 이번에 넣은 준비

- `isM2LiveAllowed()`는 `AI_LAB_ALLOW_M2_LIVE=USER_APPROVED_COST`일 때만 true다. 기본값은 닫힘이다.
- 유료 호출은 위 값과 `AI_LAB_ALLOW_API=USER_APPROVED_COST:openai`가 **둘 다** 맞을 때만 열린다. `isM2PaidCallAllowed()`가 이 조건을 본다.
- M1 게이트 `AI_LAB_ALLOW_M1_LIVE`만으로는 M2가 열리지 않는다.
- 열린 뒤에만 `OpenAiApiClient`와 `gpt-6-luna`를 쓰고, 비용은 `api-budget.m2-openai.json`에만 쌓는다. M1 예산 파일은 읽거나 늘리지 않는다.
- 게이트가 닫혀 있으면 키를 읽기 전에 막고, 모의 모델을 쓴다. CI와 일반 앱, `scripts/m2-cdp.mjs`는 M2 게이트를 비운다.
- 실제 기관 호스트 차단과 모의 기관 루프백 제한은 그대로다.
- 시나리오 최대 모델 호출은 L1 4, L2 5, L3 5, L4 8을 포함해 코드 상수로 둔다. 첫 실행 허용 목록은 L1~L4다.
- 개별 실행 명령은 `npm run m2:live-integration -- --scenario=L1` 이다. 기본은 닫힌 게이트 모의 실행이다.
- MOCK 실행 기록은 `ledger-mock.json`, LIVE 실행 기록은 `ledger-live.json`에 따로 둔다. MOCK L1 PASS가 LIVE L1을 막지 않는다. 같은 모드의 같은 시나리오는 다시 실행하지 않는다.
- 유료 호출은 스크립트뿐 아니라 `createM2LiveClient`, 앱 IPC, 엔진의 모델 호출 직전에도 두 게이트, 시나리오 승인, MacBook, L1~L4, 시나리오 상한을 확인한다. 조건이 없으면 키를 읽기 전에 거부한다.
- 보고서에는 Electron 종료(`electronExited`)와 종료 후 게이트 닫힘(`gateClosedAfter`)을 따로 남긴다. 게이트 확인은 게이트 없이 유료 경로를 다시 열어 보고 거부되는지로 한다.
- LIVE 보고서는 M1 예산 불변과 M2 예산 누적을 구분한다. MOCK 실행은 실제 누적 M2 예산 파일을 만들거나 늘리지 않는다.
- 정상 종료, 초기화 실패, 모델 실패, 상한 거부, 중복 실행 거부, Electron 비정상 종료에서도 JSON과 Markdown 보고서를 남긴다. 보고서가 없으면 그 실행은 실패다.
- 코드가 강제하는 상한은 시나리오 최대 호출, 세션 120회·$0.20, 그리고 새 시나리오 시작 전 계획 한도 116회·$0.1392다.
- 예산 파일 `api-budget.m1-openai.json`, `api-budget.m2-openai.json`은 만들거나 초기화하지 않았다.

화면이나 CI가 게이트 환경변수를 넣지는 않는다. 일반 앱을 그냥 실행하면 모의 모델이다.

## 4. 게이트를 열려면 필요한 승인

아래가 모두 있기 전에는 열지 않는다.

1. 사용자가 [25](./25-M2-LIVE-검증계획.md)의 시나리오별 요청 수와 예상 비용을 보고 M2 LIVE 실측을 승인한다.
2. 승인 범위는 OpenAI `gpt-6-luna`, 모의 기관, 최대 120회, $0.20이다. 실제 기관 접속은 이 승인에 포함하지 않는다.
3. 사용자가 MacBook에서 직접 아래를 설정한다. 에이전트, 테스트, CI는 설정하지 않는다.

```bash
AI_LAB_ALLOW_API=USER_APPROVED_COST:openai
AI_LAB_ALLOW_M2_LIVE=USER_APPROVED_COST
AI_LAB_ALLOW_M2_SCENARIO=USER_APPROVED_COST:L1
```

시나리오 값은 실행할 ID에 맞춘다. 하나라도 없거나 값이 다르면 닫힌다. M1 실측 승인이나 M1 게이트는 M2를 열지 않는다. 실측이 끝나면 세 값을 비운다.

## 5. 이번 준비에서 하지 않은 것

- OpenAI 및 기타 유료 API 호출 0회
- API Key 로드, 출력, 복사, 커밋 없음
- `https://edu.cbe.go.kr/`, `learning.neti.go.kr` 미접속
- 실제 계정 로그인, 실제 수강 신청 없음
- M1 잔여 예산을 M2에 쓰지 않음
- PR 병합 없음
