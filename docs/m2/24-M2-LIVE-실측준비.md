# M2 LIVE 실측 준비

- 작성: 2026-12-31 (KST)
- 기준: 사용자 기준 커밋 main `47d03a2361b0698d45a7ec33648d7762572bf9b1`.
- 범위: 기존 OpenAI API Key로 실제 모델과 **모의 연수기관**을 연결할 준비를 한다. 이 문서 작성 중 유료 API 호출은 0회다. 실제 기관 접속, 실제 로그인, 수강 신청은 하지 않았다.
- 상태: MacBook LIVE L1 1차는 사용자 보고 FAIL(`32a84b63`). 2차는 사용자 보고 PASS(`0bed938`). 1차 FAIL 이력은 유지한다.
- MacBook LIVE L2: 사용자 보고 PASS. 실제 API 호출 2, 모델 2, 도구 1, `search_recognized_courses`, P-201 인정 과정 연결, 입력 983, 출력 60, 이번 비용 $0.000130. API 오류 없음. Electron 정상 종료, 게이트 잠금, 보고서와 예산 일치. M1 예산 파일 불변. 기존 미정산 예약 ID·금액 불변, 신규 미정산 0. M2 누적 6회/$0.000954. 정산 $0.000330, 미정산 예약 1건/$0.000624.
- MacBook LIVE L3: 코드 게이트만 열었다. 별도 승인 전이며 실행하지 않았다. PASS가 아니다.
- MacBook LIVE L4~L16·실기관·실로그인·수강 신청: 여전히 BLOCKED / NOT TESTED.
- MacBook MOCK: 사용자가 기준 커밋 `fa6840221c3ab70b8dc294ce04982da300a15a92`에서 L1~L4 PASS, 실제 API 호출 0, 비용 0을 보고했다. 이 결과는 사용자 보고다.
- 이후 보완 커밋은 그 MacBook MOCK을 다시 실행한 결과가 아니다.
- 다음 LIVE 실측 대상: 모의 기관 LIVE L3. 최대 5회, 추가 예상 최대 비용 $0.0060. 별도 승인 후에만 실행한다.
- 검증 계획: [25-M2-LIVE-검증계획.md](./25-M2-LIVE-검증계획.md)
- 승인 후 절차: [26-M2-LIVE-승인후-절차.md](./26-M2-LIVE-승인후-절차.md)
- 검증 매트릭스: [27-M2-LIVE-검증매트릭스.md](./27-M2-LIVE-검증매트릭스.md)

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
- 시나리오 최대 모델 호출은 L1 4, L2 5, L3 5, L4 8을 포함해 코드 상수로 둔다. MOCK 허용 목록은 L1~L4다. 이번 LIVE 실측 대상은 L3다. L1 LIVE PASS와 L2 LIVE PASS가 없으면 L3 LIVE를 열지 않는다.
- 개별 실행 명령은 `npm run m2:live-integration -- --scenario=L3` 이다. 기본은 닫힌 게이트 모의 실행이다.
- MOCK 실행 기록은 출력 디렉터리의 `ledger-mock.json`에 둔다. LIVE 실행 기록은 사용자 데이터의 고정 파일 `lab/m2-live-run-ledger.json`에 둔다. `--out`을 바꿔도 LIVE 중복을 우회할 수 없다. MOCK L1 PASS가 LIVE L1을 막지 않는다.
- LIVE 시나리오는 PASS뿐 아니라 FAIL 이후에도 다시 실행하지 않는다. 동시 실행은 잠금 파일로 막는다. 재실행은 `AI_LAB_ALLOW_M2_LIVE_RERUN=USER_APPROVED_RERUN:<시나리오>`일 때만 연다. 기본값은 닫힘이다. 이번 작업에서는 이 값을 열지 않는다.
- LIVE L1~L4 PASS는 유료 호출이 1회 이상이고 시나리오 상한(L1 4, L2 5, L3 5, L4 8)을 지킨 경우에만 인정한다. 유료 호출 0회이거나 상한을 넘긴 실행은 PASS가 아니다. MOCK PASS는 유료 호출 0을 유지한다.
- 유료 호출은 스크립트뿐 아니라 `createM2LiveClient`, 앱 IPC, 엔진의 모델 호출 직전에도 두 게이트, 시나리오 승인, MacBook, 현재 LIVE 대상, 시나리오 상한을 확인한다. 조건이 없으면 키를 읽기 전에 거부한다. 현재 LIVE 대상은 L1·L2·L3다. L2는 L1 LIVE PASS 확인 뒤에만 연다. L3는 L1 LIVE PASS와 L2 LIVE PASS 확인 뒤에만 연다. L4 이후 LIVE는 열지 않는다.
- LIVE L3 PASS는 기존 미정산 예약 ID와 금액이 모두 그대로이고, 신규 미정산 예약이 없어야 한다. 기존 미정산 예약 1건 $0.000624는 유지하며 정산하거나 삭제하지 않는다.
- LIVE L3 판정은 `lookup_my_progress` 실행, 모의 기관 학습방 조회, 개인 진도 정확 조회를 본다. 모의 기관 seed 의 `learner-a` / `P-201` 기대 진도는 `null` 이다. 조회 결과가 `미확인`이어야 하며, 기대가 `null`인데 `0%`나 다른 숫자를 반환하면 FAIL 이다. 확인된 0%는 별도 모의 사례로 검증한다. 반환된 학습방 과정이 여러 개이면 하나만이 아니라 관련 결과 전부가 기대 진도와 맞아야 PASS 다. 보고서는 과정 ID, 조회 진도율, 표시문, 정보 출처를 남기고 MOCK 검증(`mock-only`)과 LIVE 검증을 구분한다. LIVE L3 실측은 실행하지 않았으므로 LIVE 기록은 NOT TESTED 이다. 미확인과 확인된 0%를 구분하고, 모의 진도로 공식 이수 기록을 덮어쓰지 않는다.
- 보고서에는 Electron 종료(`electronExited`)와 종료 후 게이트 닫힘(`gateClosedAfter`)을 따로 남긴다. 게이트 확인은 게이트 없이 유료 경로를 다시 열어 보고 거부되는지로 한다.
- LIVE 보고서는 M1 예산 불변과 M2 예산 누적을 구분한다. Electron 종료 이후 최종 M2 예산 파일의 요청 수, 입력 토큰, 출력 토큰, 비용이 보고서의 누적값 및 증가량과 다르면 FAIL이다. MOCK 실행은 실제 누적 M2 예산 파일을 만들거나 늘리지 않는다. LIVE에서도 M1 예산 파일은 불변이어야 한다.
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

