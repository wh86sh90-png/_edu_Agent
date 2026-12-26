# OpenAI 공식 사용 적격성 확인 — 신청서·서면 문의 초안

> **초안(DRAFT) 전용. 어디에도 제출하거나 발송하지 않았다.** 제출·발송은 사용자(기관 책임자)가 직접 한다.
> 대괄호 `[ ]` 는 사용자가 채울 값이다. **실제 양식 필드는 원문에서 확인하지 못했으므로(V-14) 아래 신청서 항목은 추정**이며, 양식을 열어 본 뒤 맞춰야 한다.
> 기준일: 2026-12-26 (KST). 근거 원문: [01 기술검토서](./01-공식문서-기술검토서.md) 10.2

## 1. 왜 필요한가 (한 문단 요약)

OpenAI 문서는 "Sign in with ChatGPT"의 ChatGPT 플랜 사용을 "오픈소스 프로젝트, 로컬에서 실행되는 개인 프로젝트, 선별된 비공개 앱"에 제공한다고 쓰며, 유료·원격 호스팅 앱은 interest form 으로 접근을 요청하라고 한다. 우리 최종 목표(교육청 소속 교직원 대상 필수교육 관리 시스템)는 이 범위에 명시되어 있지 않다. 그래서 **M0 의 로컬 가상 데이터 검증은 개인 프로젝트 범위로 진행하되, 기관 서비스 적격성은 별도로 서면 확인**한다(D-1).

## 2. 사용자가 해야 할 일 (순서)

| # | 할 일 | 비고 |
| --- | --- | --- |
| 1 | `https://openai.com/form/sign-in-with-chatgpt-interest/` 를 열어 **실제 필드를 확인**하고 3장 초안을 맞춘다 | 원문에는 "If you're a commercial partner interested in integrating Sign in with ChatGPT, complete the form below." 만 보였다. **"commercial partner" 기준에 교육청이 해당하는지**도 이 단계에서 물어야 한다 |
| 2 | 기관 내 결재: 신청 주체(교육청/위탁사), 법적 대표, 담당자 연락처 결정 | 개인 이메일로 신청하지 말 것 |
| 3 | 3장 신청서 제출 + 4장 문의 메일을 OpenAI 측 담당 경로로 발송 | **수신 주소는 이 문서에서 확인하지 못했다.** 신청 후 회신 경로 또는 OpenAI 영업/파트너 담당자를 사용 |
| 4 | **서면(이메일 등 기록 가능한 형태) 회신**을 받아 저장소 밖의 기관 문서 보관소에 보관하고, 요지를 알려 준다 | 구두·채팅 회신은 근거로 인정하지 않는다 |
| 5 | 회신에 따라 판정 변경: 아래 5장의 분기 | M1 진행 판단 근거 |
| 6 | 회신 전에는 실계정 로그인을 하지 않는다. 개인 Plus 로 실측만 먼저 하고 싶으면, "M0 로컬 가상데이터 PoC"가 약관상 문제없는지를 4장 질문 Q1 로 함께 물어 확인한다 | D-1 |

## 3. Interest form 답변 초안 (필드 추정)

| 추정 항목 | 초안 답변 |
| --- | --- |
| 조직명 | [기관 정식 명칭] (교육청 / 위탁 개발사 여부 명시) |
| 조직 유형 | 공공기관(지방교육행정기관) — [해당 시 수정] |
| 담당자 / 이메일 / 전화 | [이름] / [기관 도메인 이메일] / [전화] |
| 웹사이트 | [해당 시] |
| 제품명 | 교직원 필수교육 통합관리시스템(가칭 `_Edu_Agent`) |
| 제품 설명 | 교육청 소속 교직원의 법정 필수교육 이수 현황을 관리하고, 교직원에게 학습 진행 안내와 질의응답을 제공하는 AI 보조 기능을 가진 웹/데스크톱 시스템 |
| Sign in with ChatGPT 사용 목적 | **교직원 본인의 ChatGPT 구독으로 AI 보조 기능을 사용**하게 하는 "ChatGPT plan usage"(직접 모델 호출). 신원(identity) 연동 단독 사용은 현재 계획 없음 |
| 배포 형태 | 현재: 개발자 개인 PC 로컬 PoC(가상 데이터만). 목표: [기관 내부 배포 방식 — 로컬 설치형 / 원격 호스팅 중 선택·미정이면 "미정, 안내 요청"] |
| 예상 사용자 수 | [수치 — 확인 필요; 교직원 수 기준 추정 시 근거 병기] |
| 예상 호출량 | 사용자당 하루 [ ]회 미만의 짧은 질의(추정 필요) |
| 처리 데이터 | 교육 이수 현황 등 교직원 개인정보를 **모델에 전송할지 여부는 미확정**. PoC 에서는 가상 데이터만 사용 |
| 인증 저장 방식 | 인증정보는 사용자 단말의 OS 보안 저장소에만 저장, 중앙 서버 저장 없음, 외부 전송 없음 |
| 구현 방식 | 공개된 프로토콜 문서만 참고한 독립 구현(공개 DevKit 코드 미사용, 비상업 라이선스 준수) |
| 추가 의견 | 기관 업무용(공공부문) 사용의 약관·데이터 처리 조건에 대한 서면 확인을 요청드립니다 |

