# M2 LIVE 승인 후 절차

- 작성: 2026-12-31 (KST)
- 이 절차는 **별도 승인 후에만** 사용자 MacBook에서 실행한다. 이번 준비 작업은 LIVE 명령을 열지 않았다.
- 이번 준비 실행의 유료 API 호출은 0회다.
- 다음 실측 대상은 모의 기관 LIVE L1만이다. 최대 4회, 예상 최대 비용 $0.0048.
- L2~L4 LIVE와 L5 이후는 이번 준비에서 열지 않는다.
- 계획: [25-M2-LIVE-검증계획.md](./25-M2-LIVE-검증계획.md)
- 매트릭스: [27-M2-LIVE-검증매트릭스.md](./27-M2-LIVE-검증매트릭스.md)
- MacBook MOCK L1~L4는 사용자가 기준 커밋 `fa6840221c3ab70b8dc294ce04982da300a15a92`에서 PASS를 보고했다. 이미 통과한 MOCK은 다시 실행하지 않는다.

## 1. 실행하지 않는 조건

아래 중 하나라도 해당하면 시작하지 않는다.

- 사용자가 요청 수와 예상 비용을 보고 LIVE L1을 승인하지 않았다.
- `AI_LAB_ALLOW_API` 또는 `AI_LAB_ALLOW_M2_LIVE` 또는 `AI_LAB_ALLOW_M2_SCENARIO=USER_APPROVED_COST:L1` 이 없다.
- 대상이 실제 연수기관이다. `edu.cbe.go.kr`, `learning.neti.go.kr`는 열지 않는다.
- 시나리오가 L1이 아니다. L2~L4 LIVE와 L5 이후는 명령과 코드가 거부한다.
- M2 예산 잔여가 계획한 L1에 부족하다.
- 가격표 확인일이 30일을 넘겼고 가격을 다시 확인하지 않았다.
- 실행 환경이 MacBook(`darwin`)이 아니다.
- LIVE L1이 이미 PASS 또는 FAIL로 기록되어 있고, 재실행 승인이 없다.

M1 게이트만 열려 있어도 M2 LIVE를 시작하지 않는다. M1 잔여 예산으로 M2를 실행하지 않는다.

코드가 강제하는 상한:

- LIVE L1 최대 모델 호출 4회. 상한에 닿으면 추가 모델 호출을 거부한다.
- 세션 누적 120회 또는 $0.20. 예산 파일이 전송 전에 막는다.
- 새 시나리오 시작 전 계획 한도 116회 또는 $0.1392.
- LIVE PASS는 유료 호출 1회 이상, 그리고 시나리오 상한 이하여야 한다.

## 2. 준비 명령

저장소와 승인된 커밋을 받은 뒤 MacBook에서 실행한다. 키는 앱의 기존 저장소를 쓰고, 명령줄에 키를 넣지 않는다.

```bash
git fetch origin cursor/m2-live-prep-c836
git checkout cursor/m2-live-prep-c836
npm ci
npx playwright-core install chromium
npm run build
```

이미 통과한 MacBook MOCK L1~L4는 다시 실행하지 않는다.

## 3. 닫힌 게이트 확인

필요할 때만 게이트 없이 모의 실행한다. 이 명령은 유료 호출을 하지 않는다. 사용자가 이미 보고한 MacBook MOCK L1~L4 PASS를 다시 요구하지 않는다.

```bash
npm run m2:live-integration -- --scenario=L1
```

보고서는 `reports/m2-live/` 에 JSON과 Markdown으로 남는다. MOCK 기록은 출력 디렉터리의 `ledger-mock.json`에만 남는다. MOCK L1을 통과해도 이후 LIVE L1을 막지 않는다.

## 4. 승인 후 LIVE L1 명령

사용자가 LIVE L1을 따로 승인한 뒤에만 연다. 한 번에 하나만 실행한다. 이번 준비 작업에서는 이 명령을 실행하지 않았다.

```bash
AI_LAB_ALLOW_API=USER_APPROVED_COST:openai \
AI_LAB_ALLOW_M2_LIVE=USER_APPROVED_COST \
AI_LAB_ALLOW_M2_SCENARIO=USER_APPROVED_COST:L1 \
npm run m2:live-integration:live -- --scenario=L1
```

교육 데이터는 임시 userData에 두고, 기존 OpenAI 키 저장소만 읽는다. 모의 기관은 `127.0.0.1`만 쓴다. 누적 M2 예산 파일은 초기화하지 않는다. LIVE 기록은 사용자 데이터의 `lab/m2-live-run-ledger.json`에 남는다. `--out`을 바꿔도 같은 LIVE 시나리오를 다시 실행할 수 없다. PASS 또는 FAIL 이후 같은 시나리오를 다시 실행하려면 별도 재실행 승인이 필요하다.

재실행 승인 값:

```bash
AI_LAB_ALLOW_M2_LIVE_RERUN=USER_APPROVED_RERUN:L1
```

기본값은 닫힘이다. 이번 작업, CI, 일반 앱은 이 값을 설정하지 않는다.

## 5. 실행 중 확인

1. 시작 전 M2 예산 한도가 120회·$0.20인지 본다. 파일이 없으면 만들지 않은 상태로 0회에서 시작한다.
2. 시작 전 M1 예산 파일 `api-budget.m1-openai.json`이 있으면 실행 후와 같은지 비교한다. 원래 없으면 생기지 않아야 한다.
3. LIVE 실행 후 M2 예산 파일의 요청 수, 입력 토큰, 출력 토큰, 비용이 보고서의 누적값 및 증가량과 같은지 본다. 다르면 실패다. 줄거나 0으로 돌아가면 실패다.
4. 시나리오마다 보고서의 요청 수, 토큰, 비용, 도구 근거, 판정, 예산 전후 차이를 본다. LIVE PASS는 유료 호출이 1회 이상이어야 한다.
5. 시나리오 상한, 계획 한도 116회·$0.1392, 세션 상한 120회·$0.20 중 먼저 닿는 조건에서 중지한다.
6. 실행이 끝나면 Electron 프로세스가 종료되었는지 먼저 확인한다.
7. 그다음 게이트 없이 유료 경로를 다시 열어 보고, 거부되면 게이트가 닫힌 것으로 본다. 보고서의 `electronExited`와 `gateClosedAfter`를 따로 확인한다.
8. 끝나면 게이트 환경변수를 비운다.

## 6. 이번 준비가 확인한 닫힘

준비 브랜치의 자동 시험은 기본 환경에서 게이트가 닫혀 있고, 닫힌 게이트에서 키를 읽지 않으며, 모의 실행의 유료 요청이 0인 것을 확인한다. CI 워크플로는 `AI_LAB_ALLOW_M2_LIVE`와 `AI_LAB_ALLOW_M2_LIVE_RERUN`을 설정하지 않는다. LIVE L1~L4는 NOT TESTED다. 실제 기관 접속과 실제 수강 신청은 BLOCKED다.