이번 준비의 다음 시나리오 값은 `L3`다. L1·L2 재실행 값은 쓰지 않는다. 하나라도 없거나 값이 다르면 닫힌다. M1 실측 승인이나 M1 게이트는 M2를 열지 않는다. 실측이 끝나면 세 값을 비운다. 재실행이 필요할 때만 별도로 `AI_LAB_ALLOW_M2_LIVE_RERUN=USER_APPROVED_RERUN:L3`을 연다. 이번 작업에서는 열지 않는다.

## 5. MacBook MOCK 기록

- 사용자 보고: MacBook에서 커밋 `fa6840221c3ab70b8dc294ce04982da300a15a92` 기준 MOCK L1~L4가 모두 PASS했다.
- 실제 API 호출 0, 비용 0.
- 이 결과는 사용자 보고다. 에이전트가 MacBook에서 다시 실행한 결과가 아니다.
- 이미 통과한 MacBook MOCK L1~L4는 다시 실행하지 않는다.

## 6. 이번 준비에서 하지 않은 것

- OpenAI 및 기타 유료 API 호출 0회
- API Key 로드, 출력, 복사, 커밋 없음
- `https://edu.cbe.go.kr/`, `learning.neti.go.kr` 미접속
- 실제 계정 로그인, 실제 수강 신청 없음
- M1 잔여 예산을 M2에 쓰지 않음
- PR 병합 없음
- LIVE L1 명령 재실행 없음
- LIVE L2 명령 재실행 없음
- LIVE L3 명령 실행 없음
- L4 LIVE와 L5 이후 실행 없음
- 재실행 승인 값 설정 없음
- M1 예산 116회/$0.013514, M2 누적 6회/$0.000954, 정산 $0.000330, 미정산 예약 1건/$0.000624, API Key, 검증 이력 초기화 없음

## 7. MacBook 읽기 전용 보존 확인

아래 명령은 파일을 읽기만 한다. 쓰기, 삭제, 정산, 재실행을 하지 않는다. LIVE 게이트를 열지 않는다.

```bash
cd ~/TAEI_VC/_edu_Agent/m0-api-key-lab
ls -la reports/m2-live reports/m2-live/preserved-first-fail reports/m2-live/L1-live-attempt-1.json reports/m2-live/L1-live.json reports/m2-live/L1-live.md reports/m2-live/L2-live.json reports/m2-live/L2-live.md
python3 - <<'PY'
import json, pathlib
root = pathlib.Path('reports/m2-live')
for p in [
    root / 'L1-live.json',
    root / 'L1-live-attempt-1.json',
    root / 'preserved-first-fail' / 'L1-live.json',
    root / 'preserved-first-fail' / 'L1-live-attempt-1.json',
    root / 'L2-live.json',
]:
    print(p, '있음' if p.exists() else '없음')
    if p.exists() and p.suffix == '.json':
        d = json.loads(p.read_text())
        print(' ', d.get('scenario'), d.get('mode'), d.get('verdict'), 'requests', d.get('requests'), 'costUsd', d.get('costUsd'))
PY
python3 - <<'PY'
import json, pathlib
lab = pathlib.Path.home() / 'Library/Application Support/ai-provider-test-lab/lab'
for name in ['api-budget.m1-openai.json', 'api-budget.m2-openai.json', 'm2-live-run-ledger.json']:
    p = lab / name
    print(name, '있음' if p.exists() else '없음')
    if not p.exists():
        continue
    d = json.loads(p.read_text())
    keep = ('requests', 'costMicroUsd', 'unsettled', 'reservations', 'inputTokens', 'outputTokens', 'done', 'running', 'lastVerdict')
    print(json.dumps({k: d[k] for k in keep if k in d}, ensure_ascii=False))
PY
```

기대값: M1 116회·$0.013514, M2 누적 6회·반영액 $0.000954, 정산 $0.000330, 미정산 예약 1건 $0.000624. 최초 실패 보고서와 `L1-live-attempt-*`, LIVE L2 보고서가 있으면 그 사실을 기록한다. 없어도 이 명령으로 만들거나 고치지 않는다.
