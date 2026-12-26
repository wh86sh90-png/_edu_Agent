# M0 공식 API Key 방식 구현계획서

- 문서 상태: 사용자가 개발 착수를 승인했다. 모의 구현 결과는 [13 문서](./13-API-Key-모의테스트-결과.md), 실측 절차는 [14 문서](./14-API-Key-macOS-실측-안내.md)에 있다.
- 추천 모델과 공급사당 8회·$0.05 상한은 **바꿀 수 있는 기본값**이다. Gemini 는 **결제가 연결된 유료 프로젝트**를 전제로 한다.
- 기준: PR #2 헤드 `9199ebf` (2026-12-26 KST). 근거: [기술검토 09](./09-API-Key-기술검토서.md)
- [02 구현계획서](./02-구현계획서.md)의 구독 방식 계획은 보류로 보존한다. API Key PoC에는 이 문서가 우선한다.

## 1. 범위

**한다:** 3사 공식 API Key 연결, 모델 목록·텍스트·스트리밍·이미지·도구 호출, 키 저장·교체·삭제, 요청 수와 금액 상한, 모의 계약 테스트, 승인 후 최소 실측.

**하지 않는다:** M1 이후 기능(교육 관리, 사용자·권한, 서버, DB), 실제 개인정보 사용, 구독 계정 실측, 비공식 API, 토큰 추출, 인증 우회, Antigravity 추론 프록시, 다른 과금 경로로의 자동 전환.

## 2. 구성 요소 분류 (PR #2 기준)

### 2.1 그대로 재사용

| 파일 | 용도 |
| --- | --- |
| `src/main/security/electronEncryptor.ts`, `secureStore.ts`, `logger.ts` | safeStorage 암호화, 평문 저장 거부, 마스킹 로그 |
| `src/main/lab/syntheticImage.ts`, `src/main/tools/trainingProgress.ts` | 합성 이미지, 가상 교육진도 도구 |
| `src/preload/index.ts`의 격리 구조, `src/renderer/{main.tsx,index.html,styles.css,env.d.ts}` | 화면 기반 |
| `electron.vite.config.ts`, `tsconfig*.json`, `vitest.config.ts`, `.github/workflows/ci.yml` | 빌드와 CI |
| `tests/unit/{secureStore,syntheticImage,trainingProgress}.test.ts` | 기존 검사 |

### 2.2 수정 후 재사용

| 파일 | 바꿀 내용 |
| --- | --- |
| `src/main/net/inferenceBudget.ts`, `net/http.ts` | 정책 주입, 카운터 분리, 금액 상한 추가 |
| `src/main/live/gate.ts` | 구독 게이트 유지, API 게이트 신설 |
| `src/main/security/redactor.ts` | API Key 형식·헤더·쿼리 `key=` 마스킹, 메모리에 올린 키의 정확한 값 마스킹 |
| `src/main/providers/types.ts`, `registry.ts` | 인증과 추론 계약 분리, 공용 오류 타입, 연결 ID 기준 등록 |
| `src/main/providers/openai-chatgpt/sse.ts` | 범용 SSE 파서이므로 공용 위치로 이동 |
| `src/main/providers/openai-chatgpt/errors.ts` | 마스킹·요약 함수만 공용으로 분리. 구독 오류표는 남김 |
| `src/main/providers/openai-chatgpt/client.ts` | Responses 스트림 해석만 공용으로 분리. 구독용 모델 목록 해석은 남김 |
| `src/main/lab/{runner,toolLoop,results}.ts` | 공급사·인증 방식을 모르는 워크플로우로 정리 |
| `src/main/{index,ipc}.ts`, `src/shared/{types,ipc,items,eligibility}.ts`, `src/preload/{index.ts,api.d.ts}`, `src/renderer/App.tsx` | 연결 선택, 키 입력, 비용 표시 |
| `eslint.config.js`, `scripts/smoke.mjs`, `package.json` | 모듈 경계 규칙, 새 화면 스모크 |
| `tests/helpers/harness.ts`, `tests/unit/{stubs,redactor,guardedFetch,inferenceBudget,sse,errors,eligibility}.test.ts`, `tests/integration/runner.test.ts` | 새 정책에 맞게 확장. 기존 구독 검사는 유지 |

### 2.3 구독 전용으로 보존