## 4. 서면 문의 이메일 초안 (영문 원본 + 한국어 참고역)

OpenAI 담당자와의 소통은 영문이 일반적이므로 영문 원본을 제시한다. 한국어 번역은 사용자 검토용이다.

### 4.1 영문 원본

```text
Subject: Eligibility confirmation request — Sign in with ChatGPT (ChatGPT plan usage) for a public-sector training-management application

Hello,

We are [ORGANIZATION NAME], [a Korean public education office / its contractor], evaluating "Sign in with ChatGPT" (ChatGPT plan usage) for an application that helps education-office staff manage their mandatory training. We are currently running a technical feasibility check (milestone "M0") on a developer's own laptop, using only synthetic data and a personal ChatGPT Plus account. Before any institutional use, we would like written confirmation on the points below.

Background we found in the public documentation (as of 2026-12-26):
- "At launch, ChatGPT plan usage is available to open-source projects, personal projects that run locally, and selected private apps." (developers.openai.com/cookbook/articles/sign-in-with-chatgpt)
- "If you're building a paid or remotely hosted app, join the waitlist to request access before offering it to users."
- The Terms of Use (effective January 1, 2026) state that Business Terms govern ChatGPT Enterprise, APIs and services for businesses and developers, and prohibit "Automatically or programmatically extract[ing] data or Output".

Questions:
Q1. Is running a local, non-commercial proof of concept with synthetic data on a developer's personal ChatGPT Plus account within the intended scope of the program? Are there terms specific to Sign in with ChatGPT that we should read besides the public Terms of Use?
Q2. Is an application provided by a public-sector organization to its staff (not sold; internal use) eligible for ChatGPT plan usage? If so, under which terms (consumer Terms of Use, Business Terms, or a program-specific agreement)?
Q3. Is the application type we plan eligible — (a) a desktop app installed on each staff member's own device, where each user signs in with their own ChatGPT plan, or (b) a remotely hosted web application? Please state the access/approval process for each.
Q4. May staff use personal ChatGPT subscriptions for work purposes, or must an organizational plan (e.g., Business/Enterprise/Edu) be used? How does the "corporate domain" clause in the Terms of Use apply to staff signing in with institutional email addresses?
Q5. How does the prohibition on programmatically extracting Output relate to an application that sends user-initiated requests and displays the responses in the same application? Is there any restriction on storing, logging or post-processing responses?
Q6. Data handling: what data-use, retention and training policies apply to requests made through ChatGPT plan usage (we use store:false)? Is it permitted to include staff personal information (e.g., training completion records) in requests, and under which conditions?
Q7. Is there a published SLA, rate-limit or usage-limit policy for this integration (we understand the plan's 5-hour limit is shared across apps)? How are limit changes and the preview limitations communicated?
Q8. Which workspace/account types are supported at registration (personal vs. organization workspace), and how is a client bound when a user belongs to several workspaces?
Q9. Is the Codex app-server path (spawned by our app with a token we obtain and refresh) governed by the same eligibility as direct calls to api.openai.com/v1?

We would appreciate a written reply that we can keep for our records. Please let us know if you need additional information (architecture, data-flow diagram, expected user counts).

Thank you,
[NAME / TITLE / ORGANIZATION / CONTACT]
```

### 4.2 한국어 참고역(요지)

