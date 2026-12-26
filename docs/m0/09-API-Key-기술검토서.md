# M0 공식 API Key 방식 기술검토서 (OpenAI · Claude · Gemini)

- 문서 상태: 계획 단계 산출물. **실제 API 호출 0건, 키 사용 0건.** 아래 내용은 모두 공식 문서(DOC) 근거이며 PASS 근거가 아니다.
- 확인일: **2026-12-26 (KST)**. 표에 따로 적지 않은 URL의 확인일도 같다.
- 배경: 사용자가 2026-12-26에 PoC를 공식 API Key 기반으로 진행하기로 결정했다. 구독 방식 검토([01](./01-공식문서-기술검토서.md))는 지우지 않고 **보류**로 보존한다.
- 관련: [구현계획 10](./10-API-Key-구현계획서.md), [비용·테스트 계획 11](./11-API-Key-비용-및-테스트계획.md), [로드맵 12](./12-개발-로드맵.md)

## 1. 결론

1. 3사 모두 공식 API Key 인증을 제공하고, 텍스트·스트리밍·이미지·도구 호출·사용량 필드가 공식 문서에 있다. 한국은 3사의 제공 지역 목록에 모두 있다.
2. 기관용 배포는 3사 모두 `CONDITIONAL`이다. 기관 명의 계약, 데이터 처리 조건, 사람의 검토, 키를 앱에 배포하지 않는 구조가 조건이다. 국내 법령과 보안성 검토는 이 문서에서 확인하지 않았다.
3. Gemini는 **유료 프로젝트의 키만** 쓴다. 무료 사용은 입력과 응답이 제품 개선에 쓰이고 사람이 볼 수 있다.
4. OpenAI와 Gemini는 응답을 기본으로 저장한다. 모든 요청에 `store: false`를 넣는다.
5. 호출은 SDK 대신 직접 HTTP로 한다(6장).

### 1.1 3축 판정

| 연동 방식 | ① 인증 기술 적격성 | ② 실제 동작 | ③ 기관용 배포 적격성 |
| --- | --- | --- | --- |
| OpenAI / API Key | **ALLOWED_BY_DOC** | NOT_TESTED | **CONDITIONAL** |
| Claude / API Key | **ALLOWED_BY_DOC** | NOT_TESTED | **CONDITIONAL** |
| Gemini / API Key(유료 프로젝트) | **ALLOWED_BY_DOC** | NOT_TESTED | **CONDITIONAL** |
| Gemini / API Key(무료 사용) | **ALLOWED_BY_DOC** | NOT_TESTED | **BLOCKED** (개인정보·기밀 제출 금지 문구) |

구독 방식의 판정은 바뀌지 않는다([01 문서 10.5](./01-공식문서-기술검토서.md)). API Key가 허용된다고 구독 연동의 적격성이 올라가지 않는다.

## 2. 인증과 엔드포인트