| 파일 | 상태 |
| --- | --- |
| `src/main/providers/openai-chatgpt/{adapter,oauth,idToken,tokens,config,responsesRequest}.ts` | 보류. 삭제하지 않음 |
| `src/main/providers/blockedStubs.ts` | Claude·Gemini 구독 BLOCKED, Agent Runtime 미구현 표시 |
| `tests/helpers/mockOpenAI.ts`, `tests/integration/{auth,inference,session}.test.ts`, `tests/unit/{oauth,requestBuilder}.test.ts` | 계속 CI에서 실행 |
| `docs/m0/05`, `07`, `08` | 재개할 때 쓸 절차 |

### 2.4 PR #2 안전조치 중 API 경로에서도 쓸 것

| 안전조치 | API 경로 |
| --- | --- |
| 전송 직전에 횟수를 저장하고, 실패와 재시도도 셈 | 사용 |
| 카운터를 읽거나 쓸 수 없으면 차단 | 사용 |
| 모델 명시 선택(첫 모델 자동 선택 금지) | 사용 |
| 도구 호출 2턴 제한 | 사용 |
| 오류 코드·`param`·마스킹된 사유·요청 ID 표시 | 사용 |
| 한도 오류 뒤 추론 중단, `fallbackAllowed: false`, 리다이렉트 금지 | 사용 |
| `postinstall`의 Electron 설치 | 사용 |
| 5/7회 상한, 도구 스키마 변형 A/B | **구독 전용으로 유지** |

## 3. 설계

### 3.1 층 구조

```
업무 워크플로우 (교육진도 안내 등)
   └─ TaskExecutor                  ← 워크플로우가 아는 유일한 계약
        ├─ ModelLoopExecutor        모델 호출 + 도구 루프
        │     ├─ ModelClient        공급사 프로토콜 (OpenAI / Claude / Gemini)
        │     └─ Credential         API Key 또는 구독 OAuth
        └─ RuntimeExecutor          향후 Agent Runtime (M0에서는 구현하지 않음)
```

- **워크플로우는 공급사, 인증 방식, 과금 경로를 모른다.** 연결은 사용자가 고르고 조립부가 주입한다.
- Agent Runtime은 `Credential`로 넣지 않는다. 약관상 런타임을 원시 모델 프록시로 쓸 수 없고, 토큰도 런타임이 소유하기 때문이다. 그래서 한 단계 위인 `TaskExecutor`에서 교체한다.

### 3.2 계약 초안

`ModelProvider`를 인증 수명주기와 추론으로 나누는 안을 **채택한다.** API Key에는 로그인, 갱신, 플랜 사용량 개념이 없어서 지금 인터페이스를 쓰면 빈 메서드가 생긴다.

```ts
type ConnectionId = 'openai-api' | 'anthropic-api' | 'gemini-api' | 'openai-chatgpt-oauth';

interface Credential {
  readonly kind: 'api-key' | 'subscription-oauth';
  status(): Promise<CredentialStatus>;
  /** 헤더를 붙인다. 토큰이나 키를 반환하지 않는다. */
  applyTo(headers: Headers): Promise<void>;
  /** 401 뒤 처리. API Key는 항상 'stop', OAuth는 갱신 후 1회만 'retry'. */
  onUnauthorized(): Promise<'retry' | 'stop'>;
  disconnect(): Promise<DisconnectResult>;
}
interface ApiKeyCredential extends Credential { set(key: string): Promise<void> }
interface OAuthCredential extends Credential { signIn(): Promise<SessionSummary> }

interface ModelClient {
  listModels(): Promise<ModelInfo[]>;
  stream(req: ChatRequest): AsyncIterable<ModelEvent>;
}
interface ChatRequest {
  model: string;
  turns: Turn[];
  tools?: ToolDefinition[];
  maxOutputTokens: number;      // 필수. 비용 상한 계산에 사용
}
interface AssistantTurn {
  text: string;
  toolCalls: ToolCall[];
  providerState: unknown;       // 공급사 원본 출력. 워크플로우는 열어보지 않고 그대로 돌려보냄
}
interface Usage { inputTokens: number; outputTokens: number; cachedInputTokens?: number }
```

- 공용 오류(`ProviderError`, `BudgetError`, `GateClosedError`)는 `providers/types.ts`가 아니라 의존성이 없는 `src/main/core/`에 둔다.
- 도구 스키마 변형 A/B는 구독 모듈의 내부 옵션으로 옮긴다. 워크플로우와 공용 도구 루프에는 나타나지 않는다.