제목: 공공부문 교육관리 애플리케이션을 위한 "Sign in with ChatGPT"(ChatGPT 플랜 사용) 적격성 서면 확인 요청.

현재 개발자 개인 노트북에서 가상 데이터와 개인 Plus 계정만으로 기술 검증(M0) 중이다. 기관 사용 전에 다음을 서면으로 확인받고자 한다. Q1 로컬 비상업 PoC(가상 데이터, 개인 Plus)가 프로그램 취지 범위인지, 별도의 프로그램 약관이 있는지. Q2 공공기관이 직원에게 제공하는 내부용(판매 아님) 앱이 대상인지, 어떤 약관(소비자/Business/프로그램 별도)이 적용되는지. Q3 (a) 직원 단말 설치형 데스크톱 앱(사용자별 본인 플랜 로그인)과 (b) 원격 호스팅 웹앱 각각의 대상 여부와 신청 절차. Q4 직원이 개인 구독을 업무에 쓸 수 있는지, 조직 플랜이 필요한지, 기관 이메일로 로그인할 때 corporate domain 조항 적용. Q5 "프로그램적 추출 금지"와 사용자 요청에 대한 응답 표시·저장·후처리의 관계. Q6 데이터 사용·보존·학습 정책과 직원 개인정보 포함 가능 조건. Q7 SLA·한도 정책과 변경 공지 방식. Q8 등록 시 지원 워크스페이스 유형과 결속 방식. Q9 Codex app-server 경로가 직접 호출과 동일한 적격성인지. 회신은 보관 가능한 서면으로 요청.

## 5. 회신에 따른 분기

| 회신 | 조치 |
| --- | --- |
| 기관 내부용도 허용(조건 명시) | 조건을 03 테스트계획서 EL-1..EL-4 에 반영, OpenAI 직접 호출 행의 기관 축을 CONDITIONAL → ALLOWED_BY_DOC 근거(서면)로 갱신. M1 검토 가능 |
| 조직 플랜/Business 약관 필요 | 소비자 구독 기반 설계를 재검토(별도 승인 없이 API Key 로 전환하지 않음). 사용자 결정 요청 |
| 원격 호스팅은 별도 승인 | 로컬 설치형(직원 단말 실행)만으로 범위 축소할지 결정 |
| 허용 불가 | OpenAI 직접 호출 경로 BLOCKED 로 기록, Runtime/대체 경로 검토 |
| 회신 없음 | 판정 변경 없음(WRITTEN_CONFIRMATION_REQUIRED 유지). 실계정 연동 금지 유지 |

## 부록 A. Anthropic 서면 확인이 필요하면 (질문 목록만, 초안 아님)

근거: [01](./01-공식문서-기술검토서.md) 10.3. Claude 직접 구독 OAuth 는 BLOCKED, 공식 Claude Code 바이너리 Runtime 은 문서상 조건부이므로 확인할 점.

1. 수정하지 않은 공식 Claude Code 바이너리를 제3자 앱이 실행하고 사용자가 본인 구독으로 인증하는 방식이 서면으로 허용되는가.
2. 그 앱이 교직원에게 기관 업무용으로 제공되는 경우 소비자/Pro·Max 약관과 상업용 약관 중 어디에 속하는가.
3. 앱이 Claude Code 의 입출력을 자체 UI 에 표시·저장해도 되는가.
4. Help Center "Use the Claude Agent SDK with your Claude plan" 의 적용 조건(V-13).

## 부록 B. Google 서면 확인이 필요하면 (질문 목록만, 초안 아님)

근거: [01](./01-공식문서-기술검토서.md) 10.4. Antigravity FAQ 5개 항목 중 문서상 명시 허용을 확인한 범위와 포럼 답변 충돌(V-12) 해소.

1. 공식 `agy` 헤드리스/ACP 를 제3자 UI 가 실행하는 방식의 서면 허용 범위와 갱신일.
2. 다른 에이전트의 도구/서브에이전트로 호출, MCP 업무 도구 연동이 기관 업무용(공공기관)으로 허용되는지.
3. 개인 Google AI 구독 계정으로 교직원 개인정보를 다루는 것이 데이터 사용 조건상 허용되는지, Workspace/Gemini Code Assist 기관 플랜이 필요한지.
4. 포럼의 "`agy -p` 래핑 금지" 답변과 공식 문서의 충돌 중 어느 쪽이 유효한가.
