# M2 LIVE 승인 후 절차

- 작성: 2026-12-31 (KST)
- 이 절차는 **별도 승인 후에만** 사용자 MacBook에서 실행한다. 이번 준비 작업은 LIVE 명령을 열지 않았다.
- 이번 준비 실행의 유료 API 호출은 0회다.
- 계획: [25-M2-LIVE-검증계획.md](./25-M2-LIVE-검증계획.md)
- 첫 실측 범위는 L1~L4다. 각 시나리오를 개별 실행한다. L5 이후는 명령과 코드가 거부한다.

## 1. 실행하지 않는 조건

아래 중 하나라도 해당하면 시작하지 않는다.

- 사용자가 요청 수와 예상 비용을 보고 해당 시나리오의 M2 LIVE를 승인하지 않았다.
- `AI_LAB_ALLOW_API` 또는 `AI_LAB_ALLOW_M2_LIVE` 또는 해당 시나리오의 `AI_LAB_ALLOW_M2_SCENARIO`가 없다.
- 대상이 실제 연수기관이다. `edu.cbe.go.kr`, `learning.neti.go.kr`는 열지 않는다.
- M2 예산 잔여가 계획한 다음 시나리오에 부족하다.
- 가격표 확인일이 30일을 넘겼고 가격을 다시 확인하지 않았다.
- 실행 환경이 MacBook(`darwin`)이 아니다.

M1 게이트만 열려 있어도 M2 LIVE를 시작하지 않는다. M1 잔여 예산으로 M2를 실행하지 않는다.

코드가 강제하는 상한:

- 시나리오 최대 모델 호출. L1 4회, L2 5회, L3 5회, L4 8회. 상한에 닿으면 추가 모델 호출을 거부한다.
- 세션 누적 120회 또는 $0.20. 예산 파일이 전송 전에 막는다.
- 새 시나리오 시작 전 계획 한도 116회 또는 $0.1392.

## 2. 준비 명령

저장소와 승인된 커밋을 받은 뒤 MacBook에서 실행한다. 키는 앱의 기존 저장소를 쓰고, 명령줄에 키를 넣지 않는다.

```bash
git fetch origin cursor/m2-live-prep-c836
git checkout cursor/m2-live-prep-c836
npm ci
npx playwright-core install chromium
npm run build
```

## 3. 닫힌 게이트 확인

게이트 없이 시나리오를 하나씩 모의 실행한다. 이 명령은 유료 호출을 하지 않는다. 사용자가 앱 화면을 직접 조작하지 않는다.

```bash
npm run m2:live-integration -- --scenario=L1
npm run m2:live-integration -- --scenario=L2
npm run m2:live-integration -- --scenario=L3
npm run m2:live-integration -- --scenario=L4
```

보고서는 `reports/m2-live/` 에 JSON과 Markdown으로 남는다. MOCK 기록은 `ledger-mock.json`에만 남는다. MOCK L1을 통과해도 이후 LIVE L1을 막지 않는다.

## 4. 승인 후 LIVE 명령

사용자가 해당 시나리오를 따로 승인한 뒤에만 연다. 한 번에 하나만 실행한다.

```bash
AI_LAB_ALLOW_API=USER_APPROVED_COST:openai \
AI_LAB_ALLOW_M2_LIVE=USER_APPROVED_COST \
AI_LAB_ALLOW_M2_SCENARIO=USER_APPROVED_COST:L1 \
npm run m2:live-integration:live -- --scenario=L1
```

```bash
AI_LAB_ALLOW_API=USER_APPROVED_COST:openai \
AI_LAB_ALLOW_M2_LIVE=USER_APPROVED_COST \
AI_LAB_ALLOW_M2_SCENARIO=USER_APPROVED_COST:L2 \
npm run m2:live-integration:live -- --scenario=L2
```

```bash
AI_LAB_ALLOW_API=USER_APPROVED_COST:openai \
AI_LAB_ALLOW_M2_LIVE=USER_APPROVED_COST \
AI_LAB_ALLOW_M2_SCENARIO=USER_APPROVED_COST:L3 \
npm run m2:live-integration:live -- --scenario=L3
```

```bash
AI_LAB_ALLOW_API=USER_APPROVED_COST:openai \
AI_LAB_ALLOW_M2_LIVE=USER_APPROVED_COST \
AI_LAB_ALLOW_M2_SCENARIO=USER_APPROVED_COST:L4 \
npm run m2:live-integration:live -- --scenario=L4
```

교육 데이터는 임시 userData에 두고, 기존 OpenAI 키 저장소만 읽는다. 모의 기관은 `127.0.0.1`만 쓴다. 누적 M2 예산 파일은 초기화하지 않는다. LIVE 기록은 `ledger-live.json`에만 남는다. 같은 LIVE 시나리오를 두 번 실행하면 두 번째는 호출 전에 거부한다.

## 5. 실행 중 확인

1. 시작 전 M2 예산 한도가 120회·$0.20인지 본다. 파일이 없으면 만들지 않은 상태로 0회에서 시작한다.
2. 시작 전 M1 예산 파일 `api-budget.m1-openai.json`이 있으면 실행 후와 같은지 비교한다. 원래 없으면 생기지 않아야 한다.
3. LIVE 실행 후 M2 예산 파일의 요청 수와 비용이 늘었는지 본다. 줄거나 0으로 돌아가면 실패다.
4. 시나리오마다 보고서의 요청 수, 토큰, 비용, 도구 근거, 판정, 예산 전후 차이를 본다.
5. 시나리오 상한, 계획 한도 116회·$0.1392, 세션 상한 120회·$0.20 중 먼저 닿는 조건에서 중지한다.
6. 실행이 끝나면 Electron 프로세스가 종료되었는지 먼저 확인한다.
7. 그다음 게이트 없이 유료 경로를 다시 열어 보고, 거부되면 게이트가 닫힌 것으로 본다. 보고서의 `electronExited`와 `gateClosedAfter`를 따로 확인한다.
8. 끝나면 게이트 환경변수를 비운다.

## 6. 이번 준비가 확인한 닫힘

준비 브랜치의 자동 시험은 기본 환경에서 게이트가 닫혀 있고, 닫힌 게이트에서 키를 읽지 않으며, 모의 실행의 유료 요청이 0인 것을 확인한다. CI 워크플로는 `AI_LAB_ALLOW_M2_LIVE`를 설정하지 않는다.
