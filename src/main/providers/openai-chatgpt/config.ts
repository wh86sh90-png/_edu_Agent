/**
 * OpenAI "Sign in with ChatGPT" (ChatGPT plan usage) 사양 상수.
 * 출처: https://developers.openai.com/siwc/token-sharing-open-source/sign-in (확인일 2026-12-26)
 * 공개 프로토콜 문서만 보고 독립 구현한다. (OpenAI DevKit 은 비상업 라이선스이므로 사용/참조하지 않는다.)
 */
export const OPENAI_ISSUER = 'https://auth.openai.com';
export const OPENAI_AUTHORIZE_URL = `${OPENAI_ISSUER}/api/accounts/authorize`;
export const OPENAI_TOKEN_URL = `${OPENAI_ISSUER}/api/accounts/oauth/token`;
export const OPENAI_DISCOVERY_URL = `${OPENAI_ISSUER}/.well-known/openid-configuration`;
export const OPENAI_JWKS_URL = `${OPENAI_ISSUER}/.well-known/jwks.json`;
export const OPENAI_API_BASE = 'https://api.openai.com/v1';
export const OPENAI_RESOURCE = OPENAI_API_BASE;
export const DYNAMIC_CLIENT_ID = 'dynamic_agent_client';
export const PLAN_USAGE_SCOPE = 'chatgpt.tokens.use.direct';
export const REQUESTED_SCOPES = [
  'openid',
  'profile',
  'email',
  'offline_access',
  'resource.invoke',
  PLAN_USAGE_SCOPE,
] as const;
export const OPENAI_USAGE_SETTINGS_URL = 'https://chatgpt.com/settings/usage';
export const AGENT_NAME_HINT = 'AI Provider Test Lab';
export const OPENAI_REMOTE_HOSTS = ['auth.openai.com', 'api.openai.com'] as const;

export interface OpenAIEndpoints {
  issuer: string;
  authorizeUrl: string;
  tokenUrl: string;
  /** 미지정 시 로그아웃 시점에 discovery 문서에서 조회(라이브 전용). 모의 서버는 직접 지정한다. */
  revocationUrl?: string;
  discoveryUrl: string;
  jwksUri: string;
  apiBase: string;
  resource: string;
}

export const OFFICIAL_ENDPOINTS: OpenAIEndpoints = {
  issuer: OPENAI_ISSUER,
  authorizeUrl: OPENAI_AUTHORIZE_URL,
  tokenUrl: OPENAI_TOKEN_URL,
  discoveryUrl: OPENAI_DISCOVERY_URL,
  jwksUri: OPENAI_JWKS_URL,
  apiBase: OPENAI_API_BASE,
  resource: OPENAI_RESOURCE,
};
