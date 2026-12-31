# M2 LIVE 승인 후 절차

- 작성: 2026-12-31 (KST)
- 이 절차는 **별도 승인 후에만** 사용자 MacBook에서 실행한다. 이번 준비 작업은 실행하지 않았다.
- 이번 준비 실행의 유료 API 호출은 0회다.
- 계획: [25-M2-LIVE-검증계획.md](./25-M2-LIVE-검증계획.md)

## 1. 실행하지 않는 조건

아래 중 하나라도 해당하면 시작하지 않는다.

- 사용자가 요청 수와 예상 비용을 보고 M2 LIVE를 승인하지 않았다.
- `AI_LAB_ALLOW_API` 또는 `AI_LAB_ALLOW_M2_LIVE`가 없다.
- 대상이 실제 연수기관이다. `edu.cbe.go.kr`, `learning.neti.go.kr`는 열지 않는다.
- M2 예산 잔여가 계획한 다음 시나리오에 부족하다.
- 가격표 확인일이 30일을 넘겼고 가격을 다시 확인하지 않았다.

M1 게이트만 열려 있어도 M2 LIVE를 시작하지 않는다. M1 잔여 예산으로 M2를 실행하지 않는다.

## 2. 승인 후 명령

저장소와 승인된 커밋을 받은 뒤 MacBook에서 실행한다. 키는 앱의 기존 저장소를 쓰고, 명령줄에 키를 넣지 않는다.

```bash
git fetch origin cursor/m2-live-prep-c836
git checkout cursor/m2-live-prep-c836
npm ci
npx playwright-core install chromium
npm run build
```

실측 전에 게이트 없이 모의 회귀를 한 번 확인한다. 이 명령은 유료 호출을 하지 않는다.

```bash
npm run m2:mac-agent-verify -- --skip-build
```

그다음, 사용자가 승인한 뒤에만 게이트를 열고 앱을 시작한다.

```bash
AI_LAB_M2_MOCK_BROWSER_LOGIN=1 \
AI_LAB_ALLOW_API=USER_APPROVED_COST:openai \
AI_LAB_ALLOW_M2_LIVE=USER_APPROVED_COST \
npm start
```

화면이 보이는 창에서 가상 계정으로 로그인하고, 모의 포털 A 또는 B를 실행한 뒤 사용자가 직접 모의 로그인한다. 자연어 요청은 [25](./25-M2-LIVE-검증계획.md)의 시나리오 문장을 하나씩 넣는다.

## 3. 실행 중 확인

1. 시작 전 M2 예산 표시가 잠금이 아니라 허용인지, 한도가 120회·$0.20인지 본다.
2. 시작 전 M1 예산 파일 `api-budget.m1-openai.json`이 있으면 복사해 두고, 끝나면 같은지 비교한다.
3. 시나리오마다 모델 호출, 도구 호출, 토큰, 추정 비용, 판정을 적는다.
4. 누적 120회 또는 $0.20에 닿으면 중지한다.
5. 끝나면 두 게이트 환경변수를 비우고 앱을 다시 시작해 실제 호출이 다시 잠겼는지 본다.

## 4. 이번 준비가 확인한 닫힘

준비 브랜치의 자동 시험은 기본 환경에서 `isM2LiveAllowed()`와 `isM2PaidCallAllowed()`가 false이고, 닫힌 게이트에서 키를 읽지 않으며, 기본 자연어 경로의 `paidCalls`가 0인 것을 확인한다. CI 워크플로는 `AI_LAB_ALLOW_M2_LIVE`를 설정하지 않는다.
