import { OpenAiApiClient, OPENAI_API_HOST, classifyOpenAiApi } from '../../api/openaiApiClient';
import { worstCaseForBody } from '../../api/requestCost';
import type { ApiChatRequest, ApiModelInfo, ApiStreamEvent, ModelClient } from '../../api/types';
import { createApiFetch } from '../../net/apiFetch';
import type { ApiBudget } from '../../net/apiBudget';
import { isM2PaidCallAllowed, M2_LIVE_MODEL } from '../budget';

export interface M2LiveModelBinding {
  /** 비용 승인과 게이트가 모두 열린 경우에만 true. 키를 읽기 전에 확인한다. */
  allowed: () => boolean;
  client: () => ModelClient;
  model: string;
}

export interface M2LiveClientDeps {
  budget: ApiBudget;
  loadKey: () => Promise<string | null>;
  isOpen?: () => boolean;
}

/**
 * M2 실제 OpenAI 클라이언트. M1 예산 파일을 쓰지 않는다.
 * 게이트가 닫혀 있으면 키를 읽기 전에 막고, fetch 단계에서도 요청을 보내지 않는다.
 */
export function createM2LiveClient(deps: M2LiveClientDeps): ModelClient {
  const isOpen = deps.isOpen ?? (() => isM2PaidCallAllowed());
  const fetch = createApiFetch({
    budget: deps.budget,
    isOpen,
    worstCaseMicroUsd: (body) => worstCaseForBody(body),
    vendor: 'openai',
    allowedRemoteHosts: [OPENAI_API_HOST],
    classify: classifyOpenAiApi,
  });
  const inner = new OpenAiApiClient({ fetch, budget: deps.budget, loadKey: deps.loadKey });
  return {
    async listModels(): Promise<ApiModelInfo[]> {
      if (!isOpen()) throw new Error('M2 실제 API 호출 게이트가 잠겨 있습니다.');
      return inner.listModels();
    },
    async *stream(req: ApiChatRequest): AsyncIterable<ApiStreamEvent> {
      if (!isOpen()) throw new Error('M2 실제 API 호출 게이트가 잠겨 있습니다.');
      yield* inner.stream(req);
    },
  };
}

export function createM2LiveBinding(deps: M2LiveClientDeps): M2LiveModelBinding {
  return {
    allowed: deps.isOpen ?? (() => isM2PaidCallAllowed()),
    client: () => {
      const open = (deps.isOpen ?? (() => isM2PaidCallAllowed()))();
      if (!open) throw new Error('M2 실제 API 호출 게이트가 잠겨 있습니다.');
      return createM2LiveClient(deps);
    },
    model: M2_LIVE_MODEL,
  };
}