### 3.3 연결 정책

연결마다 정책 객체를 하나씩 만들고, 각각 **별도의 guarded fetch**를 만든다. OpenAI API Key와 구독 OAuth는 같은 `api.openai.com/v1/responses`를 쓰므로 호스트나 경로로는 둘을 구분할 수 없다.

```ts
interface ConnectionPolicy {
  id: ConnectionId;
  hosts: readonly string[];
  isOpen(): boolean;                                       // 이 연결의 게이트만 확인
  classify(method: string, path: string): 'catalog' | 'auth' | 'inference' | 'deny';
  budget: RequestBudget;                                   // 이 연결의 카운터만 증가
}
```

- 분류표에 없는 요청은 `deny`로 막는다. 새 POST 경로가 상한을 우회하지 못한다.
- 검사 순서: https와 호스트 → 게이트 → 분류 → 예산 예약 → 전송. 게이트가 닫혀 있으면 카운터는 늘지 않는다.

### 3.4 게이트 분리

| 게이트 | 여는 방법 | 기본값 | 열리는 범위 |
| --- | --- | --- | --- |
| 구독 OAuth(기존) | `AI_LAB_ALLOW_LIVE`의 기존 값 | 닫힘(보류) | `openai-chatgpt-oauth`만 |
| API(신설) | `AI_LAB_ALLOW_API=USER_APPROVED_COST:openai,anthropic,gemini` | 닫힘 | 이름을 적은 공급사만 |

- 값이 조금이라도 다르거나 모르는 이름이 있으면 전부 닫힌다.
- 게이트가 열려도 앱에서 모델과 예상 비용을 확인해야 추론 버튼이 켜진다.
- 환경변수에는 **승인 표시만** 넣는다. 키는 넣지 않는다.
- 서로 독립임을 증명하는 테스트는 [11 문서 4.2](./11-API-Key-비용-및-테스트계획.md)에 있다.

### 3.5 과금 경로 고정

- 실행 하나는 연결 하나에 고정된다. 실행 중에는 연결을 바꿀 수 없다.
- 키 누락, 401, 402, 429, 5xx 어느 경우에도 다른 공급사, 모델, 인증 방식으로 넘어가지 않는다. 오류를 보여 주고 멈춘다.
- 자동 재시도는 0회다. 다시 실행하려면 사용자가 누르고, 그 요청도 상한에 포함된다. 구독 경로의 기존 401 갱신 후 1회 재시도는 유지한다.

### 3.6 인증을 바꿔도 워크플로우가 같다는 증명

1. 같은 계약 테스트를 연결 4개(API Key 3개, 구독 OAuth 모의 1개)로 반복한다. 모두 로컬 모의 서버를 쓴다.
2. 네 연결의 정규화된 결과(최종 문장, 도구 이름과 인자, 종료 상태)가 같은지 비교한다. 토큰 수와 요청 ID는 비교하지 않는다.
3. 워크플로우 파일이 공급사·인증 모듈을 import하지 않는지 린트로 막는다.
4. `openai-api`와 `openai-chatgpt-oauth`를 바꿀 때 조립부의 연결 ID만 달라지는지 확인한다.

이 증명은 모의 증거(MOCK)다. 실제 서버의 동작은 실측으로만 판정한다.

## 4. API Key 취급

| 단계 | 규칙 |
| --- | --- |
| 입력 | 사용자가 MacBook 앱의 비밀번호형 입력란에 직접 넣는다. 저장 요청 직후 입력란을 비운다 |
| 전달 | 화면 → main으로 한 번만 보낸다. **되돌려 보내는 IPC는 만들지 않는다.** 화면에는 "저장됨/없음", 저장 시각만 보인다(끝자리도 표시하지 않음) |
| 저장 | `safeStorage`로 암호화해 `userData/api-credentials/`에 둔다. 평문 백엔드면 저장을 거부한다. 구독용 `credentials/`와 섞지 않는다 |
| 사용 | 요청 직전에 복호화해 헤더에만 넣는다. URL 쿼리, 로그, 오류, 결과 파일에 넣지 않는다 |
| 확인 | 모델 목록 GET으로 확인한다. 토큰을 쓰는 추론은 하지 않는다. API 게이트가 열려 있어야 한다 |
| 교체 | 새 키 저장이 성공한 뒤 기존 파일을 바꾼다. 실패하면 기존 키를 유지한다 |
| 삭제 | 로컬 파일과 메모리의 키를 지운다. **공급사 서버의 키는 폐기되지 않으므로** 콘솔에서 폐기하라고 안내한다 |
| 금지 | 환경변수, `.env`, 소스, 명령행 인자, 다른 앱의 설정에서 키를 읽지 않는다 |

