import { OpenAiApiClient, OPENAI_API_HOST, classifyOpenAiApi } from '../../api/openaiApiClient';
import { worstCaseForBody } from '../../api/requestCost';
import type { ApiChatRequest, ApiModelInfo, ApiStreamEvent, ModelClient } from '../../api/types';
import type { FetchLike } from '../../net/http';
import { createApiFetch } from '../../net/apiFetch';
import type { ApiBudget } from '../../net/apiBudget';
import { isM2PaidCallAllowed, M2_LIVE_MODEL } from '../budget';
import { assertM2PaidPath, m2PaidPathOpen } from '../livePlan';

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
  env?: NodeJS.ProcessEnv;
  platform?: string;
  /** 시험이 직접 주입할 때만 쓴다. 기본 앱 경로는 이 값을 읽지 않는다. */
  baseUrl?: string;
  fetchImpl?: FetchLike;
}

function paidPathReady(deps: M2LiveClientDeps, modelCalls: number): boolean {
  const pathOpen = m2PaidPathOpen({ env: deps.env, platform: deps.platform, modelCalls });
  if (!pathOpen) return false;
  if (deps.isOpen && !deps.isOpen()) return false;
  return isM2PaidCallAllowed(deps.env ?? process.env);
}

function assertPaidPathReady(deps: M2LiveClientDeps, modelCalls: number): void {
  assertM2PaidPath({ env: deps.env, platform: deps.platform, modelCalls });
  if ((deps.isOpen ?? (() => isM2PaidCallAllowed(deps.env ?? process.env)))() !== true) {
    throw new Error('M2 실제 API 호출 게이트가 잠겨 있습니다.');
  }
}

/**
 * M2 실제 OpenAI 클라이언트. M1 예산 파일을 쓰지 않는다.
 * 게이트·시나리오 승인·MacBook·현재 LIVE 대상·시나리오 상한이 없으면 키를 읽기 전에 막는다.
 */
export function createM2LiveClient(deps: M2LiveClientDeps): ModelClient {
  let modelCalls = 0;
  const isOpen = () => paidPathReady(deps, Math.max(0, modelCalls - 1));
  const fetch = createApiFetch({
    budget: deps.budget,
    isOpen,
    worstCaseMicroUsd: (body) => worstCaseForBody(body),
    vendor: 'openai',
    allowedRemoteHosts: [OPENAI_API_HOST],
    classify: classifyOpenAiApi,
    enforceGateOnLoopback: true,
    ...(deps.fetchImpl ? { fetchImpl: deps.fetchImpl } : {}),
  });
  const inner = new OpenAiApiClient({
    fetch,
    budget: deps.budget,
    loadKey: async () => {
      assertPaidPathReady(deps, Math.max(0, modelCalls - 1));
      return deps.loadKey();
    },
    ...(deps.baseUrl ? { baseUrl: deps.baseUrl } : {}),
  });
  return {
    async listModels(): Promise<ApiModelInfo[]> {
      assertPaidPathReady(deps, modelCalls);
      return inner.listModels();
    },
    async *stream(req: ApiChatRequest): AsyncIterable<ApiStreamEvent> {
      assertPaidPathReady(deps, modelCalls);
      modelCalls += 1;
      yield* inner.stream(req);
    },
  };
}

export function createM2LiveBinding(deps: M2LiveClientDeps): M2LiveModelBinding {
  return {
    allowed: () => paidPathReady(deps, 0),
    client: () => {
      assertPaidPathReady(deps, 0);
      return createM2LiveClient(deps);
    },
    model: M2_LIVE_MODEL,
  };
}

/** 게이트 없이 유료 경로를 다시 열어 보고, 키를 읽기 전에 거부되는지 확인한다. */
export async function probeM2PaidPathClosed(budget: ApiBudget): Promise<boolean> {
  let keyReads = 0;
  const client = createM2LiveClient({
    budget,
    env: {},
    platform: process.platform,
    baseUrl: 'http://127.0.0.1:9/v1',
    loadKey: async () => {
      keyReads += 1;
      throw new Error('닫힌 게이트 검사에서 키를 읽으면 안 됩니다');
    },
  });
  try {
    for await (const _ev of client.stream({
      model: M2_LIVE_MODEL,
      turns: [{ role: 'user', text: '내 필수교육 어디까지 했나' }],
      maxOutputTokens: 400,
    })) {
      return false;
    }
    return false;
  } catch {
    return keyReads === 0;
  }
}