| 항목 | OpenAI | Claude | Gemini |
| --- | --- | --- | --- |
| 호스트 | `api.openai.com` | `api.anthropic.com` | `generativelanguage.googleapis.com` |
| 인증 헤더 | `Authorization: Bearer` | `Authorization: Bearer` (`x-api-key`는 구형 대체 수단) | `x-goog-api-key` |
| 추가 필수 헤더 | 없음 | `anthropic-version: 2026-10-21`. 키 범위가 조직이면 `anthropic-workspace-id`도 필요 | 없음 |
| 모델 목록 | `GET /v1/models` | `GET /v1/models` | `GET /v1beta/models` |
| 추론 | `POST /v1/responses` | `POST /v1/messages` | `POST /v1/interactions` |
| 출처 | [API overview](https://developers.openai.com/api/reference/overview.md) | [API overview](https://platform.claude.com/docs/en/api/overview), [versions](https://platform.claude.com/docs/en/api/versioning) | [API key](https://aistudio.google.com/docs/api-key.md), [API versions](https://aistudio.google.com/api-reference/api-versions.md) |

원문과 주의점:

- **OpenAI**: "Don't share it with others or expose it in any client-side code such as browsers or apps."
- **Claude**: `x-api-key`는 "Legacy fallback for `Authorization`."로 적혀 있다. API 버전 `2026-10-21`부터 `temperature`, `top_p`, `top_k`를 보내면 400이다. PoC는 이 필드를 보내지 않는다.
- **Gemini 키 종류**: "Starting May 28, 2026, all new API keys created in Google AI Studio are automatically created as auth keys." 제한 없는 표준 키는 거부된다. 새 키는 활성화까지 최대 1분이 걸려 처음에 401이 날 수 있다.
- **Gemini 호출 방식**: Interactions API가 "the recommended interface for all new projects"이고 `generateContent`는 "now considered legacy"이다. 그래서 Interactions API를 쓴다. `v1`에서 정식 제공된다.
- **Gemini 모델 목록의 한계**: 모델 목록이 성공해도 추론이 된다는 보장은 없다. 원문은 이 요청이 "only validate that your API key exists and don't check project tier eligibility or billing status"라고 적는다([troubleshooting](https://aistudio.google.com/docs/troubleshooting.md)). 키 확인 화면에 이 차이를 표시한다.

## 3. 기능별 형식

| 항목 | OpenAI Responses | Claude Messages | Gemini Interactions |
| --- | --- | --- | --- |
| 스트리밍 | `stream: true`, SSE. `response.output_text.delta` → `response.completed` | `stream: true`, SSE. `message_start` → `content_block_*` → `message_delta` → `message_stop` | `stream: true`, SSE. `interaction.created` → `step.start/delta/stop` → `interaction.completed` → `[DONE]` |
| 이미지 | `input_image`(data URL) | `image` 블록(base64) | `image`(base64 `data`, `mime_type`). 요청 전체 20MB 이하 |
| 도구 정의 | `tools[].type=function` | `tools[]`의 `input_schema` | `tools[].type=function`, `parameters` |
| 도구 호출 | `function_call` 항목 | `stop_reason: tool_use`, `tool_use` 블록 | 상태 `requires_action`, `function_call` 단계 |
| 도구 결과 | `function_call_output` | `tool_result` 블록(user 메시지의 맨 앞) | `function_result` 단계 |
| 최대 출력 | `max_output_tokens`(추론 토큰 포함) | `max_tokens`(필수, 추론 토큰 포함) | `generation_config.max_output_tokens` |
| 추론 줄이기 | `reasoning.effort: none`(`gpt-6-luna` 지원) | `thinking: {"type":"disabled"}`(Haiku 5.5는 effort `high` 이하에서 허용) | `thinking_level: minimal`(완전히 끄지는 못함) |
| 저장 끄기 | `store: false`(기본 `true`) | 해당 없음(대화 내용은 기본 미보관) | `store: false`(기본 `true`) |

출처: [OpenAI streaming](https://developers.openai.com/api/docs/guides/streaming-responses.md), [function calling](https://developers.openai.com/api/docs/guides/function-calling.md), [images](https://developers.openai.com/api/docs/guides/images-vision.md), [reasoning](https://developers.openai.com/api/docs/guides/reasoning.md) · [Claude streaming](https://platform.claude.com/docs/en/build-with-claude/streaming), [tool results](https://platform.claude.com/docs/en/agents-and-tools/tool-use/handle-tool-calls), [vision](https://platform.claude.com/docs/en/build-with-claude/vision), [effort](https://platform.claude.com/docs/en/build-with-claude/effort) · [Gemini streaming](https://aistudio.google.com/docs/streaming.md), [function calling](https://aistudio.google.com/docs/function-calling.md), [images](https://aistudio.google.com/docs/image-understanding.md), [thinking](https://aistudio.google.com/docs/thinking.md)

**설계에 영향을 주는 점:** 저장을 끄면 도구 호출 2번째 턴에 이전 모델 출력을 그대로 돌려보내야 한다. Gemini는 `thought`와 `function_call` 단계를 "exactly as received" 보내라고 한다. 그래서 공용 메시지 형식에 공급사 원본 출력을 담는 불투명 필드를 둔다([10 문서 3.2](./10-API-Key-구현계획서.md)).

### 3.1 사용량 필드

| 공급사 | 입력 | 출력(과금 기준) | 캐시 |
| --- | --- | --- | --- |
| OpenAI | `usage.input_tokens` | `usage.output_tokens`(`reasoning_tokens` 포함) | `input_tokens_details.cached_tokens`, `cache_write_tokens` |
| Claude | `input_tokens` + `cache_creation_input_tokens` + `cache_read_input_tokens` | `output_tokens`(추론 포함, "authoritative total used for billing") | 왼쪽의 캐시 필드 |
| Gemini | `total_input_tokens` | `total_output_tokens` + `total_thought_tokens` | `total_cached_tokens` |

- Gemini 공식 예시는 전체 346 = 입력 11 + 출력 90 + 추론 245다. 추론 토큰을 더하지 않으면 비용을 적게 계산한다.
- Claude 스트리밍의 `message_delta` 사용량은 누적값이므로 더하지 않고 마지막 값을 쓴다.

### 3.2 오류와 한도

| 상황 | OpenAI | Claude | Gemini |
| --- | --- | --- | --- |
| 잘못된 키 | 401 | 401 `authentication_error` | 401 `authentication` |
| 권한·지역 | 403 | 403 `permission_error` | 403 `permission_denied` |
| 잔액 부족 | 429 `credit_balance_exhausted` | 402 `billing_error` | 402 `payment_required` |
| 사용자가 정한 지출 한도 | 429 `project_spend_limit_exceeded` 등 | **400** `invalid_request_error` | 429(지출 기반 속도 제한 포함) |
| 속도 제한 | 429 | 429 `rate_limit_error` | 429 `rate_limit_exceeded` / `quota_exceeded` |
| 과부하 | 503 `server_is_overloaded` | 529 `overloaded_error` | 503 `service_unavailable` |

- 상태 코드만으로 분류하면 안 된다. Claude의 사용자 지정 한도는 400이고, 등급 한도는 429와 `error.details.error_code: enforced_spend_limit_reached`다.
- 스트림은 HTTP 200 뒤에도 오류 이벤트를 보낼 수 있다(3사 공통).
- 출처: [OpenAI errors](https://developers.openai.com/api/docs/guides/error-codes.md), [Claude errors](https://platform.claude.com/docs/en/api/errors), [Claude rate limits](https://platform.claude.com/docs/en/api/rate-limits), [Gemini errors](https://aistudio.google.com/docs/api-errors.md), [Gemini rate limits](https://aistudio.google.com/docs/rate-limits.md)

## 4. 가격 (표준 요금, 1M 토큰당 USD)

| 모델 | 입력 | 출력 | 비고 |
| --- | --- | --- | --- |
| `gpt-6-luna` (**PoC 추천**) | 0.10 | 0.50 | 캐시 쓰기 0.125 |
| `gpt-6.1-terra` | 1.00 | 5.00 | |
| `claude-haiku-5-5` (**PoC 추천**) | 0.10 | 0.50 | 프롬프트 10만 토큰 이하 |
| `claude-sonnet-5-6` | 2.00 | 10.00 | 추론을 끌 수 없음 |
| `gemini-3.5-flash-lite` (**PoC 추천**) | 0.30 | 2.50 | 출력에 추론 토큰 포함. 종료일 미발표 |
| `gemini-3.1-flash-lite` | 0.25 | 1.50 | 더 싸지만 **2027-05-07 종료 예정** |
| `gemini-helium` | 1.50 | 7.50 | |

출처: [OpenAI pricing](https://developers.openai.com/api/docs/pricing.md), [GPT-6 Luna](https://developers.openai.com/api/docs/models/gpt-6-luna.md), [Claude pricing](https://platform.claude.com/docs/en/about-claude/pricing), [Haiku 5.5](https://platform.claude.com/docs/en/models/haiku-5-5/overview), [Gemini pricing](https://aistudio.google.com/docs/pricing.md), [Gemini deprecations](https://aistudio.google.com/docs/deprecations.md)

API 사용료는 ChatGPT·Claude·Google AI 구독과 별도로 청구된다고 보고 계획한다. 예외로 Claude Max·Ultra·Team 플랜에는 월간 API 크레딧이 있다. Free·Pro·Enterprise는 대상이 아니다([출처](https://platform.claude.com/docs/en/about-claude/api-credits-for-subscribers)).

## 5. 데이터와 사용 조건

### 5.1 보관과 학습 이용

| 항목 | OpenAI | Claude | Gemini 유료 | Gemini 무료 |
| --- | --- | --- | --- | --- |
| 학습·개선 이용 | 기본 이용 안 함(동의 시에만) | 이용 안 함 | 제품 개선에 이용 안 함 | **이용함. 사람이 읽을 수 있음** |
| 오남용 감시 보관 | 최대 30일 | 대화 내용 기본 미보관. 일부 모델은 30일 | 55일 | 55일 |
| 응답 저장 기본값 | 저장(30일 이상) | 없음 | 저장(55일) | 저장(1일) |
| PoC 조치 | `store: false` | 30일 보관 대상 모델은 쓰지 않음 | `store: false` | **사용하지 않음** |

원문:

- OpenAI: "data sent to the OpenAI API is not used to train or improve OpenAI models (unless you explicitly opt in to share data with us)." ([your data](https://developers.openai.com/api/docs/guides/your-data.md))
- Claude: "Anthropic may not train models on Customer Content from Services." ([Commercial Terms B](https://www.anthropic.com/legal/commercial-terms)), "Conversation content (your prompts and Claude's outputs) is not retained by default." ([data retention](https://platform.claude.com/docs/en/manage-claude/api-and-data-retention))
- Gemini 유료: "Google doesn't use your prompts … or responses to improve our products" ([terms](https://aistudio.google.com/docs/terms.md))
- Gemini 무료: "human reviewers may read, annotate, and process your API input and output." / "Do not submit sensitive, confidential, or personal information to the Unpaid Services." (같은 문서)
- Gemini 유료의 기준: "Your access to Gemini API is a "Paid Service" only when accessing the API through a Cloud Project associated with an active billing account."
- Gemini 처리 위치: "may be stored transiently or cached in any country in which Google or its agents maintain facilities." 보관 기간 출처는 [usage policies](https://aistudio.google.com/docs/usage-policies.md), [Interactions 저장](https://aistudio.google.com/docs/interactions-overview.md).

`store: false`는 응답 저장만 끈다. 오남용 감시용 보관은 그대로 남는다.

### 5.2 기관·공공, 연령, 지역

| 항목 | OpenAI | Claude | Gemini |
| --- | --- | --- | --- |
| 기관·공공 사용 | Services Agreement가 기업·개발자에게 적용. 16.14에 "Government Entities" 조항(국내외 정부기관 포함) | Commercial Terms: 조직 대상, "not for consumer use" | "for professional or business purposes, not for consumer use" |
| 앱 최종 사용자 제공 | 2.2에서 Customer Application 제공 허용 | A.1에서 자체 제품에 사용 허용 | 약관 범위에서 허용 |
| 연령 | 미성년자는 보호자 동의 필요 | 미성년자 대상 제품은 추가 지침 | **18세 이상만.** 18세 미만이 접근할 만한 서비스에 사용 금지 |
| 한국 | 제공 지역 | 제공 지역 | 제공 지역 |
| 키 양도·공유 | 3.3(g): 제3자와 API 키 매매·양도 금지. 3.1: 계정 자격증명 공유 금지 | 계정 활동 전체에 책임 | 키를 비밀번호처럼 관리 |

출처: [OpenAI Services Agreement](https://openai.com/policies/services-agreement/), [Anthropic Commercial Terms](https://www.anthropic.com/legal/commercial-terms), [Gemini API terms](https://aistudio.google.com/docs/terms.md), 지역: [OpenAI](https://developers.openai.com/api/docs/supported-countries.md) · [Claude](https://platform.claude.com/docs/en/api/supported-regions) · [Gemini](https://aistudio.google.com/docs/available-regions.md)

**필수교육 업무에 특히 걸리는 조건:** 3사 모두 교육·고용 관련 결정을 사람의 검토 없이 자동화하지 못하게 한다.

- OpenAI: 사람 검토 없는 "automation of high-stakes actions in sensitive areas" 금지. 분야에 education, employment, essential government services 포함([Usage Policies](https://openai.com/policies/usage-policies/)).
- Claude: 근로자의 "performance or behavior" 평가와 징계, 자격 관련 판단은 자격 있는 사람의 검토와 AI 사용 고지가 필요([Usage Policy](https://www.anthropic.com/legal/aup)).
- Gemini: 고용 등 고위험 분야에서 사람 감독 없이 권리에 중대한 악영향을 주는 자동 결정 금지([Prohibited Use Policy](https://policies.google.com/terms/generative-ai/use-policy)). 이 정책은 **2027-01-05에 개정 예정**이므로 M1 전에 다시 확인한다.

따라서 미이수자 제재, 인사 반영 같은 결정은 AI가 확정하지 않고 담당자가 승인하는 구조여야 한다. 이수 현황 조회와 안내문 초안 작성은 이보다 위험이 낮다.

### 5.3 확인하지 않은 것

- 개인정보보호법의 국외 이전, 공공기관 보안성 검토, 클라우드 보안인증, 교육청 내부 규정. M1 전에 기관의 개인정보·정보보안 담당자 확인이 필요하다.
- 각 사의 데이터 처리 부속서(DPA) 전문과 기관 구매 계약 조건.

## 6. SDK와 직접 HTTP 비교

공식 SDK는 모두 Apache-2.0이라 라이선스 문제는 없다. 2026-12-26 npm 배포본과 저장소 LICENSE로 확인했다.

| 항목 | `openai` 7.82.1 | `@anthropic-ai/sdk` 1.25.0 | `@google/genai` 3.12.0 | 직접 HTTP |
| --- | --- | --- | --- | --- |
| 자동 재시도 기본값 | 2회 | 2회 | 재시도 옵션을 켜면 기본 총 5회 시도 | 없음 |
| 환경변수 키 자동 사용 | 있음 | 있음 | 있음 | 없음 |
| fetch 교체 | 가능 | 가능 | 가능 | 기존 guarded fetch 사용 |
| 압축 해제 크기 | 약 26MB | 약 23MB | 약 14MB | 0 |

**선택: 직접 HTTP.**

1. OpenAI와 Claude SDK는 기본 설정에서 실패한 요청을 스스로 다시 보낸다. 끌 수는 있지만, 설정을 빠뜨리면 사용자가 모르는 요청이 생긴다.
2. SDK는 환경변수의 키를 자동으로 읽는다. "키를 환경변수에서 읽지 않는다"는 원칙과 맞지 않는다.
3. 공급사마다 쓰는 경로가 모델 목록과 추론 두 개뿐이다. 전송 직전 검사(`net/http.ts`)와 SSE 파서가 이미 있다.

단점은 API 변경을 직접 따라가야 한다는 것이다. 문서 확인일을 코드의 공급사 설정에 남기고, 응답 해석기는 모르는 이벤트를 무시하게 만든다. M1에서 중앙 서버가 호출을 맡으면 SDK 사용을 다시 검토한다.