Claude 키가 조직 범위면 워크스페이스 ID가 필요하다. PoC는 **워크스페이스 하나로 제한된 키**를 안내하고 ID 입력란은 만들지 않는다.

### 4.1 최종 제품의 키 위치 (M1 결정 사항)

| 기준 | A. 개인 앱에 키 보관 | B. 중앙 서버가 중계 |
| --- | --- | --- |
| 키 유출 범위 | 직원 PC마다 노출 지점이 생긴다 | 서버 한 곳에서 관리한다 |
| 공식 문서 | OpenAI는 앱에 키 노출 금지. Gemini는 백엔드 프록시 권고 | 권고와 일치 |
| 기관 키 공유 | OpenAI의 키 양도·공유 제한과 충돌할 위험 | 직원에게 키를 주지 않음 |
| 사용자별 권한·감사·상한 | 앱을 믿어야 하므로 약함 | 서버에서 강제 가능 |
| 퇴직·분실 대응 | PC마다 삭제하고 키를 교체해야 함 | 계정만 차단 |
| 운영 부담 | 작음 | 서버 운영, 보안성 검토, 장애 대응 필요 |

**추천은 B다.** A는 이 M0처럼 개발자가 자기 키를 쓰는 검증에만 적합하다. Claude는 macOS 앱에서 키 없이 쓰는 [App Attest](https://platform.claude.com/docs/en/manage-claude/app-attest)를 제공하지만, Swift용 베타이고 직원 개인을 구분하지 못해 기관 권한 관리를 대신하지 못한다. M0에서는 서버를 만들지 않는다.

## 5. 덜 분리된 13건의 처리

[02 문서 12.7](./02-구현계획서.md)의 목록을 `9199ebf` 코드에서 모두 확인했다. **12건을 이번 M0에서 풀고 1건(12번)은 그대로 지킬 제약으로 둔다.**

| # | 위치 | 코드에서 확인한 내용 | 결정 | 단계 |
| --- | --- | --- | --- | --- |
| 1 | `main/index.ts` | 구독 클래스와 파일 이름을 직접 고정. 레지스트리를 import하는 곳 없음 | 푼다. 연결 레지스트리로 조립. 파일 이름은 유지 | A2 |
| 2 | `main/ipc.ts` | 구체 클래스 타입, 구독 모듈의 `describeProviderError`, `chatgpt:*` 채널 | 푼다. 연결 ID를 받는 공용 채널 | A2 |
| 3 | `lab/runner.ts` | 구독 모듈의 `ProviderHttpError`, `PLAN_USAGE_SCOPE`, 한도 코드, A/B 로직 | 푼다. 공용 실행과 구독 전용 검사를 분리 | A2 |
| 4 | `lab/toolLoop.ts` | 구독 모듈의 `ToolVariant` import | 푼다. 변형은 구독 모듈 내부로 이동 | A2 |
| 5 | `net/inferenceBudget.ts`, `net/http.ts` | `/v1/responses`와 5/7회 고정. OpenAI API 호출도 같은 카운터에 걸림 | **먼저 푼다** | **A1** |
| 6 | `openai-chatgpt/adapter.ts` | `InferenceBudgetError`를 `net/`에서 역으로 import(4행, 310행) | 푼다. 공용 오류로 이동 | A1 |
| 7 | `providers/types.ts` | 로그인과 추론이 한 인터페이스. 구독 전용 복구값 포함 | 푼다(3.2) | A2 |
| 8 | `shared/types.ts`, `eligibility.ts` | API Key 연결과 적격성 행 없음 | 푼다. 연결 ID와 4개 행 추가 | A2 |
| 9 | `shared/ipc.ts`, `preload`, `App.tsx` | 구독 전용 필드와 단일 패널 | 푼다. 연결 선택 화면. 구독 패널은 "보류"로 표시 | A3 |
| 10 | `live/gate.ts`, `lab/results.ts` | 구독 게이트가 모든 원격 요청과 LIVE 기록에 적용 | **먼저 푼다** | **A1** |
| 11 | `tests/unit/stubs.test.ts` | API Key 환경변수 이름 3개를 금지 | **먼저 바꾼다**(5.2) | **A1** |
| 12 | 저장 파일 | 이름과 형식을 바꾸면 기존 세션이 깨짐 | **그대로 둔다**(5.3) | 전 단계 |
| 13 | 경계 규칙 없음 | ESLint에 import 제한 없음 | 푼다(5.4) | A2 |

12.7의 권고 ⑤(구독 모듈 폴더 이름 변경)는 **하지 않는다.** 동작 이득 없이 PR #2와의 충돌만 커진다.

### 5.1 상한 분리

- 구독: `lab/inference-budget.json`, 기본 5회, 변형 A 거부 시에만 7회. **이름, 형식, 규칙을 바꾸지 않는다.** 기존 테스트를 그대로 통과해야 한다.
- API: `lab/api-budget.<연결 ID>.json`에 연결별 횟수와 금액을 저장한다. 구독 카운터를 읽거나 늘리지 않는다.
- 공통으로 쓰는 직렬화, 원자적 저장, 실패 시 차단 로직만 함께 쓴다.

### 5.2 정적 검사 개정

지금 검사의 뜻은 "API Key 경로가 없다"이다. 새 뜻은 "**키를 환경변수나 코드에서 읽지 않는다**"이다. 검사를 없애지 않고 넓힌다.

- 환경변수 이름 금지는 유지하고 `OPENAI_API_KEY`도 추가한다. 앱 코드에 이 이름이 나올 이유가 없다.
- `process.env` 사용은 허용 목록(`AI_LAB_ALLOW_LIVE`, `AI_LAB_ALLOW_API`, `AI_LAB_MODEL`, `ELECTRON_RENDERER_URL`)만 통과시킨다.
- 소스에 실제 키 형태의 문자열과 공급사 SDK import가 없는지 검사한다.
- 다른 앱의 자격증명 경로, `child_process`, `keytar` 등 기존 금지는 그대로 둔다.
- 동작 검사를 추가한다. 환경변수에 가짜 키를 넣어도 "키 없음"으로 멈추고 요청이 0건이어야 한다.

### 5.3 저장 파일

| 파일 (`userData/`) | 처리 |
| --- | --- |
| `credentials/`, `chatgpt-host.json`, `results/chatgpt.local.json`, `lab/inference-budget.json` | 이름과 형식 유지. API 코드가 읽거나 쓰지 않음 |
| `api-credentials/` | 신규. 암호화된 API Key |
| `results/api-openai.local.json`, `api-anthropic.local.json`, `api-gemini.local.json` | 신규. 연결별 결과 |
| `lab/api-budget.<연결 ID>.json` | 신규. 횟수와 금액만 저장 |

### 5.4 모듈 경계 린트

추가 패키지 없이 ESLint `no-restricted-imports`를 폴더별로 적용한다.

| 폴더 | import 금지 |
| --- | --- |
| `workflow/` | `providers/*`, `credentials/*`, `net/*`, `live/*`, `electron` |
| `lab/`, `ipc.ts` | `providers/openai-chatgpt/*`와 각 API 어댑터의 내부 파일 |
| `providers/<공급사>/` | 다른 공급사 폴더, `lab/`, `credentials/`의 구현 파일 |
| `core/` | 앱의 다른 모든 폴더 |
| `renderer/` | `main/*` |

조립부(`main/index.ts`)만 구체 구현을 import할 수 있다. 규칙이 실제로 위반을 잡는지 일부러 위반한 예제로 테스트한다.

## 6. 작업 단계

각 단계는 CI(타입 검사, 린트, 테스트, 빌드, 스모크)를 통과해야 끝난다. 구독 테스트 180개 중 의미를 바꾸는 것은 5.2의 정적 검사뿐이다.

| 단계 | 산출물 | 완료 기준 |
| --- | --- | --- |
| **A0 계획** (이번) | 문서 09~12, 01~03 개정 | 사용자 승인 |
| **A1 막힌 곳 풀기** | 연결 정책, API 게이트, 카운터 분리, 정적 검사 개정, 공용 오류 | API 게이트를 열어도 구독 요청 0건. 구독 5/7회 테스트 그대로 통과. 두 카운터가 서로 영향 없음 |
| **A2 계약 분리** | `core/`, `Credential`·`ModelClient`·`TaskExecutor`, 연결 레지스트리, 공용 IPC, 경계 린트 | 구독 OAuth가 새 계약에서 기존 모의 테스트 통과. 린트가 위반 예제를 잡음 |
| **A3 키와 비용 화면** | 키 입력·교체·삭제, 마스킹 확장, 금액 상한, 비용 확인 화면 | 로그·결과·IPC 응답·저장 파일에서 가짜 키 0건. 상한 초과 요청 0건 |
| **A4 API 어댑터 3개** | OpenAI, Claude, Gemini 어댑터와 모의 서버 | 공급사별 텍스트·스트리밍·이미지·도구·오류 모의 테스트 통과 |
| **A5 계약 증명** | 연결 4개 공통 계약 테스트, 모의 결과 문서, macOS 실행 안내 | 네 연결의 정규화 결과 일치. 자동 전환 0건. 스모크 통과 |
| **STOP** | 실측 전 최종 비용 보고 | **사용자의 비용 승인, 콘솔 한도 설정, 키 입력** |
| **A6 최소 실측** | 공급사별 LIVE 결과 | [11 문서](./11-API-Key-비용-및-테스트계획.md)의 횟수와 금액 안에서 PASS/FAIL 기록 |
| **A7 M0 보고** | 결과표, 미검증 목록, M1 판단 근거 | 사용자 승인 전에는 M1을 구현하지 않음 |

A1이 끝나야 A2~A4를 시작할 수 있다. A4의 세 어댑터는 서로 독립이다. 한 공급사가 막혀도 나머지는 계속한다.

## 7. 위험과 대응

| 위험 | 대응 |
| --- | --- |
| 가격이나 모델이 바뀜 | 가격표에 확인일을 넣고 실측 직전에 다시 확인. 가격표에 없는 모델은 차단 |
| 스트림이 끊겨 사용량을 모름 | 예약한 최대 금액을 쓴 것으로 처리 |
| 콘솔 한도가 늦게 적용됨 | 앱 상한을 1차 방어로 두고 자동 충전을 끔 |
| A2 구조 변경으로 구독 기능이 깨짐 | 구독 모의 테스트를 매 단계 실행 |
| PR #2가 다시 바뀜 | 이 브랜치를 새 헤드로 리베이스. PR #2에는 푸시하지 않음 |

## 8. 구현 결과와 남은 분리 작업 (2026-12-26)

- API 경로(`src/main/api/`)는 새로 만들었고, 구독 모듈과 저장소·게이트·카운터·결과 파일을 공유하지 않는다. 5·6·8·10·11·12번은 반영했다.
- 3·4번을 반영했다. `lab/runner.ts` 는 공용 `ProviderHttpError` 만 쓰고, 플랜 사용 scope 문구는 구독 모듈의 `usageInfo` 가 만든다. 도구 스키마 변형은 `OpenAIChatGPTProvider.setToolVariant` 가 요청에 넣고, `lab/toolLoop.ts` 는 변형을 모른다. 구독 항목 1·7·8·9, `subscription_sharing_*` 한도 처리, 변형 A/B 순서는 기존 구독 검사 항목이라 러너에 남아 있다. 요청 형식은 구독 모듈 안에 있다.
- 2번은 부분 반영이다. `ipc.ts` 는 구체 클래스와 구독 모듈의 오류 요약 대신 `ModelProvider` 와 공용 `describeProviderError` 를 쓴다. 채널 이름 `chatgpt:*` 는 기존 화면과 스모크를 유지하려고 그대로 둔다.
- 13번의 구독 쪽 규칙을 넣었다. `lab/` 와 `ipc.ts` 는 구독 모듈과 API 어댑터를 import 하지 못한다. 정적 검사도 같은 경계를 확인한다.
- 7번은 구독 러너에 반영했다. `LabRunner` 는 로그인·세션을 `CredentialSession` 으로, 모델 목록과 추론을 `InferenceClient` 로 받는다. `ModelProvider` 는 두 계약을 함께 구현하는 기존 구독 클래스를 위해 남겨 두었다.
- 1·9번은 구독 경로에서 아직 남아 있다. 조립부는 구독 클래스를 직접 만들고, 구독 화면은 기존 패널이다. 채널 이름 `chatgpt:*` 도 그대로다. API 경로는 연결과 화면을 이미 분리했다.
- 4개 연결 공통 계약 시험을 추가했다. 구독 OAuth 와 API 3개가 텍스트·이미지·도구에서 같은 정규화 결과를 내고, 한 연결이 실패해도 다른 과금 경로로 요청이 가지 않는다.
