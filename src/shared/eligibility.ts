import type { EligibilityRow } from './types';

const CHECKED_AT = '2026-12-26';

/**
 * 공급사별·연동 방식별 3축 판정(공식 원문 확인 기준). 상세 인용은 docs/m0/01-공식문서-기술검토서.md 에 있다.
 * actualOperation 은 실측 전까지 모두 NOT_TESTED 이다 (Claude/Gemini Runtime 은 이번 단계에서 설치·실행하지 않음).
 */
export const ELIGIBILITY_MATRIX: readonly EligibilityRow[] = [
  {
    provider: 'openai-chatgpt',
    mode: 'direct-model',
    label: 'OpenAI ChatGPT — 직접 모델 호출 (Sign in with ChatGPT, Responses API)',
    authTechnical: {
      verdict: 'ALLOWED_BY_DOC',
      evidence: 'DOC',
      summary: '공식 OAuth(PKCE, 동적 등록)로 사용자의 ChatGPT 플랜 사용량을 쓰는 경로가 문서화되어 있다.',
    },
    actualOperation: {
      verdict: 'NOT_TESTED',
      evidence: 'MOCK',
      summary: '모의 서버 테스트만 수행. 공급사 실서버 동작은 미검증.',
    },
    institutionalDeployment: {
      verdict: 'WRITTEN_CONFIRMATION_REQUIRED',
      evidence: 'DOC',
      summary:
        '제공 범위가 오픈소스/로컬 개인 프로젝트/선별 앱으로 서술됨. 기관(교육청) 소속 교직원 대상 서비스 적격성은 원문에 없어 OpenAI 서면 확인이 필요하다.',
    },
    sources: [
      'https://developers.openai.com/siwc/token-sharing-open-source',
      'https://developers.openai.com/cookbook/articles/sign-in-with-chatgpt',
      'https://developers.openai.com/siwc/quickstart',
    ],
    checkedAt: CHECKED_AT,
  },
  {
    provider: 'openai-chatgpt',
    mode: 'agent-runtime',
    label: 'OpenAI ChatGPT — Codex app-server(stdio) + 앱이 갱신·전달하는 ChatGPT 플랜 토큰',
    authTechnical: {
      verdict: 'CONDITIONAL',
      evidence: 'DOC',
      summary:
        '같은 프로그램 범위에서 "directly and through Codex app-server" 로 문서화. 단 앱이 토큰을 갱신해 app-server 에 전달하는 구조라 Claude/Antigravity 처럼 런타임이 자격증명을 소유하는 방식과 다르다. M0 에서는 구현하지 않았다.',
    },
    actualOperation: { verdict: 'NOT_TESTED', evidence: 'DOC', summary: '미구현·미실행.' },
    institutionalDeployment: {
      verdict: 'WRITTEN_CONFIRMATION_REQUIRED',
      evidence: 'DOC',
      summary: '직접 모델 호출과 동일하게 기관용 서비스 적격성은 원문에 없어 OpenAI 서면 확인이 필요하다.',
    },
    sources: ['https://developers.openai.com/siwc/token-sharing-open-source/preview-limitations'],
    checkedAt: CHECKED_AT,
  },
  {
    provider: 'anthropic-claude',
    mode: 'direct-model',
    label: 'Anthropic Claude — 직접 구독 OAuth 모델 호출',
    authTechnical: {
      verdict: 'BLOCKED',
      evidence: 'DOC',
      summary: '제3자 개발자의 Claude.ai 로그인 제공, 구독 자격증명 수집·저장·중계가 금지됨.',
    },
    actualOperation: { verdict: 'NOT_TESTED', evidence: 'DOC', summary: '정책상 시도하지 않음.' },
    institutionalDeployment: { verdict: 'BLOCKED', evidence: 'DOC', summary: '인증 경로가 없으므로 해당 없음.' },
    sources: ['https://code.claude.com/docs/en/legal-and-compliance', 'https://docs.claude.com/en/api/agent-sdk/overview'],
    checkedAt: CHECKED_AT,
  },
  {
    provider: 'anthropic-claude',
    mode: 'agent-runtime',
    label: 'Anthropic Claude — 수정되지 않은 Claude Code 바이너리 실행(사용자 본인 구독 로그인)',
    authTechnical: {
      verdict: 'WRITTEN_CONFIRMATION_REQUIRED',
      evidence: 'DOC',
      summary:
        '"수정되지 않은 Claude Code 바이너리에 사용자가 본인 구독으로 로그인하는 것"은 막지 않는다고 서술되나, 외부 제품이 이를 프로그램으로 구동(claude -p / Agent SDK)하는 경우는 원문에 명시되지 않고 Agent SDK 문서는 사전 승인 없는 claude.ai 로그인 제공을 불허한다.',
    },
    actualOperation: { verdict: 'NOT_TESTED', evidence: 'DOC', summary: '바이너리 설치·실행·로그인을 하지 않았다.' },
    institutionalDeployment: {
      verdict: 'WRITTEN_CONFIRMATION_REQUIRED',
      evidence: 'DOC',
      summary:
        '제품에 포함/실행하려면 Commercial Terms 동의와 조건 준수가 필요하고, 구독 한도는 "일반적인 개인 사용"을 전제로 한다. 기관 업무용 개인 구독 사용은 서면 확인이 필요하다.',
    },
    sources: [
      'https://code.claude.com/docs/en/legal-and-compliance',
      'https://docs.claude.com/en/api/agent-sdk/overview',
      'https://support.claude.com/en/articles/15036540-use-the-claude-agent-sdk-with-your-claude-plan',
    ],
    checkedAt: CHECKED_AT,
  },
  {
    provider: 'google-gemini',
    mode: 'direct-model',
    label: 'Google Gemini — 직접 구독 OAuth 모델 호출 (AI Ultra 파일럿)',
    authTechnical: {
      verdict: 'BLOCKED',
      evidence: 'DOC',
      summary: '공식 7개 앱 목록과 개인 Google AI Ultra에 한정된 파일럿. 본 앱은 목록 외.',
    },
    actualOperation: { verdict: 'NOT_TESTED', evidence: 'DOC', summary: '정책상 시도하지 않음.' },
    institutionalDeployment: {
      verdict: 'BLOCKED',
      evidence: 'DOC',
      summary: 'Workspace/Education/Business 계정은 파일럿 대상에서 명시적으로 제외.',
    },
    sources: ['https://aistudio.google.com/docs/google-ai-plan-in-other-apps'],
    checkedAt: CHECKED_AT,
  },
  {
    provider: 'google-gemini',
    mode: 'agent-runtime',
    label: 'Google Gemini — 수정되지 않은 Antigravity 공식 Runtime (ACP / headless / subagent / MCP)',
    authTechnical: {
      verdict: 'CONDITIONAL',
      evidence: 'DOC',
      summary:
        'Antigravity ToS 6항과 FAQ가 ACP 연동, headless(agy -p), 다른 harness의 도구/subagent 호출, MCP 등 확장 메커니즘 구성을 명시적으로 허용(조건: 수정되지 않은 공식 Runtime, 자격증명은 Runtime 만 사용, 원시 모델 프록시·토큰 추출·권한 공유 금지). 단 2026-10 포럼 운영 답변은 반대로 서술(충돌) → 서면 확인 권고.',
    },
    actualOperation: { verdict: 'NOT_TESTED', evidence: 'DOC', summary: '바이너리 설치·실행·로그인을 하지 않았다.' },
    institutionalDeployment: {
      verdict: 'WRITTEN_CONFIRMATION_REQUIRED',
      evidence: 'DOC',
      summary:
        '개인 Google 계정 구독 기준 문서. 개인 구독 권한의 공유·풀링 금지, Workspace/Education 구독은 Antigravity 사용량 미포함(조직은 Team/Enterprise/종량제 경로, Education은 Google 영업 문의). 소비자 계정은 상호작용 데이터가 제품 개선에 사용될 수 있음.',
    },
    sources: [
      'https://antigravity.google/docs/faq/',
      'https://antigravity.google/terms',
      'https://antigravity.google/docs/cli/acp/',
      'https://antigravity.google/docs/cli/headless/',
      'https://aistudio.google.com/docs/google-ai-plan-in-other-apps',
    ],
    checkedAt: CHECKED_AT,
  },
  {
    provider: 'openai-api',
    mode: 'direct-model',
    label: 'OpenAI — 공식 API Key (Responses API)',
    authTechnical: { verdict: 'ALLOWED_BY_DOC', evidence: 'DOC', summary: '공식 API Key 인증이 문서화되어 있다(docs/m0/09).' },
    actualOperation: { verdict: 'NOT_TESTED', evidence: 'MOCK', summary: '모의 서버 테스트만 수행. 실서버 동작은 미검증.' },
    institutionalDeployment: { verdict: 'CONDITIONAL', evidence: 'DOC', summary: '기관 명의 계약과 데이터 처리 조건 확인, 키를 개인 앱에 배포하지 않는 구조, 교육 관련 중요 결정은 사람 검토가 조건이다. 국내 개인정보 국외 이전과 보안성 검토는 미확인.' },
    sources: ['https://developers.openai.com/api/docs/guides/your-data.md'],
    checkedAt: CHECKED_AT,
  },
  {
    provider: 'anthropic-api',
    mode: 'direct-model',
    label: 'Claude — 공식 API Key (Messages API)',
    authTechnical: { verdict: 'ALLOWED_BY_DOC', evidence: 'DOC', summary: '공식 API Key 인증이 문서화되어 있다(docs/m0/09).' },
    actualOperation: { verdict: 'NOT_TESTED', evidence: 'MOCK', summary: '모의 서버 테스트만 수행. 실서버 동작은 미검증.' },
    institutionalDeployment: { verdict: 'CONDITIONAL', evidence: 'DOC', summary: 'Commercial Terms 기반 기관 계약, 근로자 평가·징계 판단에는 자격 있는 사람의 검토와 AI 사용 고지가 조건이다. 국내 개인정보 국외 이전과 보안성 검토는 미확인.' },
    sources: ['https://platform.claude.com/docs/en/manage-claude/api-and-data-retention'],
    checkedAt: CHECKED_AT,
  },
  {
    provider: 'gemini-api',
    mode: 'direct-model',
    label: 'Gemini — 공식 API Key (Interactions API, 유료 프로젝트)',
    authTechnical: { verdict: 'ALLOWED_BY_DOC', evidence: 'DOC', summary: '공식 API Key 인증이 문서화되어 있다(docs/m0/09).' },
    actualOperation: { verdict: 'NOT_TESTED', evidence: 'MOCK', summary: '모의 서버 테스트만 수행. 실서버 동작은 미검증.' },
    institutionalDeployment: { verdict: 'CONDITIONAL', evidence: 'DOC', summary: '결제가 연결된 유료 프로젝트만 해당. 18세 이상, 18세 미만이 주로 쓰는 서비스에는 사용 금지. 무료 등급은 기관 데이터에 쓸 수 없다. 국내 개인정보 국외 이전과 보안성 검토는 미확인.' },
    sources: ['https://aistudio.google.com/docs/terms.md'],
    checkedAt: CHECKED_AT,
  },
];
