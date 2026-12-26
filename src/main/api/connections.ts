import { join } from 'node:path';
import type { ApiVendor, ApiVendorId } from '../live/apiGate';
import { ApiBudget, DEFAULT_API_LIMITS, type ApiLimits } from '../net/apiBudget';
import { createApiFetch } from '../net/apiFetch';
import type { FetchLike } from '../net/http';
import type { ApiKeyStore } from '../credentials/apiKeyStore';
import { ApiLab } from './apiLab';
import { AnthropicApiClient, ANTHROPIC_API_HOST, classifyAnthropicApi } from './anthropicApiClient';
import { GeminiApiClient, GEMINI_API_HOST, classifyGeminiApi } from './geminiApiClient';
import { OpenAiApiClient, OPENAI_API_HOST, classifyOpenAiApi } from './openaiApiClient';
import { worstCaseForBody } from './requestCost';
import type { ModelClient } from './types';

export interface ApiConnectionInfo {
  id: ApiVendorId;
  label: string;
  recommendedModel: string;
  consoleUrl: string;
  note: string;
}

/** 추천 모델과 상한은 바꿀 수 있는 기본값이다. 바꾸려면 코드 변경과 새 비용 승인이 필요하다. */
export const API_CONNECTIONS: readonly ApiConnectionInfo[] = [
  { id: 'openai', label: 'OpenAI API', recommendedModel: 'gpt-6-luna', consoleUrl: 'https://platform.openai.com/api-keys', note: 'API 사용료는 ChatGPT 구독과 별도로 청구된다.' },
  { id: 'anthropic', label: 'Claude API', recommendedModel: 'claude-haiku-5-5', consoleUrl: 'https://platform.claude.com/settings/keys', note: '워크스페이스 하나로 제한된 키를 쓴다.' },
  { id: 'gemini', label: 'Gemini API', recommendedModel: 'gemini-3.5-flash-lite', consoleUrl: 'https://aistudio.google.com/apikey', note: '결제가 연결된 유료 프로젝트의 키만 쓴다. 무료 등급은 입력이 제품 개선에 쓰일 수 있다.' },
];

export interface ApiConnection {
  info: ApiConnectionInfo;
  budget: ApiBudget;
  lab: ApiLab;
}

export interface ApiConnectionOptions {
  userData: string;
  keys: ApiKeyStore;
  isOpen: (vendor: ApiVendor) => boolean;
  limits?: ApiLimits;
  fetchImpl?: FetchLike;
  /** 테스트 전용: 모의 서버 주소 */
  baseUrls?: Partial<Record<ApiVendorId, string>>;
}

/** 연결마다 게이트·카운터·fetch 를 따로 만든다. 구독 연결의 게이트와 카운터는 쓰지 않는다. */
export function createApiConnections(o: ApiConnectionOptions): ApiConnection[] {
  return API_CONNECTIONS.map((info) => {
    const budget = new ApiBudget(join(o.userData, 'lab', `api-budget.${info.id}-api.json`), o.limits ?? DEFAULT_API_LIMITS);
    const vendor = info.id as ApiVendor;
    const common = { budget, isOpen: () => o.isOpen(vendor), worstCaseMicroUsd: (b: string) => worstCaseForBody(b), ...(o.fetchImpl ? { fetchImpl: o.fetchImpl } : {}) };
    const loadKey = () => o.keys.load(info.id);
    const base = o.baseUrls?.[info.id];
    let client: ModelClient;
    if (info.id === 'openai') {
      const fetch = createApiFetch({ ...common, vendor, allowedRemoteHosts: [OPENAI_API_HOST], classify: classifyOpenAiApi });
      client = new OpenAiApiClient({ fetch, budget, loadKey, ...(base ? { baseUrl: base } : {}) });
    } else if (info.id === 'anthropic') {
      const fetch = createApiFetch({ ...common, vendor, allowedRemoteHosts: [ANTHROPIC_API_HOST], classify: classifyAnthropicApi });
      client = new AnthropicApiClient({ fetch, budget, loadKey, ...(base ? { baseUrl: base } : {}) });
    } else {
      const fetch = createApiFetch({ ...common, vendor, allowedRemoteHosts: [GEMINI_API_HOST], classify: classifyGeminiApi });
      client = new GeminiApiClient({ fetch, budget, loadKey, ...(base ? { baseUrl: base } : {}) });
    }
    return { info, budget, lab: new ApiLab(client, budget) };
  });
}
